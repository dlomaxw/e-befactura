// Minimal, dependency-free XML writer and parser.
// The parser refuses DOCTYPE/entities (protects against XXE / billion-laughs on inbound invoices).
'use strict';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Element node helper: el('cbc:ID', {schemeID:'0208'}, '0123') ; children may be arrays, null/undefined/false are skipped. */
function el(name, attrs, ...children) {
  if (attrs == null || typeof attrs !== 'object' || Array.isArray(attrs) || attrs.__xml) {
    children.unshift(attrs);
    attrs = {};
  }
  return { __xml: true, name, attrs, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== '') };
}

function render(node, indent = '') {
  if (!node || !node.__xml) return esc(node);
  const a = Object.entries(node.attrs).filter(([, v]) => v != null && v !== '').map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  if (!node.children.length) return `${indent}<${node.name}${a}/>`;
  if (node.children.every((c) => !c.__xml)) return `${indent}<${node.name}${a}>${node.children.map(esc).join('')}</${node.name}>`;
  const inner = node.children.map((c) => (c.__xml ? render(c, indent + '  ') : indent + '  ' + esc(c))).join('\n');
  return `${indent}<${node.name}${a}>\n${inner}\n${indent}</${node.name}>`;
}
const toXml = (root) => '<?xml version="1.0" encoding="UTF-8"?>\n' + render(root) + '\n';

// ---------- Parser ----------

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function decode(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isInteger(cp) || cp < 1 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw new Error('Invalid character reference');
      return String.fromCodePoint(cp);
    }
    return ENT[e];
  });
}
const local = (n) => n.slice(n.indexOf(':') + 1);

/** Parse XML into {name (local), qname, attrs, children[], text}. Throws on malformed input. */
function parse(xml) {
  if (typeof xml !== 'string') xml = String(xml);
  if (xml.charCodeAt(0) === 0xfeff) xml = xml.slice(1);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('DOCTYPE/ENTITY declarations are not allowed');
  let i = 0;
  const root = { name: '#root', children: [] };
  const stack = [root];
  let elements = 0;
  const len = xml.length;
  while (i < len) {
    const lt = xml.indexOf('<', i);
    const textEnd = lt === -1 ? len : lt;
    if (textEnd > i) {
      const t = xml.slice(i, textEnd);
      if (t.trim()) stack[stack.length - 1].text = (stack[stack.length - 1].text || '') + decode(t);
    }
    if (lt === -1) break;
    if (xml.startsWith('<?', lt)) { i = xml.indexOf('?>', lt) + 2; if (i < 2) throw new Error('Unterminated PI'); continue; }
    if (xml.startsWith('<!--', lt)) { i = xml.indexOf('-->', lt) + 3; if (i < 3) throw new Error('Unterminated comment'); continue; }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt);
      if (end === -1) throw new Error('Unterminated CDATA');
      const top = stack[stack.length - 1];
      top.text = (top.text || '') + xml.slice(lt + 9, end);
      i = end + 3; continue;
    }
    const gt = xml.indexOf('>', lt);
    if (gt === -1) throw new Error('Unterminated tag');
    let raw = xml.slice(lt + 1, gt);
    if (raw[0] === '/') {
      const name = raw.slice(1).trim();
      const top = stack.pop();
      if (!top || top.qname !== name) throw new Error(`Mismatched closing tag </${name}>`);
      i = gt + 1; continue;
    }
    const selfClose = raw.endsWith('/');
    if (selfClose) raw = raw.slice(0, -1);
    const m = raw.match(/^([^\s/>]+)/);
    if (!m) throw new Error('Bad tag');
    const qname = m[1];
    const attrs = {};
    const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let am;
    while ((am = re.exec(raw.slice(qname.length)))) attrs[local(am[1])] = decode(am[3] ?? am[4]);
    if (++elements > 200000) throw new Error('Too many XML elements');
    if (stack.length > 100) throw new Error('XML nested too deeply');
    const node = { name: local(qname), qname, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
    i = gt + 1;
  }
  if (stack.length !== 1) throw new Error('Unclosed tags');
  const doc = root.children[0];
  if (!doc) throw new Error('Empty document');
  return doc;
}

// Query helpers on parsed nodes (local names, '/'-separated path).
function find(node, path) {
  let cur = [node];
  for (const part of path.split('/')) {
    cur = cur.flatMap((n) => (n?.children || []).filter((c) => c.name === part));
    if (!cur.length) return null;
  }
  return cur[0];
}
function findAll(node, path) {
  const parts = path.split('/');
  let cur = [node];
  for (const part of parts) cur = cur.flatMap((n) => (n?.children || []).filter((c) => c.name === part));
  return cur;
}
const text = (node, path) => { const n = path ? find(node, path) : node; return n?.text != null ? n.text.trim() : null; };
const attr = (node, path, a) => find(node, path)?.attrs?.[a] ?? null;

module.exports = { el, toXml, parse, find, findAll, text, attr };
