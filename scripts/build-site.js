// Builds the static public website for hosting without the app (e.g. Vercel): dist-site/
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const out = path.resolve('dist-site');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.resolve('public/site'), path.join(out, 'site'), { recursive: true });
// pages at the root so /, /tarifs, … are served directly (cleanUrls); assets stay under /site/
for (const f of fs.readdirSync(path.join(out, 'site')).filter((f) => f.endsWith('.html'))) fs.copyFileSync(path.join(out, 'site', f), path.join(out, f));
console.log('Built', out);
