// 機票雷達：每日自動查價（台北時間每天清晨）
// 查價策略（機票達人版）：
//   1. 連假、特休好時段：每週查一次「真實來回票」，同時拿來校正每條航線的來回折數
//   2. 出發日 2～11 個月的重點日（週四～六出發、週日～二回來）：查單程，含各班次時間
//   3. Apify 單程月曆：一次補一整段日子的最低單程價，讓每一格都算得出價格
//   4. 任意天數的來回價 = （去程單程＋回程單程）× 這條航線的來回折數
//   5. 2 個月內平常不查，促銷期間全部加查
// 金鑰（GitHub Secrets）：BRIGHTDATA_API_KEY、BRIGHTDATA_ZONE、DECODO_API_KEY、APIFY_TOKEN
import fs from 'fs';
import path from 'path';
import { flightsUrl } from './tfs.mjs';
import { parseLabels } from './parse.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const R = JSON.parse(fs.readFileSync(path.join(ROOT, 'routes.json'), 'utf8'));
const DATA = path.join(ROOT, 'data');
const ENV = process.env;
const BD = { key: ENV.BRIGHTDATA_API_KEY || '', zone: ENV.BRIGHTDATA_ZONE || '' };
const DECODO = ENV.DECODO_API_KEY || '';
const APIFY = ENV.APIFY_TOKEN || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T0 = Date.now(), TIME_LIMIT = (+ENV.TIME_LIMIT_MIN || 50) * 60e3;

// ---------- 日期 ----------
const TODAY = ENV.TODAY || new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addDay = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const dow = s => new Date(s + 'T00:00:00Z').getUTCDay();
const HOL = new Set(R.calendar.holidays);
const isOff = s => dow(s) === 0 || dow(s) === 6 || HOL.has(s);
const HORIZON = addDay(TODAY, 330);
const NEAR = 60; // 60 天內平常不查
const promoToday = (R.promo || []).some(p => p.day16 ? ['16', '17'].includes(TODAY.slice(8)) : TODAY >= p.from && TODAY <= p.to);

if (!BD.key && !DECODO && !APIFY) { console.log('沒有設定查價金鑰，這次不查價。'); process.exit(0); }

// ---------- 連假、特休好時段（未來 11 個月） ----------
function leaveWindows() {
  const all = [];
  for (let a = addDay(TODAY, 2); a <= HORIZON; a = addDay(a, 1)) {
    if (isOff(addDay(a, -1))) continue;
    for (let len = 3; len <= 12; len++) {
      const b = addDay(a, len - 1);
      if (b > HORIZON || isOff(addDay(b, 1))) continue;
      let lv = 0; for (let x = a; x <= b; x = addDay(x, 1)) if (!isOff(x)) lv++;
      if (lv && !isOff(a) && !isOff(b)) continue;
      if (lv > 4 || (lv > 0 && (len < 4 || len / lv < 2.2))) continue;
      all.push({ a, b, len, lv });
    }
  }
  // 同一段時間只留最划算的幾種（同請假天數取最長）
  all.sort((x, y) => (y.len / Math.max(y.lv, .5)) - (x.len / Math.max(x.lv, .5)) || y.len - x.len);
  const out = [];
  for (const w of all) {
    if (out.some(o => w.a <= o.b && w.b >= o.a && (o.lv === w.lv || (o.lv <= w.lv && o.len >= w.len - 1)))) continue;
    out.push(w);
  }
  return out.sort((x, y) => x.a < y.a ? -1 : 1);
}
const WINDOWS = leaveWindows();

