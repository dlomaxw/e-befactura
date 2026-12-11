// Builds the static public website for hosting without the app (e.g. Vercel): dist-site/
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const out = path.resolve('dist-site');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.resolve('public/site'), path.join(out, 'site'), { recursive: true });
fs.copyFileSync(path.join(out, 'site', '404.html'), path.join(out, '404.html'));
console.log('Built', out);
