// 機票雷達：每日自動查價
// 來源一：Travelpayouts（快取價，鋪滿整個月曆）  環境變數 TRAVELPAYOUTS_TOKEN
// 來源二：SerpApi Google 航班（即時價，每天少量補查重點日）  環境變數 SERPAPI_KEY
// 用法：node scripts/fetch.mjs           （兩個金鑰都沒有時會直接結束，不改任何檔案）
import fs from 'fs';
import path from 'path';
import { runBD } from './bd.mjs';
import { runApify } from './apify.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const R = JSON.parse(fs.readFileSync(path.join(ROOT, 'routes.json'), 'utf8'));
const DATA = path.join(ROOT, 'data');
const TP = process.env.TRAVELPAYOUTS_TOKEN || '';
const SERP = process.env.SERPAPI_KEY || '';
const BDKEY = process.env.BRIGHTDATA_API_KEY || '', BDZONE = process.env.BRIGHTDATA_ZONE || '';
const APIFY = process.env.APIFY_TOKEN || '';
const DECODO = process.env.DECODO_API_KEY || '';
const MONTHS = +(process.env.MONTHS || 12);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 以台北時間為準的今天
const now = new Date(Date.now() + 8 * 3600e3);
const TODAY = now.toISOString().slice(0, 10);
const p2 = n => String(n).padStart(2, '0');
const months = [];
for (let i = 0; i < MONTHS; i++) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
  months.push(`${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}`);
}

if (!TP && !SERP && !BDKEY && !APIFY && !DECODO) {
  console.log('還沒有設定任何查價金鑰，這次不查價。');
  process.exit(0);
}

fs.mkdirSync(path.join(DATA, 'r'), { recursive: true });
const sumFile = path.join(DATA, 'summary.json');
let summary = fs.existsSync(sumFile) ? JSON.parse(fs.readFileSync(sumFile, 'utf8')) : {};
const fresh = !!summary.sample; // 範例資料不保留
const prevSerp = (!fresh && summary.serp && summary.serp.date === TODAY) ? summary.serp : { date: TODAY, used: 0 };
const prevBD = fresh ? null : summary.bd;
const prevAP = fresh ? null : summary.apify;
const prevDC = fresh ? null : summary.dc;
summary = { updated: new Date().toISOString(), sample: false, sources: [], routes: {}, log: [], serp: prevSerp, bd: prevBD, apify: prevAP, dc: prevDC, promoToday: null };

const routes = [];
for (const d of R.dests) for (const o of R.origins) {
  if (d.from === 'all' || d.from === o.code) routes.push({ o, d });
}

// ---------- 共用 ----------
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
function keepBest(list) {
  // 同一天只留：最便宜、最便宜直飛、最便宜華航
  const s = [...list].sort((a, b) => a.p - b.p);
  const out = [];
  const add = t => { if (t && !out.includes(t)) out.push(t); };
  add(s[0]); add(s.find(t => t.tr === 0)); add(s.find(t => t.al === 'CI'));
  return out;
}
function loadRoute(key) {
  const f = path.join(DATA, 'r', key + '.json');
  if (fresh || !fs.existsSync(f)) return { out: {}, in: {}, rt: {}, live: {}, hist: {}, bd: {}, bh: {}, inb: {}, ap: {} };
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  return { out: j.out || {}, in: j.in || {}, rt: j.rt || {}, live: j.live || {}, hist: j.hist || {}, bd: j.bd || {}, bh: j.bh || {}, inb: j.inb || {}, ap: j.ap || {} };
}
function prune(obj, maxAge) {
  for (const k of Object.keys(obj)) {
    const dep = k.slice(0, 10);
    const v = obj[k];
    const at = Array.isArray(v) ? (v[0] && v[0].at) : v.at;
    if (dep < TODAY || !at || daysBetween(at, TODAY) > maxAge) delete obj[k];
  }
}