// ---------- 讀取狀態 ----------
fs.mkdirSync(path.join(DATA, 's'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'r'), { recursive: true });
const sumFile = path.join(DATA, 'summary.json');
const old = fs.existsSync(sumFile) ? JSON.parse(fs.readFileSync(sumFile, 'utf8')) : {};
const month = TODAY.slice(0, 7);
const usage = old.usage && old.usage.month === month ? old.usage : { month, bd: 0, dc: 0, apUsd: 0 };
// 從舊版的用量紀錄接過來，避免額度重算
if (!old.usage) {
  if (old.bd?.month === month) usage.bd = old.bd.used || 0;
  if (old.dc?.month === month) usage.dc = old.dc.used || 0;
  if (old.apify?.month === month) usage.apUsd = old.apify.usd || 0;
  if (old.bd?.day === TODAY) { usage.day = TODAY; usage.bdDay = old.bd.dayUsed || 0; usage.dcDay = 0; usage.apDay = 0; }
}
if (usage.day !== TODAY) { usage.day = TODAY; usage.bdDay = 0; usage.dcDay = 0; usage.apDay = 0; }
const log = [];

const routes = [];
for (const d of R.dests) for (const o of R.origins) if (d.from === 'all' || d.from === o.code) routes.push({ o, d, key: `${o.code}-${d.code}`, long: d.from === 'TPE' });
const S = {};
for (const r of routes) {
  const f = path.join(DATA, 's', r.key + '.json');
  let s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  if (!s) {
    // 從舊格式搬過來
    s = { rt: {}, out: {}, in: {}, aout: {}, ain: {}, hist: {} };
    const of = path.join(DATA, 'r', r.key + '.json');
    if (fs.existsSync(of)) {
      const j = JSON.parse(fs.readFileSync(of, 'utf8'));
      for (const [k, v] of Object.entries(j.bd || {})) if (v.out?.length) s.rt[k] = { at: v.at, opts: v.out };
      for (const [k, v] of Object.entries(j.inb || {})) if (v.list?.length) s.in[k] = { at: v.at, opts: v.list };
      for (const [dt, v] of Object.entries(j.ap || {})) {
        const L = v.lens || (v.len ? { [v.len]: v.p } : {});
        for (const [n, p] of Object.entries(L)) s.rt[dt + '|' + addDay(dt, +n - 1)] = s.rt[dt + '|' + addDay(dt, +n - 1)] || { at: v.at, opts: [{ p, al: '', st: null }] };
      }
      for (const [k, h] of Object.entries(j.bh || {})) s.hist['rt|' + k] = h;
    }
  }
  // 清掉過期與太舊的資料
  const keep = (k, v, maxAge) => k.slice(0, 10) >= TODAY && v && v.at && days(v.at, TODAY) <= maxAge;
  for (const t of ['rt', 'out', 'in']) for (const k of Object.keys(s[t])) if (!keep(k, s[t][k], 75)) delete s[t][k];
  for (const t of ['aout', 'ain']) for (const k of Object.keys(s[t])) if (!keep(k, s[t][k], 90)) delete s[t][k];
  for (const k of Object.keys(s.hist)) if (k.split('|')[1] < TODAY) delete s.hist[k];
  S[r.key] = s;
}

// ---------- 額度 ----------
const [yy, mm] = month.split('-').map(Number);
const daysLeft = new Date(Date.UTC(yy, mm, 0)).getUTCDate() - +TODAY.slice(8) + 1;
const boost = promoToday ? 2 : 1;
const dailyQuota = (cap, used, usedToday) => Math.max(0, Math.min(cap - used, Math.floor((cap - used + usedToday) / daysLeft * boost) - usedToday));
let bdLeft = BD.key && BD.zone ? dailyQuota(R.bdMonthly || 4500, usage.bd, usage.bdDay) : 0;
let dcLeft = DECODO ? dailyQuota(R.decodoMonthly || 2500, usage.dc, usage.dcDay) : 0;
if (ENV.MAX_CALLS) { bdLeft = Math.min(bdLeft, +ENV.MAX_CALLS); dcLeft = Math.min(dcLeft, +ENV.MAX_CALLS); }
console.log(`今天 ${TODAY}${promoToday ? '（促銷期間）' : ''}：Bright Data 可用 ${bdLeft}（本月 ${usage.bd}），Decodo 可用 ${dcLeft}（本月 ${usage.dc}）`);

