#!/usr/bin/env node
// فحص كل الروابط في data.json + اكتشاف أي صفحة Pages جديدة + إثبات إن الخريطة كاملة
// usage: node scripts/verify.mjs [--no-discover] [--no-auto-add] [--allow-missing]
// exit: 0 تمام · 2 فيه صفحة حيّة مش على الخريطة · 3 الاكتشاف نفسه مشتغلش (مش ممكن نشهد بالاكتمال)
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..');
const DATA = path.join(ROOT, 'data.json');
const PENDING = path.join(ROOT, 'data.pending.json');
const CLASSIFY = path.join(ROOT, 'scripts', 'classify.json');

const OWNERS = ['NxEG', 'barqstudio-labs', 'ahmedashour3039', 'Offer24'];
const SELF_REPOS = new Set(['github-map-k9w3m']);
const TOKEN = process.env.GITHUB_TOKEN || '';
const argv = process.argv.slice(2);
const noDiscover = argv.includes('--no-discover');
const noAutoAdd = argv.includes('--no-auto-add');
const allowMissing = argv.includes('--allow-missing');
const simArg = argv.find(a => a.startsWith('--simulate-missing='));
const simMissing = simArg ? simArg.slice('--simulate-missing='.length).split(',').map(s => s.trim()).filter(Boolean) : [];
const testMode = simMissing.length > 0;
const inCI = !!process.env.GITHUB_ACTIONS;

const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const classifyRaw = fs.existsSync(CLASSIFY) ? JSON.parse(fs.readFileSync(CLASSIFY, 'utf8')) : { items: {} };
const classify = {};
for (const [u, v] of Object.entries(classifyRaw.items || {})) classify[u.toLowerCase()] = v;

const rejectedUrls = new Set((data.rejected || []).map(r => (r.url || '').toLowerCase()));

function note(msg) { console.log(msg); if (inCI) console.log(`::notice::${msg}`); }
function warn(msg) { console.log('⚠ ' + msg); if (inCI) console.log(`::warning::${msg}`); }
function err(msg) { console.error('✖ ' + msg); if (inCI) console.log(`::error::${msg}`); }

