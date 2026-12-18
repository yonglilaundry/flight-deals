/* 機票雷達：前端 */
{
const $ = id => document.getElementById(id);
const WD = '日一二三四五六';
const p2 = n => String(n).padStart(2, '0');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => n == null ? '' : Math.round(n).toLocaleString('en-US');
const addDay = (s, n) => { const [y, m, d] = s.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return x.toISOString().slice(0, 10); };
const dow = s => new Date(s + 'T00:00:00Z').getUTCDay();
const md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
const mdw = s => `${md(s)}（${WD[dow(s)]}）`;
const span = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const local = new Date(); const TODAY = `${local.getFullYear()}-${p2(local.getMonth() + 1)}-${p2(local.getDate())}`;
const AL = { CI: '中華航空', BR: '長榮航空', JX: '星宇航空', IT: '台灣虎航', AE: '華信航空', CX: '國泰航空', TK: '土耳其航空', EK: '阿聯酋航空', KE: '大韓航空', OZ: '韓亞航空', SQ: '新加坡航空', TG: '泰國航空', JL: '日本航空', NH: '全日空', MM: '樂桃航空', GK: '捷星日本', TW: '德威航空', LJ: '真航空', '7C': '濟州航空', VJ: '越捷航空', HX: '香港航空', UO: '香港快運', KL: '荷蘭航空', LH: '漢莎航空', BA: '英國航空', QF: '澳洲航空', NZ: '紐西蘭航空', AC: '加拿大航空', AS: '阿拉斯加航空', DL: '達美航空', UA: '聯合航空', QR: '卡達航空', EY: '阿提哈德航空', VN: '越南航空', MH: '馬來西亞航空', TR: '酷航', D7: '亞洲航空X', FD: '泰亞洲航空' };
const alName = c => AL[c] || c;

let R, GEO, SUM, REFS = {};
const st = { orig: 'TPE', month: null, region: 'jp', dest: null, ci: false, dir: false, len: 4, pick: null };
try { Object.assign(st, JSON.parse(localStorage.getItem('radar') || '{}'), { pick: null }); } catch (e) {}
const save = () => { try { localStorage.setItem('radar', JSON.stringify({ orig: st.orig, month: st.month, region: st.region, dest: st.dest, ci: st.ci, dir: st.dir, len: st.len })); } catch (e) {} };
const cache = {};

/* ---------- 特休：休假日 ---------- */
let HOL;
const off = s => { const w = dow(s); return w === 0 || w === 6 || HOL.has(s); };
const leaveOf = (a, b) => { let n = 0; for (let d = a; d <= b; d = addDay(d, 1)) if (!off(d)) n++; return n; };
const tripOf = () => null;
let WINS = [];
function buildWins() {
  const S = '2027-01-01', E = '2028-01-02';
  const out = [];
  for (let a = S; a <= E; a = addDay(a, 1)) {
    if (off(addDay(a, -1)) && a > S) continue;
    for (let len = 3; len <= 12; len++) {
      const b = addDay(a, len - 1); if (b > E) break;
      if (off(addDay(b, 1)) && b < E) continue;
      const lv = []; for (let d = a; d <= b; d = addDay(d, 1)) if (!off(d)) lv.push(d);
      if (lv.length && !off(a) && !off(b)) continue;
      out.push({ a, b, len, lv });
    }
  }
  return out;
}


/* ---------- 價格 ---------- */
const fit = t => (!st.ci || t.al === 'CI') && (!st.dir || t.tr === 0);
const best = list => (list || []).filter(fit).sort((a, b) => a.p - b.p)[0] || null;
const liveBest = v => {
  if (!v) return null;
  const c = [v.best, v.direct, v.ci].filter(Boolean).filter(x => (!st.ci || (x.fl || []).some(f => (f.fn || '').startsWith('CI'))) && (!st.dir || x.tr === 0));
  const best0 = c.sort((a, b) => a.p - b.p)[0];
  if (best0) return best0;
  const ap = rd.ap?.[dep];
  if (ap && !st.ci && !st.dir) { const L = apLens(ap); if (L[n]) return { p: L[n], src: 'ap', at: ap.at, dep, ret }; }
  return null;
}
const apLens = ap => ap.lens || (ap.len ? { [ap.len]: ap.p } : {});
const inPromo = d => (R.promo || []).find(p => p.day16 ? d.slice(8) === '16' : d >= p.from && d <= p.to);
// 這天沒實查：拿前後 3 天內最近一天的價格當參考
function refQuote(rd, dep) {
  for (let k = 1; k <= 3; k++) for (const sgn of [-1, 1]) {
    const d2 = addDay(dep, sgn * k); if (d2 < TODAY) continue;
    const q = quote(rd, d2, st.len) || anyLive(rd, d2);
    if (q) return { ...q, ref: d2, refFor: dep };
  }
  return null;
};
const fitB = t => (!st.ci || /中華航空/.test(t.al)) && (!st.dir || t.st === 0);
function quote(rd, dep, n) {
  const ret = addDay(dep, n - 1); const k = dep + '|' + ret;
  const b = rd.bd?.[k];
  if (b) { const o = (b.out || []).filter(fitB).sort((x, y) => x.p - y.p)[0]; if (o) return { p: o.p, src: 'bd', at: b.at, bd: b, dep, ret }; }
  const lv = liveBest(rd.live[k]);
  if (lv) return { p: lv.p, src: 'live', at: rd.live[k].at, live: lv, typical: rd.live[k].typical, dep, ret };
  const c = [];
  const r = best(rd.rt[k]); if (r) c.push({ p: r.p, src: 'rt', at: r.at, rt: r, dep, ret });
  const o = best(rd.out[dep]), i = best(rd.in[ret]);
  if (o && i) c.push({ p: o.p + i.p, src: 'est', at: o.at < i.at ? o.at : i.at, o, i, dep, ret });
  return c.sort((a, b) => a.p - b.p)[0] || null;
}
function anyLive(rd, dep) {
  let b = null;
  for (const k of [...Object.keys(rd.bd || {}), ...Object.keys(rd.live || {})]) {
    if (!k.startsWith(dep + '|')) continue;
    const n = span(dep, k.slice(11)) + 1; const q = quote(rd, dep, n);
    if (q && (!b || q.p < b.p)) b = { ...q, alt: n };
  }
  const ap = rd.ap?.[dep];
  if (!b && ap && !st.ci && !st.dir) {
    const L = apLens(ap); const ns = Object.keys(L).map(Number).sort((x, y) => Math.abs(x - st.len) - Math.abs(y - st.len));
    if (ns.length) b = { p: L[ns[0]], src: 'ap', at: ap.at, dep, ret: addDay(dep, ns[0] - 1), alt: ns[0] };
  }
  return b;
}
const SRC = { ap: ['月', 'Google 航班月曆最低價'], bd: ['即', 'Google 航班即時價'], live: ['即', 'Google 即時價'], rt: ['快', '快取參考價（來回票）'], est: ['估', '去程＋回程單程相加'] };

/* ---------- 載入 ---------- */
async function getJSON(u) { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }
async function route(key) {
  if (!cache[key]) cache[key] = getJSON(`data/r/${key}.json`).catch(() => ({ out: {}, in: {}, rt: {}, live: {}, hist: {}, bd: {}, bh: {}, inb: {}, ap: {} }));
  return cache[key];
}
const months = () => { const out = []; for (let i = 0; i < 12; i++) { const x = new Date(local.getFullYear(), local.getMonth() + i, 1); out.push(`${x.getFullYear()}-${p2(x.getMonth() + 1)}`); } return out; };
const avail = d => d.from === 'all' || d.from === st.orig;
const destOf = c => R.dests.find(d => d.code === c);
const origOf = c => R.origins.find(o => o.code === c);

/* ---------- 篩選列 ---------- */
function renderFilters() {
  $('orig').innerHTML = R.origins.map(o => `<option value="${o.code}"${st.orig === o.code ? ' selected' : ''}>${o.name}出發</option>`).join('');
  const ms = months(); if (!ms.includes(st.month)) st.month = ms[0];
  $('month').innerHTML = ms.map(m => `<option value="${m}"${st.month === m ? ' selected' : ''}>${m.slice(0, 4)} 年 ${+m.slice(5)} 月</option>`).join('');
  $('fCI').setAttribute('aria-pressed', st.ci); $('fDir').setAttribute('aria-pressed', st.dir);
  const u = SUM && SUM.updated ? new Date(SUM.updated) : null;
  $('status').innerHTML = SUM?.sample
    ? '<b>示意資料</b>：第一次自動查價完成前，價格和航班都是假的。'
    : u ? `最後更新 ${u.getMonth() + 1}/${u.getDate()} ${p2(u.getHours())}:${p2(u.getMinutes())}・Google 航班即時價` : '尚無資料';
}

/* ---------- 地圖 ---------- */
function pinPrice(code, month = st.month) {
  const v = SUM?.routes?.[`${st.orig}-${code}`]?.[month];
  if (!v) return null;
  return st.ci && st.dir ? (v.ci && v.direct ? Math.max(v.ci, v.direct) : null) : st.ci ? v.ci : st.dir ? v.direct : v.all;
}
// 這個月沒資料時，找其他月份有查到的價格（先找之後最近的月份）
function otherMonth(code) {
  const ms = months(); const i = ms.indexOf(st.month);
  for (const m of [...ms.slice(i + 1), ...ms.slice(0, i).reverse()]) { const p = pinPrice(code, m); if (p) return { m, p }; }
  return null;
}
function renderMap() {
  $('regions').innerHTML = R.regions.map(r => `<button role="tab" data-r="${r.id}" aria-selected="${st.region === r.id}">${r.name}</button>`).join('');
  const g = GEO[st.region]; if (!g) return;
  const ds = R.dests.filter(d => d.region === st.region);
  const prices = ds.map(d => avail(d) ? pinPrice(d.code) : null);
  const ok = prices.filter(Boolean); const low = ok.length ? Math.min(...ok) : -1;
  const pct = ([x, y]) => `left:${(x / g.w * 100).toFixed(2)}%;top:${(y / g.h * 100).toFixed(2)}%`;
  const orgs = ['jp', 'sea'].includes(st.region) ? R.origins.map(o => g.pins[o.code] ? `<div class="org${o.code === st.orig ? ' on' : ''}" style="${pct(g.pins[o.code])}"><i></i></div>` : '').join('') : '';
  $('map').innerHTML = `<svg viewBox="0 0 ${g.w} ${g.h}" aria-hidden="true"><path d="${g.d}"/></svg>${orgs}` +
    ds.map((d, i) => { const pr = prices[i]; return `<div class="pin${pr && pr === low ? ' low' : ''}" data-l="${d.lab}" style="${pct(g.pins[d.code])}"><button class="dot" data-d="${d.code}" aria-label="${d.name}"></button><span class="lb">${esc(d.name)} ${pr ? money(pr) : ''}</span></div>`; }).join('');
  const order = ds.map((d, i) => ({ d, p: prices[i] })).sort((a, b) => (a.p ?? 1e9) - (b.p ?? 1e9));
  const rows = order.map(({ d, p }) => ({ d, p, alt: !p && avail(d) ? otherMonth(d.code) : null }));
  rows.sort((a, b) => (a.p ?? (a.alt ? 1e8 + a.alt.p : 1e9)) - (b.p ?? (b.alt ? 1e8 + b.alt.p : 1e9)));
  $('plist').innerHTML = `<p class="hd">${+st.month.slice(5)} 月最低來回價（點了看每天價格）</p>` + rows.map(({ d, p, alt }) => `<button data-d="${d.code}"${alt ? ` data-jm="${alt.m}"` : ''} class="${p && p === low ? 'low' : ''}${p ? '' : alt ? ' alt' : ' none'}"><span>${esc(d.name)}</span><b>${!avail(d) ? '僅桃園出發' : p ? 'NT$' + money(p) : alt ? `<small>${+alt.m.slice(5)} 月</small> NT$${money(alt.p)}` : '還沒查到'}</b></button>`).join('');
}

/* ---------- 月曆 ---------- */
// 五段顏色：最便宜深綠 → 綠 → 黃 → 橘 → 紅
const HEAT = [['#1f7a4d', '#fff'], ['#7cc79a', '#10331f'], ['#f6d36b', '#3d2c00'], ['#f2a057', '#3d1d00'], ['#d9534f', '#fff']];
const heatIdx = (p, lo, hi) => hi <= lo ? 0 : Math.min(4, Math.floor((p - lo) / (hi - lo + 1) * 5));
async function renderStage() {
  const cal = !!st.dest;
  $('stageMap').hidden = cal; $('stageCal').hidden = !cal;
  if (!cal) { renderMap(); return; }
  const d = destOf(st.dest);
  if (!avail(d)) { st.orig = 'TPE'; renderFilters(); }
  const o = origOf(st.orig);
  $('calTitle').textContent = `${o.name} → ${d.name}・${+st.month.slice(5)} 月`;
  const mn = d.minLen || 3; if (st.len < mn && !st.pick) st.len = d.defLen || mn;
  const LS = [...new Set([mn, mn + 1, mn + 2, mn + 3, mn + 4, mn + 6, st.len].filter(n => n <= 14))].sort((a, b) => a - b);
  $('lens').innerHTML = LS.map(n => `<button data-n="${n}" aria-pressed="${st.len === n}">${n} 天</button>`).join('');
  const rd = await route(`${st.orig}-${st.dest}`);
  const [y, m] = st.month.split('-').map(Number);
  const first = `${st.month}-01`; const days = new Date(y, m, 0).getDate();
  const qs = [];
  for (let i = 0; i < days; i++) { const dep = addDay(first, i); qs.push(dep < TODAY ? null : quote(rd, dep, st.len) || anyLive(rd, dep)); }
  const ps = qs.filter(Boolean).map(q => q.p); const lo = Math.min(...ps), hi = Math.max(...ps);
  const minI = qs.findIndex(q => q && q.p === lo);
  const refs = qs.map((q, i) => { const dep = addDay(first, i); return !q && dep >= TODAY ? refQuote(rd, dep) : null; });
  REFS = {}; refs.forEach(r => { if (r) REFS[r.refFor] = r; });
  const winSet = new Set(); const left = budget ?? 3;
  WINS.filter(w => w.lv.length <= Math.max(left, 0) && !tripOf(w.a, w.b) && (w.lv.length === 0 || (w.len >= 4 && w.len / w.lv.length >= 2.2))).forEach(w => { for (let x = w.a; x <= w.b; x = addDay(x, 1)) winSet.add(x); });
  let html = [...WD].map(c => `<div class="wd">${c}</div>`).join('') + '<div></div>'.repeat(dow(first));
  qs.forEach((q, i) => {
    const dep = addDay(first, i); const past = dep < TODAY;
    const cls = ['day', winSet.has(dep) ? 'win' : '', q && i === minI ? 'min' : '', st.pick === dep ? 'pick' : ''].join(' ');
    const rf = refs[i];
    if (!q && rf) {
      const hc = HEAT[heatIdx(Math.min(Math.max(rf.p, lo), hi), lo, hi)] || HEAT[2];
      html += `<button class="day ref${winSet.has(dep) ? ' win' : ''}" data-ref="${dep}" style="--hc:${hc[0]}" aria-label="${mdw(dep)} 參考價 NT$${money(rf.p)}"><span class="dn${off(dep) ? ' off' : ''}">${+dep.slice(8)}</span><span class="pr">≈${money(rf.p)}</span><span class="src">${inPromo(dep) ? '促銷期' : '參考'}</span></button>`;
      return;
    }
    const hc = q ? HEAT[heatIdx(q.p, lo, hi)] : null;
    html += `<button class="${cls}${!q && !past ? ' wait' : ''}" data-day="${dep}" ${q && q.alt ? `data-alt="${q.alt}"` : ''} ${past || !q ? 'disabled' : ''} style="${hc ? `background:${hc[0]};color:${hc[1]}` : ''}" aria-label="${mdw(dep)} ${q ? 'NT$' + money(q.p) : '待查'}"><span class="dn${off(dep) ? ' off' : ''}">${+dep.slice(8)}</span><span class="pr">${q ? money(q.p) : past ? '' : '待查'}</span><span class="src">${q && q.alt ? q.alt + '天' : q && q.src === 'ap' ? '月曆' : ''}</span></button>`;
  });
  $('grid').innerHTML = html;
  const alt = qs.some(q => q && q.alt);
  const bins = ps.length && hi - lo >= 500 ? HEAT.map((c, i) => { const a = lo + (hi - lo + 1) * i / 5, b = lo + (hi - lo + 1) * (i + 1) / 5 - 1; return `<span><i class="sw" style="background:${c[0]}"></i>${money(Math.round(a / 100) * 100)}～${money(Math.round(b / 100) * 100)}</span>`; }).join('') : '';
  $('heatLegend').innerHTML = bins;
  $('calSub').textContent = ps.length ? `每格是「這天出發、玩 ${st.len} 天」的來回最低價。${alt ? '寫「N天」的格子是查到其他天數的價格。' : ''}點一天看航班。` : '這個月還沒查到價格。系統每天清晨會自動查特休好時段，過幾天再看，或換個月份。';
}

/* ---------- 彈出卡片 ---------- */
function openSheet(html) { $('sheetBody').innerHTML = html; $('sheet').hidden = false; document.body.style.overflow = 'hidden'; $('closeSheet').focus(); }
function closeSheet() { $('sheet').hidden = true; document.body.style.overflow = ''; if (st.pick) { st.pick = null; renderStage(); } }
/* ---------- 某一天的詳細 ---------- */
const hm = s => (s || '').match(/(\d{2}):(\d{2})/)?.slice(1).join(':') || '';
const plusMin = (iso, min, tz) => { if (!iso || !min) return ''; const t = Date.parse(iso) + min * 6e4; if (isNaN(t)) return ''; try { return new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(t)); } catch (e) { return ''; } };
const durTxt = m => m ? `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}` : '';
function fltCard(title, x) {
  if (!x) return `<div class="flt"><h3>${title}</h3><p class="note" style="margin-top:10px">這段沒有航班細節，請在訂票頁選擇。</p></div>`;
  if (x.fl) {
    return `<div class="flt"><h3>${title}・${x.tr ? `轉機 ${x.tr} 次` : '直飛'}・${durTxt(x.du)}</h3>${x.fl.map(f => `
      <div class="seg2"><div><div class="t">${hm(f.dt)}</div><div class="ap">${esc(f.from)}</div></div><div class="mid">${durTxt(f.du)}</div><div class="r"><div class="t">${hm(f.at)}</div><div class="ap">${esc(f.to)}</div></div></div>
      <p class="al">${esc(f.al)} ${esc(f.fn)} <span>${esc(f.pl || '')}</span></p>`).join('')}</div>`;
  }
  const dep = x.dt, arr = plusMin(x.dt, x.du, x.tz);
  return `<div class="flt"><h3>${title}・${x.tr ? `轉機 ${x.tr} 次` : '直飛'}・${durTxt(x.du)}</h3>
    <div class="seg2"><div><div class="t">${hm(dep)}</div><div class="ap">${esc(x.from || '')}</div></div><div class="mid">${durTxt(x.du)}</div><div class="r"><div class="t">${arr}</div><div class="ap">${esc(x.to || '')}</div></div></div>
    <p class="al">${esc(alName(x.al))} ${esc(x.al)}${esc(x.fn)}</p><p class="note">NT$${money(x.p)}（單程）</p></div>`;
}
function retFromRt(t) { return t && t.rdt ? { al: t.al, fn: '', dt: t.rdt, du: t.rdu, tr: t.rtr ?? 0, p: null } : null; }
async function showDay() {
  const rd = await route(`${st.orig}-${st.dest}`);
  const d = destOf(st.dest), o = origOf(st.orig);
  const q = quote(rd, st.pick, st.len); if (!q) return;
  if (q.src === 'bd') return showOptions(rd, q, d, o);
  if (q.src === 'ap') {
    const gf = `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${o.g.split(',')[0]} to ${d.g.split(',')[0]} on ${q.dep} through ${q.ret}`)}&curr=TWD&hl=zh-TW`;
    const lv = leaveOf(q.dep, q.ret), age = span(q.at, TODAY);
    return openSheet(`<div class="dtop"><p class="note">${o.name} → ${d.name}</p><h2><span class="nw">${mdw(q.dep)}出發</span><span class="nw">${mdw(q.ret)}回來</span></h2>
      <div class="big">NT$${money(q.p)}<small>來回・${span(q.dep, q.ret) + 1} 天</small></div></div>
      <div class="chips"><span class="tag">Google 航班月曆最低價</span><span class="tag">${age <= 0 ? '今天查到' : `${age} 天前查到`}</span><span class="tag">${lv ? `請特休 ${lv} 天` : '不用請假'}</span></div>
      <p style="margin-top:16px">這是遠月份的月曆價，只有最低價、沒有各班次時間。出發日進入 3 個月內後，會自動補上每一班的起降時間和推薦組合。</p>
      <div class="links"><a class="pill main" href="${gf}" target="_blank" rel="noopener">到 Google 航班看這天的班次</a></div>`);
  }
  const lv = leaveOf(q.dep, q.ret); const trip = tripOf(q.dep, q.ret); const age = span(q.at, TODAY);
  let outF, inF;
  if (q.src === 'live') { outF = q.live; inF = null; }
  else if (q.src === 'rt') { outF = q.rt; inF = retFromRt(q.rt); }
  else { outF = q.o; inF = q.i; }
  if (outF && !outF.fl) outF = { ...outF, from: o.code, to: d.code, tz: d.tz };
  if (inF && !inF.fl) inF = { ...inF, from: d.code, to: o.code, tz: o.tz };
  const sugs = [];
  for (let n = 2; n <= 10; n++) if (n !== st.len) { const x = quote(rd, q.dep, n); if (x && x.p < q.p) sugs.push({ x, n, dep: q.dep, why: `玩 ${n} 天（${n > st.len ? '多' : '少'} ${Math.abs(n - st.len)} 天）` }); }
  for (const s of [-2, -1, 1, 2]) { const dep = addDay(q.dep, s); if (dep < TODAY) continue; const x = quote(rd, dep, st.len); if (x && x.p < q.p) sugs.push({ x, n: st.len, dep, why: `${s < 0 ? '提前' : '延後'} ${Math.abs(s)} 天出發` }); }
  sugs.forEach(s => { s.lv = leaveOf(s.x.dep, s.x.ret); s.clash = tripOf(s.x.dep, s.x.ret); s.save = q.p - s.x.p; });
  const top = sugs.filter(s => !s.clash && s.save >= 300).sort((a, b) => (a.lv - lv) - (b.lv - lv) || b.save - a.save);
  const sugBtn = s => `<button class="sug" data-sdep="${s.dep}" data-sn="${s.n}"><span><b>${s.why}</b><br><span class="note">${mdw(s.x.dep)}～${mdw(s.x.ret)}・${s.lv === lv ? '請假天數一樣' : s.lv < lv ? `少請 ${lv - s.lv} 天` : `多請 ${s.lv - lv} 天`}</span></span><span class="save">省 ${money(s.save)}</span></button>`;
  const h = rd.hist?.[q.dep] || [];
  let trend = '';
  if (h.length > 2) {
    const W = 600, H = 70, ps = h.map(x => x[1]), mn = Math.min(...ps), mx = Math.max(...ps);
    const pt = (v, i) => `${(i / (h.length - 1) * (W - 20) + 10).toFixed(1)},${(H - 10 - (mx === mn ? .5 : (v - mn) / (mx - mn)) * (H - 20)).toFixed(1)}`;
    const ch = ps[ps.length - 1] - ps[0];
    trend = `<div class="trend"><p class="note">去程價格走勢：${ch < 0 ? `<b style="color:var(--good)">比 ${md(h[0][0])} 便宜 ${money(-ch)}</b>` : ch > 0 ? `<b style="color:var(--bad)">比 ${md(h[0][0])} 貴 ${money(ch)}</b>` : '持平'}</p><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><polyline fill="none" stroke="currentColor" style="color:var(--brown)" stroke-width="3" vector-effect="non-scaling-stroke" points="${ps.map(pt).join(' ')}"/></svg></div>`;
  }
  const gf = `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${o.g.split(',')[0]} to ${d.g.split(',')[0]} on ${q.dep} through ${q.ret}`)}&curr=TWD&hl=zh-TW`;
  openSheet(`
    <div class="dtop"><p class="note">${o.name} → ${d.name}</p><h2><span class="nw">${mdw(q.dep)}出發</span><span class="nw">${mdw(q.ret)}回來</span></h2>
    <div class="big">NT$${money(q.p)}<small>來回・${st.len} 天</small></div></div>
    <div class="chips"><span class="tag">${SRC[q.src][1]}</span><span class="tag">${age <= 0 ? '今天查到' : `${age} 天前查到`}</span><span class="tag">${lv ? `請特休 ${lv} 天` : '不用請假'}</span>${trip ? `<span class="tag" style="background:var(--bad);color:#fff">和${esc(trip.name)}重疊</span>` : ''}${q.typical ? `<span class="tag">一般價 ${money(q.typical[0])}～${money(q.typical[1])}</span>` : ''}</div>
    <div class="flts">${fltCard('去程', outF)}${fltCard('回程', inF)}</div>
    ${top.length ? `<div style="margin-top:16px"><p class="note">更划算的選擇</p>${sugBtn(top[0])}${top.length > 1 ? `<details class="more"><summary>看另外 ${top.length - 1} 個</summary>${top.slice(1, 6).map(sugBtn).join('')}</details>` : ''}</div>` : ''}
    ${trend}
    <div class="links"><a class="pill main" href="${gf}" target="_blank" rel="noopener">到 Google 航班訂</a><a class="pill soft" href="https://www.china-airlines.com/tw/zh" target="_blank" rel="noopener">華航官網</a></div>`);
}
function showInfo() {
  const srcs = [...new Set([...OBS.map(o => o.s), 'https://roundtripjp.com/news/fsa-sale-9/', 'https://www.nownews.com/news/6704868', 'https://n.yam.com/Article/20241029723336', 'https://news.tvbs.com.tw/life/4040292'])];
  openSheet(`<div class="info-box"><h2 style="font-size:22px;font-weight:900">資料說明</h2><ul>
    <li>每天清晨 5:23 自動用 Google 航班（SerpApi 免費方案）查 7 筆即時價，優先查特休好時段，查過的價格保留 3 週。</li>
    <li>促銷預測整理 2023～2026 年華航會員日與季節大促的新聞報導，價格為來回未稅，不是華航公告。</li>
    <li>票價僅供參考，訂票前請以訂票頁為準。</li></ul>
    <details class="more"><summary>促銷資料來源</summary><ul>${srcs.map(u => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(new URL(u).hostname.replace('www.', ''))}</a></li>`).join('')}</ul></details></div>`);
}

/* ---------- 航班選項（Bright Data） ---------- */
const hmin = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
function outTag(x) {
  if (x.ad > x.dd) return { t: '隔天才到', c: 'bad' };
  if (hmin(x.dt) < 300) return { t: '紅眼班機', c: 'mid' };
  if (hmin(x.at) <= 14 * 60) return { t: '早上／中午到', c: 'good' };
  if (hmin(x.at) <= 17 * 60) return { t: '下午到', c: 'mid' };
  return { t: '晚上才到', c: 'bad' };
}
function retTag(x) {
  if (hmin(x.dt) >= 15 * 60 && x.ad === x.dd) return { t: '玩到下午', c: 'good' };
  if (hmin(x.dt) >= 15 * 60) return { t: '半夜回到台灣', c: 'mid' };
  if (hmin(x.dt) >= 11 * 60) return { t: '中午走', c: 'mid' };
  return { t: '一早就走', c: 'bad' };
}
const optRow = (x, tag, price, extra = '') => `<div class="opt ${tag.c}"><div class="ot"><b class="mono">${x.dt}</b> → <b class="mono">${x.at}</b>${x.ad > x.dd ? '<sup>+1</sup>' : ''}<span class="note"> ${durTxt(x.du)}${x.st ? `・轉 ${x.st} 次` : '・直飛'}</span></div><div class="oa">${esc(x.al)}${x.via && x.via.length ? `<span class="note">（經${esc(x.via.join('、'))}）</span>` : ''}</div><div class="op"><span class="tagc ${tag.c}">${tag.t}</span><b class="mono">${price}</b>${extra}</div></div>`;
function playTime(out, back) {
  if (!out || !back) return '';
  const a = Date.parse(out.ad + 'T' + out.at), b = Date.parse(back.dd + 'T' + back.dt);
  const h = Math.max(0, Math.round((b - a) / 36e5)); return `${Math.floor(h / 24)} 天 ${h % 24} 小時`;
}
function showOptions(rd, q, d, o) {
  const outs = (q.bd.out || []).filter(fitB).sort((a, b) => a.p - b.p);
  const backs = ((rd.inb?.[q.ret] || {}).list || []).filter(fitB).sort((a, b) => a.p - b.p);
  const lv = leaveOf(q.dep, q.ret); const trip = tripOf(q.dep, q.ret); const age = span(q.at, TODAY);
  const cheapOut = outs[0], cheapBack = backs[0];
  const goodOut = outs.find(x => outTag(x).c === 'good'), goodBack = backs.find(x => retTag(x).c === 'good');
  const rec = goodOut || cheapOut, recB = goodBack || cheapBack;
  const extraB = recB && cheapBack ? recB.p - cheapBack.p : 0;
  const recP = rec.p + extraB;
  const backList = backs.slice(0, 8), outList = outs.slice(0, 8);
  const gf = `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${o.g.split(',')[0]} to ${d.g.split(',')[0]} on ${q.dep} through ${q.ret}`)}&curr=TWD&hl=zh-TW`;
  openSheet(`
    <div class="dtop"><p class="note">${o.name} → ${d.name}</p><h2><span class="nw">${mdw(q.dep)}出發</span><span class="nw">${mdw(q.ret)}回來</span></h2>
    <div class="big">NT$${money(q.p)}<small>最低來回・${st.len} 天</small></div></div>
    <div class="chips"><span class="tag">Google 航班即時價</span><span class="tag">${age <= 0 ? '今天查到' : `${age} 天前查到`}</span><span class="tag">${lv ? `請特休 ${lv} 天` : '不用請假'}</span>${trip ? `<span class="tag" style="background:var(--bad);color:#fff">和${esc(trip.name)}重疊</span>` : ''}</div>
    ${rec ? `<div class="recbox"><p class="note">推薦組合（時間好、價格合理）</p>
      <div class="rec"><div><b>去</b> ${esc(rec.al)} <span class="mono">${rec.dt}→${rec.at}</span></div>${recB ? `<div><b>回</b> ${esc(recB.al)} <span class="mono">${recB.dt}→${recB.at}${recB.ad > recB.dd ? '+1' : ''}</span></div>` : ''}</div>
      <p class="rp"><b class="mono">約 NT$${money(recP)}</b><span class="note">　<span class="nw">${recP > q.p ? `比最低貴 ${money(recP - q.p)}` : '就是最低價'}</span>${recB ? `<span class="nw">實際能玩 ${playTime(rec, recB)}</span>` : ''}</span></p></div>` : ''}
    <h3 class="oh">去程班次<span class="note">　價格是來回總價（搭配最便宜的回程）</span></h3>
    <div class="opts">${outList.map(x => optRow(x, outTag(x), money(x.p))).join('')}</div>
    ${outs.length > 8 ? `<details class="more"><summary>另外 ${outs.length - 8} 班</summary><div class="opts">${outs.slice(8).map(x => optRow(x, outTag(x), money(x.p))).join('')}</div></details>` : ''}
    ${backs.length ? `<h3 class="oh">回程班次<span class="note">　換成這班，來回大約多付右邊的金額</span></h3>
    <div class="opts">${backList.map(x => optRow(x, retTag(x), x.p === cheapBack.p ? '最低' : '+' + money(x.p - cheapBack.p))).join('')}</div>
    ${backs.length > 8 ? `<details class="more"><summary>另外 ${backs.length - 8} 班</summary><div class="opts">${backs.slice(8).map(x => optRow(x, retTag(x), '+' + money(x.p - cheapBack.p))).join('')}</div></details>` : ''}` : '<p class="note" style="margin-top:14px">回程班次還沒查到。</p>'}
    <div class="links"><a class="pill main" href="${gf}" target="_blank" rel="noopener">到 Google 航班訂</a><a class="pill soft" href="https://www.china-airlines.com/tw/zh" target="_blank" rel="noopener">華航官網</a></div>
    <p class="note" style="margin-top:10px">時間都是當地時間。價格僅供參考，以訂票頁為準。</p>`);
}