// ---------- Google 航班頁面（Bright Data / Decodo 輪流） ----------
let flip = 0;
async function page(q) {
  for (let t = 0; t < 3; t++) {
    if (Date.now() - T0 > TIME_LIMIT) return null;
    const useDC = dcLeft > 0 && (bdLeft <= 0 || flip++ % 2 === 0);
    if (!useDC && bdLeft <= 0) return null;
    try {
      let html = '';
      if (useDC) {
        dcLeft--; usage.dc++; usage.dcDay++;
        const r = await fetch('https://data.decodo.com/v1/scrape', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + DECODO }, body: JSON.stringify({ url: flightsUrl(q), headless: 'html' }), signal: AbortSignal.timeout(120000) });
        if (r.status === 402 || r.status === 403) { dcLeft = 0; log.push('Decodo 額度用完或被拒 ' + r.status); }
        const j = await r.json().catch(() => ({}));
        html = j?.results?.[0]?.content || '';
      } else {
        bdLeft--; usage.bd++; usage.bdDay++;
        const r = await fetch('https://api.brightdata.com/request', { method: 'POST', headers: { Authorization: 'Bearer ' + BD.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ zone: BD.zone, url: flightsUrl(q), format: 'raw' }), signal: AbortSignal.timeout(90000) });
        if (r.status === 402 || r.status === 403) { bdLeft = 0; log.push('Bright Data 額度用完或被拒 ' + r.status); }
        html = r.ok ? await r.text() : '';
      }
      const list = html ? parseLabels(html) : [];
      if (list.length) return list;
    } catch (e) { log.push((useDC ? 'Decodo ' : 'BD ') + e.message); }
    await sleep(800);
  }
  return null;
}
const withYear = (base, mmdd) => { const y0 = +base.slice(0, 4); return (mmdd < base.slice(5) ? y0 + 1 : y0) + '-' + mmdd; };
// 每天每個方向只留 8 班：最便宜幾班＋時間好的＋華航＋直飛
function trim(list, base) {
  const seen = new Set(), all = [];
  for (const x of list.sort((a, b) => a.p - b.p)) {
    const k = x.al + x.dt + x.at; if (seen.has(k)) continue; seen.add(k);
    all.push({ p: x.p, al: x.al, st: x.st, dd: withYear(base, x.dd), dt: x.dt, ad: withYear(base, x.ad), at: x.at, du: x.du, via: x.via.length ? x.via : undefined });
  }
  const pick = new Set(all.slice(0, 4));
  const hm = t => +t.slice(0, 2) * 60 + +t.slice(3);
  const add = f => { const x = all.find(f); if (x) pick.add(x); };
  add(x => x.st === 0); add(x => /中華航空/.test(x.al));
  add(x => hm(x.dt) >= 6 * 60 && hm(x.at) <= 14 * 60 && x.ad === x.dd);
  add(x => hm(x.dt) >= 15 * 60 && x.ad === x.dd);
  return [...pick].sort((a, b) => a.p - b.p).slice(0, 8);
}

