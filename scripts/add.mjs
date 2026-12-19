#!/usr/bin/env node
// add one link to the map (checks it first; refuses anything that is not HTTP 200)
// usage:
//   node scripts/add.mjs --url https://x.github.io/y/ --group sites --ar "الاسم" --en "Name" --desc "وصف في سطر"
//   node scripts/add.mjs --url ... --group apps --ar ... --en ... --desc ... --repo https://github.com/o/r --status live
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..');
const DATA = path.join(ROOT, 'data.json');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { args[a.slice(2)] = (process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) ? process.argv[++i] : true; }
}

const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const GROUPS = data.groups.map(g => g.id);

function die(msg) { console.error('✖ ' + msg); process.exit(1); }

const url = args.url;
if (!url) die('--url مطلوب');
if (!/^https?:\/\//.test(url)) die('--url لازم يبدأ بـ http(s)');
if (!args.group) die('--group مطلوب: ' + GROUPS.join(', '));
if (!GROUPS.includes(args.group)) die('مجموعة غير معروفة: ' + args.group + ' — المتاح: ' + GROUPS.join(', '));

const norm = url.replace(/^https:\/\/([^/]+)/, (m, h) => 'https://' + h.toLowerCase());
if (data.items.some(i => i.url === norm)) die('الرابط موجود بالفعل: ' + norm);
if ((data.rejected || []).some(i => i.url === norm)) die('الرابط موجود في قائمة المرفوضة — شيله من data.json الأول لو بقى شغال');

const res = await fetch(norm, { redirect: 'follow', signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'Mozilla/5.0 gh-map-add' } })
  .catch(e => ({ status: 0, url: norm, _err: e.message }));
if (res.status !== 200) die(`الرابط رجّع ${res.status || 'فشل اتصال'} — مش هيتضاف. لو مقصود، ضيفه في rejected يدويًا.`);

const titleMatch = await res.text().then(t => t.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i)).catch(() => null);

const item = {
  id: (args.id || norm.replace(/^https?:\/\//, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
  ar: args.ar || (titleMatch ? titleMatch[1].trim() : norm),
  en: args.en || '',
  group: args.group,
  desc: args.desc || '',
  status: args.status || 'live',
  http: 200,
  url: norm,
  repo: args.repo || '',
  owner: args.owner || (new URL(norm).host.split('.')[0]),
  updated: args.updated || new Date().toISOString().slice(0, 10),
  title: titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '',
  checked_at: new Date().toISOString()
};

data.items.push(item);
data.total = data.items.length;
data.counts = {};
for (const g of data.groups) data.counts[g.id] = data.items.filter(i => i.group === g.id).length;
data.generated_at = new Date().toISOString();
fs.writeFileSync(DATA, JSON.stringify(data, null, 1));
console.log(`✔ اتضاف (HTTP 200): ${item.ar} — ${item.url}`);
console.log(`  المجموعة: ${item.group} · إجمالي الروابط: ${data.total}`);
console.log('  الخطوة الأخيرة: git add data.json && git commit -m "add: ' + item.ar + '" && git push');