/* ---------- 其他分頁 ---------- */
const row = (when, title, sub, tags, bestRow, extra = '') => `<div class="row${bestRow ? ' best' : ''}"><div class="when">${when}</div><div class="what"><h3>${title}</h3>${sub ? `<p>${sub}</p>` : ''}${tags.length ? `<div class="tags">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}</div>${extra}</div>`;
const where = n => n >= 9 ? ['歐洲', '北美', '澳紐'] : n >= 6 ? ['東南亞', '日本'] : ['日韓', '港澳'];
let budget = null;
const V = {
  leave() {
    if (budget == null) budget = 3;
    const c = WINS.filter(w => w.lv.length <= budget && (w.lv.length === 0 ? w.len >= 3 : (w.len >= 4 && w.len / w.lv.length >= 2.2)))
      .sort((x, y) => (y.len / Math.max(y.lv.length, .5)) - (x.len / Math.max(x.lv.length, .5)) || y.len - x.len);
    const list = []; for (const w of c) { if (list.some(o => w.a <= o.b && w.b >= o.a && (o.lv.length === w.lv.length || (o.lv.length <= w.lv.length && o.len >= w.len - 1)))) continue; list.push(w); }
    const paid = list.filter(w => w.lv.length).slice(0, 10).sort((a, b) => a.a < b.a ? -1 : 1);
    const free = list.filter(w => !w.lv.length).sort((a, b) => a.a < b.a ? -1 : 1);
    const bestW = paid.reduce((m, w) => !m || w.len / w.lv.length > m.len / m.lv.length ? w : m, null);
    const r = w => row(`${mdw(w.a)}～${mdw(w.b)}`, `連休 ${w.len} 天・${w.lv.length ? `請 ${w.lv.length} 天` : '免請假'}`, `${w.lv.length ? `<span class="nw">請 ${w.lv.map(md).join('、')}</span>` : ''}<span class="nw">適合${where(w.len).join('、')}</span>`, [], w === bestW, `<button class="go" data-wa="${w.a}" data-wl="${w.len}">查價</button>`);
    return `<div class="vhead"><h2>2027 特休攻略</h2><p>請幾天假能連休最久。按「查價」直接看那段時間的票價。</p></div>
      <div class="seg" style="margin:0 0 10px" role="group" aria-label="最多請幾天">${[1, 2, 3, 4, 5].map(b => `<button data-b="${b}" aria-pressed="${budget === b}">最多請 ${b} 天</button>`).join('')}</div>
      <div class="card"><div class="list">${paid.map(r).join('')}</div>
      <details class="more"><summary>免請假的連假（${free.length} 個）</summary><div class="list">${free.map(r).join('')}</div></details></div>`;
  },
  promo() {
    const conf = n => n >= 3 ? '信心高' : n === 2 ? '信心中' : '信心低';
    return `<div class="vhead"><h2>2027 華航促銷預測</h2><p>依 2023～2026 年會員日與季節大促整理，價格為來回未稅。每月 16 日都有會員日。</p></div>
      <div class="card"><div class="list">${FORE.map(f => row(f.when.join('～'), `${f.name}・${f.off}`, `${f.past}<br>預測：${f.guess}`, [conf(f.n), ...f.lines], f.n >= 3)).join('')}</div></div>`;
  },
  price() {
    const by = {}; OBS.forEach(o => { (by[o.r] || (by[o.r] = { r: o.r, g: o.g, list: [] })).list.push(o); });
    const rs = Object.values(by).map(x => { const ps = x.list.map(o => o.p); const lo = x.list.reduce((m, o) => o.p < m.p ? o : m); return { ...x, min: Math.min(...ps), max: Math.max(...ps), lo, months: [...new Set(x.list.map(o => +o.d.slice(5, 7)))].sort((a, b) => a - b) }; });
    const max = 26000;
    return `<div class="vhead"><h2>各航線促銷價區間</h2><p>深色段是過去華航促銷的最低價範圍（來回未稅），右邊是歷史最低價。</p></div>
      <div class="card">${['港澳東南亞', '日韓', '歐洲', '美國'].map(g => `<h3 class="grp">${g}</h3>${rs.filter(x => x.g === g).sort((a, b) => a.min - b.min).map(x => `<div class="hbar"><span class="n">${esc(x.r)}</span><div class="track"><div class="fill" style="left:${x.min / max * 100}%;width:${Math.max((x.max - x.min) / max * 100, 1.5)}%"></div>${g === '歐洲' ? `<div class="target" style="left:${20000 / max * 100}%"></div>` : ''}</div><span class="v">${money(x.min)}</span><span class="note">${x.lo.d.replace('-', '/')} ${esc(x.lo.e)}・常見 ${x.months.join('、')} 月</span></div>`).join('')}`).join('')}
      <p class="note" style="margin-top:16px">紅線是歐洲目標 20,000 元（含稅）。華航直飛歐洲歷年促銷最低是倫敦 21,672 元未稅，要達標大概得靠轉機或快閃價。</p></div>`;
  }
};

/* ---------- 分頁切換 ---------- */
const VIEWS = ['radar', 'leave', 'promo', 'price'];
function showView() {
  let v = location.hash.slice(1); if (!VIEWS.includes(v)) v = 'radar';
  document.querySelectorAll('nav [data-v]').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v));
  VIEWS.forEach(x => { $('v-' + x).hidden = x !== v; });
  if (v !== 'radar') $('v-' + v).innerHTML = V[v]();
  window.scrollTo(0, 0);
}

/* ---------- 事件 ---------- */
function refresh() { save(); renderFilters(); renderStage(); }
$('orig').addEventListener('change', e => { st.orig = e.target.value; refresh(); });
$('month').addEventListener('change', e => { st.month = e.target.value; refresh(); });
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('sheet').hidden) closeSheet(); });
window.addEventListener('hashchange', showView);
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.v) { if (location.hash === '#' + t.dataset.v) showView(); else location.hash = t.dataset.v; }
  else if (t.id === 'infoBtn') showInfo();
  else if (t.id === 'closeSheet') closeSheet();
  else if (t.id === 'fCI') { st.ci = !st.ci; refresh(); }
  else if (t.id === 'fDir') { st.dir = !st.dir; refresh(); }
  else if (t.id === 'back') { st.dest = null; st.pick = null; refresh(); }
  else if (t.dataset.r) { st.region = t.dataset.r; save(); renderMap(); }
  else if (t.dataset.d) { const d = destOf(t.dataset.d); st.dest = d.code; st.pick = null; st.len = d.defLen || st.len; if (t.dataset.jm) st.month = t.dataset.jm; if (!avail(d)) st.orig = 'TPE'; refresh(); $('v-radar').scrollIntoView({ block: 'start' }); }
  else if (t.dataset.n) { st.len = +t.dataset.n; save(); renderStage(); }
  else if (t.dataset.ref) {
    const r = REFS[t.dataset.ref]; if (!r) return;
    const pr = inPromo(r.refFor);
    openSheet(`<div class="dtop"><p class="note">${origOf(st.orig).name} → ${destOf(st.dest).name}</p><h2>${mdw(r.refFor)}出發</h2><div class="big">≈ NT$${money(r.p)}<small>參考價</small></div></div>
      <p style="margin-top:14px">這天還沒實查。這是 <b>${mdw(r.ref)}</b> 出發${r.alt ? `、玩 ${r.alt} 天` : ''}的價格，前後幾天通常差不多，可以先參考。</p>
      ${pr ? `<p style="margin-top:8px;color:var(--bad)">這天在「${esc(pr.name)}」期間，價格可能已經降下來，參考價不一定準。</p>` : ''}
      <p class="note" style="margin-top:8px">系統會自動把還沒實查的日子排進接下來的查價。</p>
      <div class="links"><button class="pill main" data-day="${r.ref}"${r.alt ? ` data-alt="${r.alt}"` : ''}>看 ${md(r.ref)} 的班次</button></div>`);
  }
  else if (t.dataset.day) { if (!$('sheet').hidden) { $('sheet').hidden = true; document.body.style.overflow = ''; } st.month = t.dataset.day.slice(0, 7); renderFilters(); st.pick = t.dataset.day; if (t.dataset.alt) { st.len = +t.dataset.alt; save(); } renderStage().then(showDay); }
  else if (t.dataset.sdep) { st.pick = t.dataset.sdep; st.len = +t.dataset.sn; st.month = st.pick.slice(0, 7); save(); renderFilters(); renderStage().then(showDay); }
  else if (t.dataset.b) { budget = +t.dataset.b; $('v-leave').innerHTML = V.leave(); }
  else if (t.dataset.wa) {
    st.month = t.dataset.wa.slice(0, 7); st.len = +t.dataset.wl;
    if (!st.dest) { st.dest = st.len >= 7 ? 'LON' : 'TYO'; st.region = destOf(st.dest).region; }
    save(); location.hash = 'radar'; renderFilters(); renderStage();
  }
});

/* ---------- 啟動 ---------- */
(async () => {
  try {
    [R, GEO, SUM] = await Promise.all([getJSON('routes.json'), getJSON('geo.json'), getJSON('data/summary.json').catch(() => null)]);
  } catch (e) { $('status').textContent = '資料載入失敗：' + e.message; return; }
  HOL = new Set(R.calendar.holidays); WINS = buildWins();
  if (!R.regions.some(r => r.id === st.region)) st.region = 'jp';
  if (st.dest && !destOf(st.dest)) st.dest = null;
  renderFilters(); renderStage(); showView();
})();
}