// ---------- 排程：今天要查什麼 ----------
const jobs = [];
const age = v => v ? days(v.at, TODAY) : 999;
const pairN = {};
for (const r of routes) { const s = S[r.key]; pairN[r.key] = Object.keys(s.rt).filter(k => { const [a, b] = k.split('|'); return (s.out[a] || s.aout[a]) && (s.in[b] || s.ain[b]); }).length; }
for (const r of routes) {
  const s = S[r.key], d = r.d;
  const isMain = r.o.code === 'TPE', isKHH = r.o.code === 'KHH' && !r.long;
  if (!isMain && !isKHH) continue;
  const pen = isMain ? 0 : -3;
  // 1. 連假、特休好時段：真實來回，每週一次（2 個月內每 2 週，促銷期間每 2 天）
  for (const w of WINDOWS) {
    if (w.len < d.minLen || (r.long && w.len < 7) || (!r.long && w.len > 10)) continue;
    const k = w.a + '|' + w.b, a = age(s.rt[k]), lead = days(TODAY, w.a);
    const need = promoToday ? 2 : lead < NEAR ? 14 : 7;
    if (a < need) continue;
    jobs.push({ r, kind: 'rt', q: { dep: w.a, ret: w.b }, k, score: 100 + pen + Math.min(a, 30) / 3 - lead / 120 });
    // 來回折數樣本不夠時，同一段假順便查去程、回程單程，拿來校正折數
    if (pairN[r.key] < 6) {
      const sc = 100 + pen + Math.min(a, 30) / 3 - lead / 120;
      if (age(s.out[w.a]) >= need) jobs.push({ r, kind: 'out', pair: 1, q: { dep: w.a }, k: w.a, score: sc - .01 });
      if (age(s.in[w.b]) >= need) jobs.push({ r, kind: 'in', pair: 1, q: { dep: w.b }, k: w.b, score: sc - .02 });
    }
  }
  if (!isMain) continue;
  // 2. 重點日單程：去程週四～六、回程週日～二；2～4 個月每月一次、4～11 個月每 3 週一次
  for (let x = addDay(TODAY, NEAR); x <= HORIZON; x = addDay(x, 1)) {
    const wd = dow(x), lead = days(TODAY, x);
    const need = promoToday ? 4 : lead < 120 ? 30 : 21;
    if ([4, 5, 6].includes(wd)) { const a = age(s.out[x]); if (a >= need) jobs.push({ r, kind: 'out', q: { dep: x }, k: x, score: 50 + Math.min(a, 60) / 4 + (lead >= 120 ? 5 : 0) }); }
    if ([0, 1, 2].includes(wd)) { const a = age(s.in[x]); if (a >= need) jobs.push({ r, kind: 'in', q: { dep: x }, k: x, score: 49 + Math.min(a, 60) / 4 + (lead >= 120 ? 5 : 0) }); }
  }
}
jobs.sort((a, b) => b.score - a.score || Math.random() - .5);
// 目的地輪流排，避免同一個目的地吃光額度
const byKind = {}; for (const j of jobs) { const g = (j.kind === 'rt' || j.pair ? 'rt' : 'ow') + j.r.key; (byKind[g] || (byKind[g] = [])).push(j); }
const rtQ = Object.entries(byKind).filter(([g]) => g.startsWith('rt')).map(([, v]) => v);
const owQ = Object.entries(byKind).filter(([g]) => g.startsWith('ow')).map(([, v]) => v);
const ordered = [];
const rr = qs => { while (qs.some(q => q.length)) for (const q of qs) if (q.length) ordered.push(q.shift()); };
rr(rtQ); rr(owQ);
console.log(`待查：連假來回 ${jobs.filter(j => j.kind === 'rt').length}、單程 ${jobs.filter(j => j.kind !== 'rt').length}`);

