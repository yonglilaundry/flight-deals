// 來源三：Bright Data 讀 Google 航班（每月免費 5,000 次，程式上限 bdMonthly）
// 每一組行程查兩次：來回（拿去程各班次與來回總價）＋回程當天單程（拿回程各班次）
import { flightsUrl } from './tfs.mjs';
import { parseLabels } from './parse.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function runBD(ctx) {
  const { R, store, summary, TODAY, addDay, daysBetween, isOff, KEY, ZONE } = ctx;
  const month = TODAY.slice(0, 7);
  const bd = summary.bd && summary.bd.month === month ? summary.bd : { month, used: 0 };
  if (bd.day !== TODAY) { bd.day = TODAY; bd.dayUsed = 0; }
  summary.bd = bd;
  const [y, m] = month.split('-').map(Number);
  const daysLeft = new Date(Date.UTC(y, m, 0)).getUTCDate() - +TODAY.slice(8) + 1;
  const cap = R.bdMonthly || 4500;
  const promo = ctx.promoToday;
  const daily = Math.min(cap - bd.used + bd.dayUsed, Math.floor((cap - bd.used + bd.dayUsed) / daysLeft * (promo ? 2.5 : 1)));
  let bdLeft = Math.max(0, Math.min(+(process.env.BD_MAX || 1e9), KEY ? daily - bd.dayUsed : 0));
  console.log(`Bright Data：本月已用 ${bd.used}/${cap}，今天配額 ${daily}，今天已用 ${bd.dayUsed}，這次可用 ${bdLeft}`);
  // Decodo（每月免費 5 美元）：同樣平均分到月底
  const dc = summary.dc && summary.dc.month === month ? summary.dc : { month, used: 0 };
  if (dc.day !== TODAY) { dc.day = TODAY; dc.dayUsed = 0; }
  summary.dc = dc;
  const dcCap = R.decodoMonthly || 2500;
  const dcDaily = Math.min(dcCap - dc.used + dc.dayUsed, Math.floor((dcCap - dc.used + dc.dayUsed) / daysLeft * (promo ? 2.5 : 1)));
  let dcLeft = ctx.DECODO ? Math.max(0, dcDaily - dc.dayUsed) : 0;
  if (ctx.DECODO) console.log(`Decodo：本月已用 ${dc.used}/${dcCap}，這次可用 ${dcLeft}`);
  let budget = bdLeft + dcLeft;
  if (budget < 2) return;

  // ---- 產生候選行程 ----
  const horizon = addDay(TODAY, Math.round((R.serpMonthsAhead || 6) * 30.5));
  const windows = [];
  for (let a = addDay(TODAY, 2); a <= horizon; a = addDay(a, 1)) {
    if (isOff(addDay(a, -1))) continue;
    for (let len = 3; len <= 12; len++) {
      const b = addDay(a, len - 1);
      if (isOff(addDay(b, 1))) continue;
      let lv = 0; for (let x = a; x <= b; x = addDay(x, 1)) if (!isOff(x)) lv++;
      if (lv && !isOff(a) && !isOff(b)) continue;
      const clash = R.calendar.trips.some(t => a <= t.to && b >= t.from);
      if (!clash && lv <= 4 && (lv === 0 || (len >= 4 && len / lv >= 2.2))) windows.push({ a, b, len, lv });
    }
  }
  const cand = [];
  const push = (s, dep, len, score, tag) => {
    const ret = addDay(dep, len - 1); const k = dep + '|' + ret;
    const v = s.rt.bd[k]; const age = v ? daysBetween(v.at, TODAY) : 99;
    const near = daysBetween(TODAY, dep) < 45;
    if (age < (near ? 3 : tag === 'win' ? 5 : 9)) return;
    cand.push({ s, dep, ret, k, score: score + Math.min(age, 20) / 10 + (near ? 0.5 : 0) + Math.random() * 0.6, tag });
  };
  for (const s of Object.values(store)) {
    const d = s.d; const long = d.from === 'TPE';
    if (!(s.o.code === 'TPE' || (s.o.code === 'KHH' && !long))) continue;
    const base = s.o.code === 'TPE' ? 0 : -1.5;
    for (const w of windows) {
      if (w.len < d.minLen) continue;
      if (long && w.len < 7) continue;
      push(s, w.a, w.len, base + 3, 'win');
      if (!long && w.len > d.defLen + 1) push(s, w.a, d.defLen, base + 2, 'win');
    }
    // 週末出發：週四、週五、週六出發，玩預設天數
    for (let a = addDay(TODAY, 3); a <= horizon; a = addDay(a, 1)) {
      const wd = new Date(a + 'T00:00:00Z').getUTCDay();
      if (![4, 5, 6].includes(wd)) continue;
      push(s, a, d.defLen, base + (wd === 5 ? 1 : 0.5), 'wk');
    }
  }
  cand.sort((a, b) => b.score - a.score);

  // 補滿月曆：桃園出發、每個目的地、未來 FILL_DAYS 天的每一天，玩預設天數（只查來回，不查回程班次）
  const FILL_DAYS = R.fillDays || 92;
  const fill = [];
  for (const s of Object.values(store)) {
    if (s.o.code !== 'TPE') continue;
    for (let i = 2; i <= FILL_DAYS; i++) {
      const dep = addDay(TODAY, i); const ret = addDay(dep, s.d.defLen - 1); const k = dep + '|' + ret;
      const v = s.rt.bd[k]; const age = v ? daysBetween(v.at, TODAY) : 99;
      if (age < (i < 30 ? 7 : 21) / (promo ? 3 : 1)) continue;
      fill.push({ s, dep, ret, k, fillOnly: true, score: (v ? age : 100) + (60 - Math.min(i, 60)) / 30 + (promo && /CI/.test(s.d.air || 'CI') ? 5 : 0) + Math.random() * 0.5 });
    }
  }
  fill.sort((a, b) => b.score - a.score);

  // 額度分配：約 7 成補滿月曆，3 成查特休好時段（含回程班次，每組 2 次）
  const fillQ = Math.floor(budget * 0.7);
  const picked = []; const per = {};
  const rr = {}; for (const c of fill) (rr[c.s.d.code] || (rr[c.s.d.code] = [])).push(c);
  const queues = Object.values(rr); let used = 0;
  for (let r = 0; used < fillQ && queues.some(q => q.length); r++) for (const q of queues) { if (used >= fillQ) break; const c = q.shift(); if (c) { picked.push(c); used++; } }
  const maxPer = 3; let rest = budget - used;
  for (const c of cand) {
    if (rest < 2) break;
    if (picked.some(p => p.k === c.k && p.s === c.s)) continue;
    const key = c.s.o.code + c.s.d.code;
    if ((per[key] || 0) >= maxPer) continue;
    per[key] = (per[key] || 0) + 1; picked.push(c); rest -= 2;
  }

  // ---- 呼叫 ----
  const fetchBD = async (q) => {
    bdLeft--; bd.used++; bd.dayUsed++;
    const r = await fetch('https://api.brightdata.com/request', {
      method: 'POST', headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ zone: ZONE, url: flightsUrl(q), format: 'raw' }), signal: AbortSignal.timeout(90000)
    });
    if (!r.ok) { summary.log.push(`BD ${r.status}`); return ''; }
    return r.text();
  };
  const fetchDC = async (q) => {
    dcLeft--; dc.used++; dc.dayUsed++;
    const r = await fetch('https://data.decodo.com/v1/scrape', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.DECODO },
      body: JSON.stringify({ url: flightsUrl(q), headless: 'html' }), signal: AbortSignal.timeout(120000)
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 402 || r.status === 403) { dcLeft = 0; summary.log.push('Decodo 額度用完或被拒：' + r.status); }
    return j?.results?.[0]?.content || '';
  };
  let flip = 0;
  const call = async (q) => {
    for (let t = 0; t < 3; t++) {
      const useDC = dcLeft > 0 && (bdLeft <= 0 || (flip++ % 2 === 0));
      if (!useDC && bdLeft <= 0) return null;
      budget = bdLeft + dcLeft;
      try {
        const html = useDC ? await fetchDC(q) : await fetchBD(q);
        const list = html ? parseLabels(html) : [];
        if (list.length) return list;
      } catch (e) { summary.log.push((useDC ? 'Decodo ' : 'BD ') + e.message); }
      await sleep(1000);
    }
    return null;
  };
  const year = (dep, mmdd) => { const y0 = +dep.slice(0, 4); return (mmdd < dep.slice(5) ? y0 + 1 : y0) + '-' + mmdd; };
  const norm = (list, dep) => {
    const seen = new Set(); const out = [];
    for (const x of list.sort((a, b) => a.p - b.p)) {
      const k = x.al + x.dt + x.at; if (seen.has(k)) continue; seen.add(k);
      out.push({ ...x, dd: year(dep, x.dd), ad: year(dep, x.ad) });
      if (out.length >= 20) break;
    }
    return out;
  };

  let done = 0, i = 0;
  const worker = async () => {
    while (i < picked.length && bdLeft + dcLeft > 0) {
      const c = picked[i++]; const s = c.s;
      const og = s.o.g, dg = s.d.g;
      const out = await call({ from: og, to: dg, dep: c.dep, ret: c.ret });
      if (out) {
        const list = norm(out, c.dep);
        s.rt.bd[c.k] = { at: TODAY, out: list };
        const h = s.rt.bh[c.k] || (s.rt.bh[c.k] = []);
        if (!h.length || h[h.length - 1][0] !== TODAY) h.push([TODAY, list[0].p]);
        if (h.length > 30) h.splice(0, h.length - 30);
        done++;
      }
      const ib = s.rt.inb[c.ret];
      if (!c.fillOnly && bdLeft + dcLeft > 0 && (!ib || daysBetween(ib.at, TODAY) >= 3)) {
        const back = await call({ from: dg, to: og, dep: c.ret });
        if (back) s.rt.inb[c.ret] = { at: TODAY, list: norm(back, c.ret) };
      }
      console.log(s.o.code + '-' + s.d.code, c.k, out ? out[0].p : '失敗');
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  console.log(`完成 ${done} 組；Bright Data 本月 ${bd.used}，Decodo 本月 ${dc.used}`);
}
