// Outbound URL validation to prevent SSRF on webhooks and access-point connectors.
// Works in both Node.js and Cloudflare Workers (no mandatory native-only APIs).
'use strict';

const PRIVATE_HOST_RE = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.arpa|metadata\.google\.internal)$/i;

function isPrivateIpv4(parts) {
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT RFC6598
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function parseIpv4Literal(host) {
  // Reject integer/hex/octal obfuscated IPv4 literals (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return [127, 0, 0, 1];
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  const nums = m.slice(1).map((x) => {
    if (x.length > 1 && x.startsWith('0')) return -1; // octal IPv4 literal
    const n = Number(x);
    return n >= 0 && n <= 255 ? n : -1;
  });
  return nums.some((n) => n < 0) ? [127, 0, 0, 1] : nums;
}

function isPrivateIp(ip) {
  const s = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  const v4 = parseIpv4Literal(s);
  if (v4) return isPrivateIpv4(v4);
  if (s === '::' || s === '::1') return true;
  if (s.startsWith('fe80:') || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('ff')) return true;
  const mapped = s.match(/^::ffff:(.+)$/);
  if (mapped) {
    const inner = mapped[1];
    const mv4 = parseIpv4Literal(inner);
    if (mv4) return isPrivateIpv4(mv4);
    const hex = inner.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      return isPrivateIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
    }
    return true;
  }
  return false;
}

/**
 * Validate an outbound URL synchronously (scheme, credentials, hostname, IP literals).
 * @throws {Error} when URL is unsafe.
 */
function assertSafeOutboundUrl(rawUrl, { allowPrivate = false } = {}) {
  let u;
  try { u = new URL(String(rawUrl || '')); } catch { throw new Error('Invalid URL'); }
  if (u.username || u.password) throw new Error('URL must not contain credentials');
  if (allowPrivate) {
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Invalid URL scheme');
    return u;
  }
  if (u.protocol !== 'https:') throw new Error('Outbound URL must use HTTPS');
  const host = u.hostname.toLowerCase();
  if (!host || PRIVATE_HOST_RE.test(host)) throw new Error('Disallowed internal hostname');
  if (isPrivateIp(host) || (host.includes(':') && !host.startsWith('2'))) {
    // Allow public IPv6 2000::/3 only; block all private/loopback/IPv4 literals
    if (isPrivateIp(host) || !/^\[?2[0-9a-f]{0,3}:/i.test(host)) throw new Error('Disallowed IP address');
  }
  if (parseIpv4Literal(host)) {
    // Also reject raw IPv4 literals in strict mode unless verified public
    const v4 = parseIpv4Literal(host);
    if (isPrivateIpv4(v4)) throw new Error('Disallowed private IP address');
  }
  return u;
}

/**
 * Full check including DNS resolution (when node:dns is available) so hostnames resolving to private IPs are blocked.
 */
async function assertSafeOutboundUrlAsync(rawUrl, opts = {}) {
  const u = assertSafeOutboundUrl(rawUrl, opts);
  if (opts.allowPrivate) return u;
  try {
    const dns = require('node:dns/promises');
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!parseIpv4Literal(host) && !host.includes(':')) {
      const addrs = await dns.lookup(host, { all: true });
      for (const a of addrs) {
        if (isPrivateIp(a.address)) throw new Error('Hostname resolves to a disallowed private IP');
      }
    }
  } catch (e) {
    if (e.message && /disallowed/i.test(e.message)) throw e;
    // On Workers without full dns.lookup or transient DNS failure, let fetch handle public DNS
  }
  return u;
}

const ALLOWED_ENV_REF = /^env:(AP_|BILLIT_)[A-Z0-9_]{1,64}$/;

/** Check whether an env: reference uses the permitted prefix (AP_* or BILLIT_*). */
function isAllowedEnvRef(v) {
  return typeof v === 'string' && ALLOWED_ENV_REF.test(v.trim());
}

/** Resolve a credential value, restricting env: lookups to explicit AP_/BILLIT_ prefixes. */
function resolveSecret(v) {
  if (typeof v !== 'string') return v || '';
  if (v.startsWith('env:')) {
    if (!isAllowedEnvRef(v)) return '';
    return process.env[v.trim().slice(4)] || '';
  }
  return v || '';
}

module.exports = { assertSafeOutboundUrl, assertSafeOutboundUrlAsync, isPrivateIp, isAllowedEnvRef, resolveSecret };