// ---------- Apify 單程月曆：先跑，補滿每一天（最多 20 分鐘） ----------
const APIFY_LIMIT = 20 * 60e3;
if (APIFY) {
  const cap = R.apifyMonthlyUSD || 4.5;
  let rows = Math.floor(Math.min(cap - usage.apUsd, (cap - usage.apUsd) / daysLeft * boost) / 0.001);
  console.log(`Apify：本月約 $${usage.apUsd.toFixed(2)}，今天可查 ${rows} 天`);
  const tasks = [];
  for (const r of routes) {
    if (r.o.code !== 'TPE') continue;
    const s = S[r.key];
    // 以月為單位；去程、回程同一個月的分數相同，會排在一起一次補完
    for (let a = addDay(TODAY, NEAR); a <= HORIZON;) {
      const mEnd = addDay(addDay(a.slice(0, 8) + '01', 40).slice(0, 8) + '01', -1);
      const b = mEnd < HORIZON ? mEnd : HORIZON, span = days(a, b) + 1;
      const cov = dir => Object.entries(s[dir]).filter(([k]) => k >= a && k <= b);
      const ag = dir => { const h = cov(dir); return h.length ? Math.max(...h.map(([, v]) => days(v.at, TODAY))) : 999; };
      const need = Math.max(ag('aout'), ag('ain'));
      const thin = cov('aout').length < span * .8 || cov('ain').length < span * .8;
      if (need >= 21 || thin) for (const dir of ['aout', 'ain']) tasks.push({ r, dir, a, span, score: need + (thin ? 500 : 0) });
      a = addDay(b, 1);
    }
  }
  tasks.sort((x, y) => y.score - x.score || (x.r.key < y.r.key ? -1 : x.r.key > y.r.key ? 1 : 0) || (x.a < y.a ? -1 : x.a > y.a ? 1 : 0) || (x.dir === 'aout' ? -1 : 1));
  const ACTOR = 'lergassy~google-flights-scraper';
  for (const t of tasks) {
    if (rows < t.span || Date.now() - T0 > APIFY_LIMIT) break;
    const o = t.r.o.g.split(',')[0], d = t.r.d.g.split(',')[0];
    const input = { origin: t.dir === 'aout' ? o : d, destination: t.dir === 'aout' ? d : o, departureDate: t.a, calendarDays: t.span, calendarOnly: true, currency: 'TWD', market: 'TW', adults: 1, cabinClass: 'economy' };
    try {
      const res = await fetch(`https://api.apify.com/v2/acts/${ACTOR}/run-sync-get-dataset-items?timeout=240&token=${encodeURIComponent(APIFY)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(280000) });
      if (!res.ok) { log.push(`Apify ${res.status} ${(await res.text()).slice(0, 100)}`); if ([402, 403].includes(res.status)) break; continue; }
      const items = await res.json(); let n = 0;
      for (const it of items) {
        if (it.type !== 'calendar_day' || !it.date || it.price == null) continue;
        S[t.r.key][t.dir][it.date] = { at: TODAY, p: Math.round(it.price) }; n++;
      }
      rows -= Math.max(n, 1); usage.apUsd = +(usage.apUsd + n * 0.001).toFixed(3);
      console.log(`Apify ${t.r.key} ${t.dir === 'aout' ? '去程' : '回程'} ${t.a} ${t.span} 天 → ${n}`);
    } catch (e) { log.push('Apify ' + e.message); }
  }
}

// ---------- 執行 ----------
let ok = 0, fail = 0, idx = 0;
const routeOf = r => ({ from: r.kind === 'in' ? r.r.d.g : r.r.o.g, to: r.kind === 'in' ? r.r.o.g : r.r.d.g });
async function worker() {
  while (idx < ordered.length && bdLeft + dcLeft > 0 && Date.now() - T0 < TIME_LIMIT) {
    const j = ordered[idx++]; const s = S[j.r.key];
    const { from, to } = routeOf(j);
    const list = await page(j.kind === 'rt' ? { from, to, dep: j.q.dep, ret: j.q.ret } : { from, to, dep: j.q.dep });
    if (!list) { fail++; continue; }
    ok++;
    const opts = trim(list, j.q.dep);
    s[j.kind][j.k] = { at: TODAY, opts };
    const hk = j.kind + '|' + j.k, h = s.hist[hk] || (s.hist[hk] = []);
    if (!h.length || h[h.length - 1][0] !== TODAY) h.push([TODAY, opts[0].p]);
    if (h.length > 20) h.splice(0, h.length - 20);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
console.log(`Google 航班頁面：成功 ${ok}、失敗 ${fail}；Bright Data 本月 ${usage.bd}、Decodo 本月 ${usage.dc}`);

// ---------- 算價格：單程最低、來回折數、好價門檻 ----------
const minOf = (o, f = () => true) => { const v = (o?.opts || []).filter(f).map(x => x.p); return v.length ? Math.min(...v) : null; };
const isCI = x => /中華航空/.test(x.al), isDir = x => x.st === 0;
const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
const quant = (a, q) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(q * b.length))] : null; };

// 單程最低價（各班次查到的，或 Apify 月曆）
function owPrice(s, dir, date) {
  const v = s[dir][date], a = s[dir === 'out' ? 'aout' : 'ain'][date];
  const p = [minOf(v), a?.p].filter(x => x != null);
  if (!p.length) return null;
  const best = Math.min(...p);
  return { p: best, at: (v && minOf(v) === best) ? v.at : a.at, ci: minOf(v, isCI), dir: minOf(v, isDir) };
}
// 來回折數：真實來回價 ÷（去程單程＋回程單程），每條航線取中位數
const ratios = {}, regionR = {};
for (const r of routes) {
  const s = S[r.key], rs = [];
  for (const [k, v] of Object.entries(s.rt)) {
    const [a, b] = k.split('|'), o = owPrice(s, 'out', a), i = owPrice(s, 'in', b), p = minOf(v);
    if (o && i && p) rs.push(p / (o.p + i.p));
  }
  ratios[r.key] = { n: rs.length, v: rs.length ? Math.max(.5, Math.min(1.05, median(rs))) : null };
  if (rs.length) (regionR[r.d.region] || (regionR[r.d.region] = [])).push(...rs);
}
for (const r of routes) if (!ratios[r.key].v) {
  const g = regionR[r.d.region];
  ratios[r.key] = { n: 0, v: g && g.length >= 3 ? Math.max(.5, Math.min(1.05, median(g))) : (r.long ? .85 : .95), guess: true };
}

// 任一出發日、任一天數的來回價
function rtQuote(r, dep, n) {
  const s = S[r.key], ret = addDay(dep, n - 1), k = dep + '|' + ret;
  if (s.rt[k]) return { p: minOf(s.rt[k]), src: 'rt', at: s.rt[k].at };
  const o = owPrice(s, 'out', dep), i = owPrice(s, 'in', ret);
  if (o && i) return { p: Math.round((o.p + i.p) * ratios[r.key].v / 10) * 10, src: 'est', at: o.at < i.at ? o.at : i.at };
  return null;
}

// ---------- 輸出 ----------
const summary = { updated: new Date().toISOString(), today: TODAY, promoToday, usage, log: log.slice(0, 30), routes: {}, deals: [], windows: [] };
const months = []; for (let i = 0; i < 12; i++) { const x = new Date(Date.UTC(+TODAY.slice(0, 4), +TODAY.slice(5, 7) - 1 + i, 1)); months.push(x.toISOString().slice(0, 7)); }
for (const r of routes) {
  const s = S[r.key], d = r.d;
  // 好價門檻：用預設天數的所有來回價（實查＋推算）分布
  const sample = [];
  for (let x = addDay(TODAY, 14); x <= HORIZON; x = addDay(x, 1)) { const q = rtQuote(r, x, d.defLen); if (q) sample.push(q.p); }
  for (const v of Object.values(s.rt)) { const p = minOf(v); if (p) sample.push(p); }
  const q = sample.length >= 8 ? [.15, .35, .5, .65, .85].map(t => quant(sample, t)) : null;
  // 每月最低（預設天數附近）
  const mo = {};
  for (const m of months) {
    let all = null, ci = null, dr = null;
    for (let x = m + '-01'; x.startsWith(m); x = addDay(x, 1)) {
      if (x < addDay(TODAY, 2)) continue;
      for (let n = d.minLen; n <= d.defLen + 2; n++) { const qq = rtQuote(r, x, n); if (qq && (all == null || qq.p < all)) all = qq.p; }
      const o = owPrice(s, 'out', x), i = owPrice(s, 'in', addDay(x, d.defLen - 1)), f = ratios[r.key].v;
      if (o?.ci && i?.ci) { const p = Math.round((o.ci + i.ci) * f); if (ci == null || p < ci) ci = p; }
      if (o?.dir && i?.dir) { const p = Math.round((o.dir + i.dir) * f); if (dr == null || p < dr) dr = p; }
    }
    for (const [k, v] of Object.entries(s.rt)) if (k.startsWith(m)) {
      const p = minOf(v), pc = minOf(v, isCI), pd = minOf(v, isDir);
      if (p && (all == null || p < all)) all = p; if (pc && (ci == null || pc < ci)) ci = pc; if (pd && (dr == null || pd < dr)) dr = pd;
    }
    mo[m] = { all, ci, direct: dr };
  }
  summary.routes[r.key] = { months: mo, q, ratio: ratios[r.key] };

  // 網頁用的精簡檔：每天的單程最低（含華航、直飛）、所有真實來回
  const P = { o: r.o.code, d: d.code, ratio: ratios[r.key].v, ratioN: ratios[r.key].n, q, out: {}, in: {}, rt: {} };
  const keys = new Set([...Object.keys(s.out), ...Object.keys(s.aout)]);
  for (const x of keys) { const o = owPrice(s, 'out', x); if (o) P.out[x] = [o.p, o.at, o.ci, o.dir]; }
  const ikeys = new Set([...Object.keys(s.in), ...Object.keys(s.ain)]);
  for (const x of ikeys) { const i = owPrice(s, 'in', x); if (i) P.in[x] = [i.p, i.at, i.ci, i.dir]; }
  for (const [k, v] of Object.entries(s.rt)) P.rt[k] = [minOf(v), v.at, minOf(v, isCI), minOf(v, isDir)];
  fs.writeFileSync(path.join(DATA, 'r', r.key + '.json'), JSON.stringify(P));
  // 班次細節（點進某天才讀）：依月份分檔
  const dir = path.join(DATA, 'd', r.key); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const byM = {};
  const put = (t, k, v) => { const m = k.slice(0, 7); (byM[m] || (byM[m] = { out: {}, in: {}, rt: {} }))[t][k] = v; };
  for (const t of ['out', 'in', 'rt']) for (const [k, v] of Object.entries(s[t])) if (v.opts?.length && v.opts[0].al) put(t, k, { at: v.at, opts: v.opts, h: s.hist[t + '|' + k] });
  for (const [m, v] of Object.entries(byM)) fs.writeFileSync(path.join(dir, m + '.json'), JSON.stringify(v));
  fs.writeFileSync(path.join(DATA, 's', r.key + '.json'), JSON.stringify(s));

  // 好價清單：出發日 14 天後，預設天數或特休時段，低於好價門檻
  if (q && r.o.code === 'TPE') {
    const cand = [];
    for (let x = addDay(TODAY, 14); x <= HORIZON; x = addDay(x, 1)) {
      const qq = rtQuote(r, x, d.defLen); if (qq && qq.p <= q[0]) cand.push({ dep: x, n: d.defLen, ...qq });
    }
    for (const [k, v] of Object.entries(s.rt)) { const [a, b] = k.split('|'); const p = minOf(v); if (a >= addDay(TODAY, 14) && p && p <= q[0]) cand.push({ dep: a, n: days(a, b) + 1, p, src: 'rt', at: v.at }); }
    cand.sort((a, b) => a.p - b.p);
    const seen = new Set();
    for (const c of cand) { const mk = c.dep.slice(0, 7); if (seen.has(mk)) continue; seen.add(mk); summary.deals.push({ r: r.key, d: d.code, ...c, mid: q[2], off: Math.round((1 - c.p / q[2]) * 100) }); }
  }
}
summary.deals.sort((a, b) => b.off - a.off); summary.deals = summary.deals.slice(0, 40);
// 連假比價：每個連假 × 每個目的地
for (const w of WINDOWS) {
  const items = [];
  for (const r of routes) {
    if (r.o.code !== 'TPE' || w.len < r.d.minLen || (r.long && w.len < 7)) continue;
    const qq = rtQuote(r, w.a, w.len); if (!qq) continue;
    const q = summary.routes[r.key].q;
    items.push({ d: r.d.code, ...qq, lvl: q ? (qq.p <= q[0] ? 0 : qq.p <= q[1] ? 1 : qq.p <= q[3] ? 2 : qq.p <= q[4] ? 3 : 4) : null });
  }
  items.sort((a, b) => a.p - b.p);
  summary.windows.push({ ...w, items });
}
fs.writeFileSync(sumFile, JSON.stringify(summary));
console.log(`完成：好價 ${summary.deals.length} 筆，連假 ${summary.windows.length} 段；Apify 本月 $${usage.apUsd}`);