// ---------- 來源一：Travelpayouts ----------
async function tp(params) {
  const u = new URL('https://api.travelpayouts.com/aviasales/v3/prices_for_dates');
  Object.entries({ sorting: 'price', unique: 'false', direct: 'false', currency: 'twd', limit: '1000', page: '1', ...params })
    .forEach(([k, v]) => u.searchParams.set(k, v));
  for (let i = 0; i < 4; i++) {
    const r = await fetch(u, { headers: { 'X-Access-Token': TP, 'Accept-Encoding': 'gzip' } });
    if (r.status === 429) { await sleep(5000 * (i + 1)); continue; }
    if (!r.ok) throw new Error(`Travelpayouts ${r.status}`);
    const j = await r.json();
    return { cur: (j.currency || 'twd').toLowerCase(), data: j.data || [] };
  }
  throw new Error('Travelpayouts 一直回 429');
}
const tick = x => ({
  p: Math.round(x.price), al: x.airline || '', fn: x.flight_number ? String(x.flight_number) : '',
  dt: x.departure_at || '', du: x.duration_to || x.duration || 0, tr: x.transfers ?? 0,
  rdt: x.return_at || '', rdu: x.duration_back || 0, rtr: x.return_transfers ?? null, at: TODAY
});

async function runTP(rt, key, o, d) {
  let n = 0;
  for (const m of months) {
    for (const [kind, orig, dest, ow] of [['out', o, d, true], ['in', d, o, true], ['rt', o, d, false]]) {
      try {
        const { cur, data } = await tp({ origin: orig, destination: dest, departure_at: m, one_way: String(ow) });
        if (cur !== 'twd') summary.log.push(`${key} 幣別 ${cur}`);
        const by = {};
        for (const x of data) {
          const t = tick(x);
          const dep = t.dt.slice(0, 10);
          if (!dep || dep < TODAY) continue;
          let k = dep;
          if (kind === 'rt') {
            const ret = t.rdt.slice(0, 10);
            if (!ret) continue;
            const len = daysBetween(dep, ret) + 1;
            if (len < 2 || len > 14) continue;
            k = dep + '|' + ret;
          }
          (by[k] || (by[k] = [])).push(t);
        }
        for (const [k, list] of Object.entries(by)) { rt[kind][k] = keepBest(list); n++; }
      } catch (e) { summary.log.push(`${key} ${m} ${kind}: ${e.message}`); }
      await sleep(250);
    }
  }
  return n;
}