async function probe(url) {
  try {
    const r = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
      headers: { 'User-Agent': 'Mozilla/5.0 gh-map-linkcheck' }
    });
    let title = '', bytes = 0;
    if (r.status === 200) {
      const t = await r.text();
      bytes = t.length;
      const m = t.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i);
      if (m) title = m[1].replace(/\s+/g, ' ').trim();
    }
    return { http: r.status, final: r.url, title, bytes };
  } catch (e) {
    return { http: 0, final: '', title: '', bytes: 0, err: String(e.message || e).slice(0, 100) };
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

// صفحة حقيقية = 200 وصفحة الخطأ بتاعة Pages مش داخلة جوّاها
function isRealPage(p) {
  if (p.http !== 200) return false;
  const t = (p.title || '').toLowerCase();
  if (/^(404|page not found|site not found)/.test(t)) return false;
  return true;
}

function shortTitle(title) {
  const t = (title || '').split(/[—|·-]/)[0].trim();
  return t.length > 60 ? t.slice(0, 60) : t;
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// كل ريبوهات الحساب، بصفحات (مش أول ١٠٠ بس)
async function reposOf(owner) {
  const out = [];
  const headers = { 'User-Agent': 'gh-map', Accept: 'application/vnd.github+json' };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  for (let page = 1; page <= 10; page++) {
    const r = await fetch(`https://api.github.com/users/${owner}/repos?per_page=100&page=${page}&sort=updated`, {
      headers, signal: AbortSignal.timeout(20000)
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const arr = await r.json();
    if (!Array.isArray(arr)) throw new Error('رد غير متوقع من GitHub');
    out.push(...arr);
    if (arr.length < 100) break;
  }
  return out;
}

// ---------- ١) فحص كل الروابط الموجودة ----------
const now = new Date().toISOString();
console.log(`checking ${data.items.length} links…`);
const results = await pool(data.items, 8, async (it) => {
  let r = await probe(it.url);
  // محاولة تانية قبل ما نعلن إن الرابط وقع — صفحة Pages بترجع 503 لحظيًا كتير
  if (r.http !== 200) {
    await new Promise(res => setTimeout(res, 1500));
    const again = await probe(it.url);
    if (again.http === 200) r = again;
  }
  return { it, r };
});

let broken = 0, changed = 0;
for (const { it, r } of results) {
  const wasOk = it.http === 200;
  it.http = r.http;
  it.checked_at = now;
  if (r.title) it.title = r.title;
  if (r.bytes) it.bytes = r.bytes;
  if (r.http === 200) {
    if (it.status === 'broken') { it.status = it.prev_status || 'live'; delete it.prev_status; }
  } else {
    broken++;
    if (wasOk || it.status !== 'broken') { it.prev_status = it.status; it.status = 'broken'; }
  }
  if (wasOk !== (r.http === 200)) changed++;
}

// ---------- ٢) الاكتشاف + فحص الاكتمال ----------
// كل صفحة Pages حيّة على الحسابات لازم تكون في data.json. اللي مش موجود بيتضاف
// فورًا لمجموعة «جديد» (مش مخزون في ملف محدش بيقراه)، والفحص بيفضل أحمر لحد ما يتصنّف.
const urls = () => new Set(data.items.map(i => (i.url || '').toLowerCase()));
let covered = urls();

function isCovered(base) {
  const b = base.toLowerCase();
  for (const u of covered) if (u === b || u.startsWith(b)) return true;
  return false;
}

const livePages = [];
const missing = [];      // حيّة ومش على الخريطة
const notLive = [];      // ريبو عليه Pages بس الصفحة مش شغالة
const apiErrors = [];
const added = [];

if (!noDiscover) {
  for (const o of OWNERS) {
    let repos;
    try {
      repos = await reposOf(o);
    } catch (e) {
      apiErrors.push(`${o}: ${e.message}`);
      err(`discover ${o}: ${e.message} — مش ممكن نتأكد إن الخريطة كاملة`);
      continue;
    }
    for (const rp of repos) {
      if (!rp.has_pages) continue;
      if (SELF_REPOS.has(rp.name)) continue;
      const isUserSite = rp.name.toLowerCase() === `${o}.github.io`.toLowerCase();
      const base = isUserSite
        ? `https://${o.toLowerCase()}.github.io/`
        : `https://${o.toLowerCase()}.github.io/${rp.name}/`;
      if (rejectedUrls.has(base.toLowerCase())) continue;
      if (isUserSite) { livePages.push({ url: base, repo: rp.html_url, owner: o, hostRoot: true }); continue; }
      if (isCovered(base)) { livePages.push({ url: base, repo: rp.html_url, owner: o }); continue; }

      const pr = await probe(base);
      if (!isRealPage(pr)) {
        notLive.push({ url: base, http: pr.http, repo: rp.html_url });
        continue;
      }
      livePages.push({ url: base, repo: rp.html_url, owner: o });
      const entry = {
        url: base,
        repo: rp.html_url,
        owner: o,
        repoName: rp.name,
        title: pr.title,
        desc: rp.description || '',
        updated: (rp.updated_at || '').slice(0, 10),
        created: (rp.created_at || '').slice(0, 10),
        bytes: pr.bytes
      };
      missing.push(entry);

      if (noAutoAdd) continue;
      const c = classify[base.toLowerCase()] || {};
      const item = {
        id: c.id || slug(`${o}-${rp.name}`),
        ar: c.ar || shortTitle(pr.title) || rp.name,
        en: c.en || rp.name,
        group: c.group || 'new',
        desc: c.desc || rp.description || 'صفحة جديدة — محتاجة تصنيف ووصف عربي.',
        status: c.status || 'live',
        http: 200,
        lang: c.lang || 'ar',
        url: base,
        repo: rp.html_url,
        owner: o,
        updated: (rp.updated_at || '').slice(0, 10),
        title: pr.title || '',
        bytes: pr.bytes,
        checked_at: now,
        discovered: true
      };
      data.items.push(item);
      covered.add(base.toLowerCase());
      added.push(item);
      note(`discovered ${base} → group «${item.group}»`);
    }
  }
}

// وضع الاختبار: صفحات حيّة مفترضة عشان نثبت إن البوابة بتفشل (وضع الاختبار مبيكتبش أي ملف)
for (const u of simMissing) {
  livePages.push({ url: u, repo: '(اختبار)', owner: '', simulated: true });
  missing.push({ url: u, repo: '(اختبار)', owner: '', simulated: true });
  err(`اختبار البوابة: صفحة حيّة مفترضة مش على الخريطة: ${u}`);
}

// ---------- ٣) تطبيق ملف التصنيف على الموجود كذلك ----------
let classified = 0;
for (const it of data.items) {
  const c = classify[(it.url || '').toLowerCase()];
  if (!c) continue;
  let touched = false;
  for (const k of ['ar', 'en', 'desc', 'group', 'status', 'lang', 'id']) {
    if (c[k] && it[k] !== c[k]) { it[k] = c[k]; touched = true; }
  }
  if (touched) classified++;
}

// ---------- ٤) الحسابات والحفظ ----------
data.generated_at = now;
data.checked_at = now;
data.total = data.items.length;
data.counts = {};
for (const g of data.groups) data.counts[g.id] = data.items.filter(i => i.group === g.id).length;
data.rejected_count = (data.rejected || []).length;

const unclassified = data.items.filter(i => i.group === 'new');
const missingFromMap = missing.filter(m => !added.some(a => a.url.toLowerCase() === m.url.toLowerCase()));
const inMap = livePages.length - missingFromMap.length;

data.completeness = {
  checked_at: now,
  owners: OWNERS,
  live_pages: livePages.length,
  in_map: inMap,
  missing_from_map: missingFromMap.length,
  unclassified: unclassified.length,
  api_errors: apiErrors.length
};

if (!testMode) fs.writeFileSync(DATA, JSON.stringify(data, null, 1));

// التقرير: ملف المراجعة بقى تقرير — الصفحة بتقرا data.json نفسه
const pending = {
  generated_at: now,
  note: 'تقرير مراجعة: الصفحات دي اتضافت لـ data.json في مجموعة «new». صنّفها من scripts/classify.json.',
  total: unclassified.length,
  items: unclassified.map(i => ({ url: i.url, repo: i.repo, owner: i.owner, group: i.group, desc: i.desc, checked_at: i.checked_at })),
  missing_from_map: missingFromMap.map(m => ({ url: m.url, repo: m.repo, owner: m.owner })),
  api_errors: apiErrors,
  completeness: data.completeness
};
if (!testMode) fs.writeFileSync(PENDING, JSON.stringify(pending, null, 1));

// ---------- ٥) الملخص ----------
console.log('');
console.log('== ملخص الفحص ==');
console.log(`روابط الخريطة: ${data.items.length} · متوقف: ${broken} · اتغير: ${changed}`);
console.log(`صفحات Pages حيّة على الحسابات: ${livePages.length} · على الخريطة: ${inMap}`);
console.log(`اتضافوا في التشغيل ده: ${added.length} · غير مصنّفين: ${unclassified.length}`);
console.log(`ريبوهات عليها Pages بس مش شغالة (متسجّلوش): ${notLive.length}`);
if (added.length) console.log('اتضاف: ' + added.map(a => a.url).join(', '));
if (unclassified.length) console.log('محتاج تصنيف: ' + unclassified.map(i => i.url).join(', '));
if (missingFromMap.length) console.log('ناقص من الخريطة: ' + missingFromMap.map(m => m.url).join(', '));
if (apiErrors.length) console.log('أخطاء GitHub API: ' + apiErrors.join(' | '));

if (inCI) {
  const lines = [];
  lines.push('### فحص خريطة روابط جيت هب');
  lines.push('');
  lines.push(`| المقياس | القيمة |`);
  lines.push(`| --- | --- |`);
  lines.push(`| روابط على الخريطة | ${data.items.length} |`);
  lines.push(`| صفحات Pages حيّة | ${livePages.length} |`);
  lines.push(`| ناقصة من الخريطة | ${missingFromMap.length} |`);
  lines.push(`| غير مصنّفة («جديد») | ${unclassified.length} |`);
  lines.push(`| روابط متوقفة | ${broken} |`);
  if (added.length) lines.push('', '**اتضافت في التشغيل ده:** ' + added.map(a => a.url).join(' · '));
  if (unclassified.length) lines.push('', '**محتاجة تصنيف:** ' + unclassified.map(i => i.url).join(' · '));
  if (missingFromMap.length) lines.push('', '**⚠ ناقصة من الخريطة:** ' + missingFromMap.map(m => m.url).join(' · '));
  if (apiErrors.length) lines.push('', '**⚠ أخطاء GitHub API:** ' + apiErrors.join(' | '));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

for (const u of unclassified) warn(`صفحة حيّة على الحساب لسه في مجموعة «جديد» (محتاجة تصنيف): ${u.url}`);
for (const m of missingFromMap) err(`صفحة حيّة على الحساب مش على الخريطة: ${m.url} (${m.repo})`);

// ---------- ٦) كود الخروج ----------
if (apiErrors.length && !allowMissing) {
  err('الاكتشاف مشتغلش على حساب واحد على الأقل — مش ممكن نشهد إن الخريطة كاملة.');
  process.exit(3);
}
if (missingFromMap.length && !allowMissing) {
  err(`الخريطة ناقصة ${missingFromMap.length} صفحة حيّة.`);
  process.exit(2);
}
console.log(`done: ${data.items.length} links, ${broken} broken, ${changed} changed, ${added.length} added`);
process.exit(0);
