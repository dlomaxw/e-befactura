// Static assets for Cloudflare Workers: dist-cf/
//   /            website (public/site pages copied to the root)
//   /app         application (public/app.html)
//   /site/*      website assets
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const out = path.resolve('dist-cf');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.resolve('public'), out, { recursive: true });
for (const f of fs.readdirSync(path.join(out, 'site')).filter((f) => f.endsWith('.html'))) fs.copyFileSync(path.join(out, 'site', f), path.join(out, f));
fs.writeFileSync(path.join(out, '_headers'), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'
`);
console.log('Built', out);
