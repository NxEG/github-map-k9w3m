#!/usr/bin/env node
// re-verify every link in data.json and discover new GitHub Pages repos
// usage: node scripts/verify.mjs [--no-discover]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..');
const DATA = path.join(ROOT, 'data.json');
const PENDING = path.join(ROOT, 'data.pending.json');
const OWNERS = ['NxEG', 'barqstudio-labs', 'ahmedashour3039', 'Offer24'];
const TOKEN = process.env.GITHUB_TOKEN || '';
const noDiscover = process.argv.includes('--no-discover');

const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const pending = fs.existsSync(PENDING)
  ? JSON.parse(fs.readFileSync(PENDING, 'utf8'))
  : { generated_at: null, total: 0, items: [] };
// صفحات مش المفروض تتضاف: الصفحة دي نفسها، وأي رابط متسجل في المرفوضة
const SELF_REPOS = new Set(['github-map-k9w3m']);
const rejectedUrls = new Set((data.rejected || []).map(r => (r.url || '').toLowerCase()));

async function probe(url) {
  try {
    const r = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
      headers: { 'User-Agent': 'Mozilla/5.0 gh-map-linkcheck' }
    });
    let title = '';
    if (r.status === 200) {
      const t = await r.text();
      const m = t.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i);
      if (m) title = m[1].replace(/\s+/g, ' ').trim();
    }
    return { http: r.status, final: r.url, title };
  } catch (e) {
    return { http: 0, final: '', title: '', err: String(e.message || e).slice(0, 100) };
  }
}

async function pool(list, n, fn) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); }
  }));
  return out;
}

const now = new Date().toISOString();
console.log(`checking ${data.items.length} links…`);
const results = await pool(data.items, 8, async (it) => ({ it, r: await probe(it.url) }));

let changed = 0, broken = 0;
for (const { it, r } of results) {
  const wasOk = it.http === 200;
  it.http = r.http;
  it.checked_at = now;
  if (r.title) it.title = r.title;
  if (r.http === 200) {
    if (it.status === 'broken') { it.status = it.prev_status || 'live'; delete it.prev_status; }
  } else {
    broken++;
    if (wasOk || it.status !== 'broken') { it.prev_status = it.status; it.status = 'broken'; }
  }
  if (wasOk !== (r.http === 200)) changed++;
}

// discover new repos
if (!noDiscover) {
  const known = new Set([
    ...data.items.map(i => i.repo || ''),
    ...(pending.items || []).map(i => i.repo || '')
  ].map(repo => repo.toLowerCase()).filter(Boolean));
  const headers = { 'User-Agent': 'gh-map', Accept: 'application/vnd.github+json' };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  const discovered = [];
  for (const o of OWNERS) {
    try {
      const r = await fetch(`https://api.github.com/users/${o}/repos?per_page=100&sort=updated`, { headers, signal: AbortSignal.timeout(20000) });
      if (!r.ok) { console.log(`  discover ${o}: HTTP ${r.status}`); continue; }
      const repos = await r.json();
      for (const rp of repos) {
        const repoUrl = rp.html_url;
        if (SELF_REPOS.has(rp.name)) continue;
        if (known.has(repoUrl.toLowerCase())) continue;
        const isUserSite = rp.name.toLowerCase() === `${o}.github.io`.toLowerCase();
        const pageUrl = isUserSite ? `https://${o.toLowerCase()}.github.io/` : `https://${o.toLowerCase()}.github.io/${rp.name}/`;
        if (rejectedUrls.has(pageUrl.toLowerCase())) continue;
        const pr = await probe(pageUrl);
        if (pr.http !== 200) continue;
        known.add(repoUrl.toLowerCase());
        discovered.push({
          id: (o + '-' + rp.name).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          ar: rp.name, en: rp.name, group: 'new',
          desc: rp.description || 'ريبو جديد — محتاج تصنيف ووصف عربي.',
          status: 'live', http: 200, url: pageUrl, repo: repoUrl,
          owner: o, updated: (rp.updated_at || '').slice(0, 10), checked_at: now, discovered: true
        });
      }
    } catch (e) { console.log(`  discover ${o}: ${e.message}`); }
  }
  if (discovered.length) {
    pending.items.push(...discovered);
    pending.generated_at = now;
    pending.total = pending.items.length;
    fs.writeFileSync(PENDING, JSON.stringify(pending, null, 1));
    console.log(`queued ${discovered.length} new page(s) in data.pending.json for review: ${discovered.map(d => d.url).join(', ')}`);
  }
}

data.generated_at = now;
data.checked_at = now;
data.total = data.items.length;
data.counts = {};
for (const g of data.groups) data.counts[g.id] = data.items.filter(i => i.group === g.id).length;
if (!data.counts.new) data.counts.new = 0;

fs.writeFileSync(DATA, JSON.stringify(data, null, 1));
console.log(`done: ${data.items.length} links, ${broken} broken, ${changed} changed`);
process.exit(0);