// ---------- 來源二：SerpApi（Google 航班） ----------
const hol = new Set(R.calendar.holidays);
const isOff = s => { const d = new Date(s + 'T00:00:00Z'); const w = d.getUTCDay(); return w === 0 || w === 6 || hol.has(s); };
const addDay = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function leaveWindows(days) {
  // 前後都是上班日的連休區段，請假 0～4 天、總長 3～12 天
  const out = [];
  const end = addDay(TODAY, days || Math.round((R.serpMonthsAhead || 6) * 30.5));
  for (let a = addDay(TODAY, 3); a <= end; a = addDay(a, 1)) {
    if (isOff(addDay(a, -1))) continue;
    for (let len = 3; len <= 12; len++) {
      const b = addDay(a, len - 1);
      if (isOff(addDay(b, 1))) continue;
      let lv = 0; for (let x = a; x <= b; x = addDay(x, 1)) if (!isOff(x)) lv++;
      if (lv && !isOff(a) && !isOff(b)) continue;
      const clash = R.calendar.trips.some(t => a <= t.to && b >= t.from);
      if (lv <= 4 && !clash && (lv === 0 || (len >= 4 && len / lv >= 2.2))) out.push({ a, b, len, lv });
    }
  }
  return out;
}
async function serp(o, d, dep, ret) {
  const u = new URL('https://serpapi.com/search.json');
  Object.entries({ engine: 'google_flights', departure_id: o.g, arrival_id: d.g, outbound_date: dep, return_date: ret,
    type: '1', currency: 'TWD', hl: 'zh-TW', gl: 'tw', adults: '1', api_key: SERP })
    .forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u);
  if (!r.ok) throw new Error(`SerpApi ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  const all = [...(j.best_flights || []), ...(j.other_flights || [])].filter(x => x.price);
  const conv = x => ({
    p: x.price, du: x.total_duration || 0, tr: Math.max(0, (x.flights || []).length - 1),
    al: (x.flights?.[0]?.flight_number || '').split(' ')[0],
    fl: (x.flights || []).map(f => ({ al: f.airline, fn: f.flight_number, from: f.departure_airport?.id, dt: f.departure_airport?.time, to: f.arrival_airport?.id, at: f.arrival_airport?.time, du: f.duration, pl: f.airplane }))
  });
  const s = all.map(conv).sort((a, b) => a.p - b.p);
  return { at: TODAY, best: s[0] || null, direct: s.find(x => x.tr === 0) || null, ci: s.find(x => x.fl.some(f => (f.fn || '').startsWith('CI'))) || null, typical: j.price_insights?.typical_price_range || null };
}

// 今天是不是促銷期間
const promoToday = (R.promo || []).some(p => p.day16 ? TODAY.slice(8) === '16' || TODAY.slice(8) === '17' : TODAY >= p.from && TODAY <= p.to);
if (promoToday) console.log('今天在促銷期間，加強查價');

// ---------- 主流程 ----------
const store = {};
for (const { o, d } of routes) {
  const key = `${o.code}-${d.code}`;
  const rt = loadRoute(key);
  for (const k of ['out', 'in', 'rt']) prune(rt[k], 10);
  prune(rt.live, 21);
  prune(rt.bd, 30); prune(rt.inb, 30); prune(rt.ap, 60);
  for (const k of Object.keys(rt.bh)) if (k.slice(0, 10) < TODAY) delete rt.bh[k];
  store[key] = { o, d, rt };
}

if (TP) {
  summary.sources.push('travelpayouts');
  for (const [key, { o, d, rt }] of Object.entries(store)) {
    const n = await runTP(rt, key, o.code, d.code);
    console.log(key, 'Travelpayouts', n);
  }
}

if ((BDKEY && BDZONE) || DECODO) {
  if (BDKEY) summary.sources.push('brightdata');
  if (DECODO) summary.sources.push('decodo');
  await runBD({ R, store, summary, TODAY, addDay, daysBetween, isOff, KEY: BDKEY, ZONE: BDZONE, DECODO, promoToday });
}

if (APIFY) {
  summary.sources.push('apify');
  await runApify({ R, store, summary, TODAY, addDay, daysBetween, TOKEN: APIFY, promoToday, windowStarts: leaveWindows(330).map(w => w.a) });
}

if (SERP && !(BDKEY && BDZONE && process.env.SERP_ALSO !== '1')) {
  summary.sources.push('serpapi');
  // 每天挑 serpPerDay 個重點日：特休好時段 × 桃園出發，長程配長連休、短程配短連休，最近查過的跳過
  const wins = leaveWindows();
  const cand = [];
  for (const w of wins) for (const { o, d, rt } of Object.values(store)) {
    const long = d.from === 'TPE';
    if (!(o.code === 'TPE' || (o.code === 'KHH' && !long))) continue;
    if (long ? w.len < 7 : w.len > 6) continue;
    const k = w.a + '|' + w.b;
    if (rt.live[k] && daysBetween(rt.live[k].at, TODAY) < 14) continue;
    const known = rt.rt[k] || (rt.out[w.a] && rt.in[w.b]);
    const mon = w.a.slice(0, 7);
    const have = Object.keys(rt.live).filter(x => x.startsWith(mon)).length;
    cand.push({ o, d, rt, k, w, mon, score: -1.5 * have + (long ? 3 : 0) + (known ? 0 : 2) + (w.lv <= 3 ? 1 : 0) + (o.code === 'TPE' ? 0.5 : 0) - daysBetween(TODAY, w.a) / 400 + Math.random() * 1.2 });
  }
  cand.sort((a, b) => b.score - a.score);
  let used = 0;
  // 額度：問 SerpApi 還剩幾次、幾號重置，平均分到重置日前（這個查詢不扣次數）
  let daily = R.serpPerDay || 8;
  try {
    const acc = await (await fetch('https://serpapi.com/account.json?api_key=' + encodeURIComponent(SERP))).json();
    const left = acc.total_searches_left ?? acc.plan_searches_left;
    const renew = acc.plan_renewal_date;
    if (left != null) {
      const days = Math.max(1, renew ? daysBetween(TODAY, renew) : 30);
      daily = Math.max(0, Math.min(40, Math.floor((left + summary.serp.used - 3) / days)));
      summary.account = { left, renew, days, daily };
      console.log(`SerpApi 剩 ${left} 次，${renew || '?'} 重置，今天配額 ${daily}，今天已用 ${summary.serp.used}`);
    }
  } catch (e) { summary.log.push('SerpApi 額度查詢失敗：' + e.message); }
  const per = Math.max(0, daily - summary.serp.used);
  const longQ = Math.round(per * 3 / 8);
  const dests = new Set(cand.map(c => c.d.code)).size || 1;
  const cap = Math.max(1, Math.ceil(per / dests));
  const cnt = {}, pickList = [];
  for (const [isLong, q] of [[true, longQ], [false, per - longQ]]) {
    let n = 0;
    for (let round = 1; round <= cap && n < q; round++) for (const c of cand) {
      if (n >= q) break;
      if ((c.d.from === 'TPE') !== isLong || pickList.includes(c) || (cnt[c.d.code] || 0) >= round) continue;
      if (pickList.some(p => p.d.code === c.d.code && p.mon === c.mon)) continue;
      cnt[c.d.code] = (cnt[c.d.code] || 0) + 1; pickList.push(c); n++;
    }
  }
  for (const c of pickList) {
    try { c.rt.live[c.k] = await serp(c.o, c.d, c.w.a, c.w.b); console.log(c.o.code + '-' + c.d.code, c.k, 'SerpApi', c.rt.live[c.k].best?.p); }
    catch (e) { summary.log.push(`SerpApi ${c.k}: ${e.message}`); }
    used++; summary.serp.used++; await sleep(1500);
  }
}

// 歷史：每個出發日記下每天看到的最低單程價（保留 45 筆）
for (const [key, { o, d, rt }] of Object.entries(store)) {
  for (const [dep, list] of Object.entries(rt.out)) {
    if (list[0]?.at !== TODAY) continue;
    const h = rt.hist[dep] || (rt.hist[dep] = []);
    if (!h.length || h[h.length - 1][0] !== TODAY) h.push([TODAY, list[0].p]);
    if (h.length > 45) h.splice(0, h.length - 45);
  }
  for (const k of Object.keys(rt.hist)) if (k < TODAY) delete rt.hist[k];

  // 摘要：每月最低來回價（有完整來回就用，否則用去程＋回程最低相加估算）
  const sm = {};
  for (const m of months) {
    const rts = Object.entries(rt.rt).filter(([k]) => k.startsWith(m)).flatMap(([, l]) => l);
    const outs = Object.entries(rt.out).filter(([k]) => k.startsWith(m)).flatMap(([, l]) => l);
    const ins = Object.entries(rt.in).filter(([k]) => k.startsWith(m)).flatMap(([, l]) => l);
    const lives = Object.entries(rt.live).filter(([k]) => k.startsWith(m)).map(([, v]) => v.best).filter(Boolean);
    const bds = Object.entries(rt.bd).filter(([k]) => k.startsWith(m)).flatMap(([, v]) => v.out || []);
    const bmin = fn => { const v = bds.filter(fn).map(t => t.p); return v.length ? Math.min(...v) : null; };
    const min = (l, f = () => true) => { const v = l.filter(f).map(t => t.p); return v.length ? Math.min(...v) : null; };
    const est = (f) => { const a = min(outs, f), b = min(ins, f); return a && b ? a + b : null; };
    const pick = (...v) => { const x = v.filter(Boolean); return x.length ? Math.min(...x) : null; };
    sm[m] = {
      all: pick(min(rts), min(lives), est(), bmin(() => true), ...Object.entries(rt.ap).filter(([k]) => k.startsWith(m)).flatMap(([, v]) => Object.values(v.lens || {}))),
      ci: pick(bmin(t => /中華航空/.test(t.al)), min(rts, t => t.al === 'CI'), est(t => t.al === 'CI'), ...Object.entries(rt.live).filter(([k]) => k.startsWith(m)).map(([, v]) => v.ci?.p)),
      direct: pick(bmin(t => t.st === 0), min(rts, t => t.tr === 0), est(t => t.tr === 0), ...Object.entries(rt.live).filter(([k]) => k.startsWith(m)).map(([, v]) => v.direct?.p))
    };
  }
  summary.routes[key] = sm;
  fs.writeFileSync(path.join(DATA, 'r', key + '.json'), JSON.stringify({ o: o.code, d: d.code, updated: summary.updated, ...rt }));
}
fs.writeFileSync(sumFile, JSON.stringify(summary));
console.log('完成', summary.log.length ? summary.log.slice(0, 20) : '');
