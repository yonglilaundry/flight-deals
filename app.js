/* 機票雷達：前端 */
{
const $ = id => document.getElementById(id);
const WD = '日一二三四五六';
const p2 = n => String(n).padStart(2, '0');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => n == null ? '' : Math.round(n).toLocaleString('en-US');
const addDay = (s, n) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const dow = s => new Date(s + 'T00:00:00Z').getUTCDay();
const md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
const mdw = s => `${md(s)}（${WD[dow(s)]}）`;
const span = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const local = new Date(); const TODAY = `${local.getFullYear()}-${p2(local.getMonth() + 1)}-${p2(local.getDate())}`;

let R, GEO, SUM;
const st = { orig: 'TPE', month: null, region: 'jp', dest: null, ci: false, dir: false, len: 4, pick: null };
try { Object.assign(st, JSON.parse(localStorage.getItem('radar2') || '{}'), { pick: null }); } catch (e) {}
const save = () => { try { localStorage.setItem('radar2', JSON.stringify({ orig: st.orig, month: st.month, region: st.region, dest: st.dest, ci: st.ci, dir: st.dir, len: st.len })); } catch (e) {} };

/* ---------- 放假日、特休好時段 ---------- */
let HOL = new Set();
const off = s => { const w = dow(s); return w === 0 || w === 6 || HOL.has(s); };
const leaveOf = (a, b) => { let n = 0; for (let d = a; d <= b; d = addDay(d, 1)) if (!off(d)) n++; return n; };
let WINS = [];
function buildWins() {
  const S = addDay(TODAY, 2), E = addDay(TODAY, 330), out = [];
  for (let a = S; a <= E; a = addDay(a, 1)) {
    if (off(addDay(a, -1))) continue;
    for (let len = 3; len <= 12; len++) {
      const b = addDay(a, len - 1); if (b > E) break;
      if (off(addDay(b, 1))) continue;
      const lv = []; for (let d = a; d <= b; d = addDay(d, 1)) if (!off(d)) lv.push(d);
      if (lv.length && !off(a) && !off(b)) continue;
      out.push({ a, b, len, lv });
    }
  }
  return out;
}
let budget = 3;
function goodWins(maxLeave) {
  const c = WINS.filter(w => w.lv.length <= maxLeave && (w.lv.length === 0 || (w.len >= 4 && w.len / w.lv.length >= 2.2)))
    .sort((x, y) => (y.len / Math.max(y.lv.length, .5)) - (x.len / Math.max(x.lv.length, .5)) || y.len - x.len);
  const list = [];
  for (const w of c) { if (list.some(o => w.a <= o.b && w.b >= o.a && (o.lv.length === w.lv.length || (o.lv.length <= w.lv.length && o.len >= w.len - 1)))) continue; list.push(w); }
  return list;
}

/* ---------- 好價程度 ---------- */
// 同一套暖棕色系：越便宜顏色越深
const LV = ['好價', '便宜', '一般', '偏貴', '貴'].map((n, i) => [`var(--l${i})`, `var(--t${i})`, n]);
const qOf = key => SUM?.routes?.[key]?.q || null;
function level(key, p, n) {
  let q = qOf(key); if (!q || p == null) return null;
  // 好價門檻是用預設天數算的；天數不同時大致按比例調整
  const d = destOf(key.split('-')[1]); if (n && d && n !== d.defLen) { const f = 1 + (n - d.defLen) * (d.from === 'TPE' ? .015 : .04); q = q.map(x => x * f); }
  return p <= q[0] ? 0 : p <= q[1] ? 1 : p <= q[3] ? 2 : p <= q[4] ? 3 : 4;
}

/* ---------- 價格 ---------- */
// 每筆資料：[最低價, 查價日, 華航最低, 直飛最低]
const pickP = a => !a ? null : st.ci && st.dir ? (a[2] && a[3] ? Math.max(a[2], a[3]) : null) : st.ci ? a[2] : st.dir ? a[3] : a[0];
function quote(P, dep, n) {
  const ret = addDay(dep, n - 1), r = P.rt[dep + '|' + ret];
  const pr = pickP(r); if (pr) return { p: pr, src: 'rt', at: r[1], dep, ret, n };
  const o = P.out[dep], i = P.in[ret], po = pickP(o), pi = pickP(i);
  if (po && pi) return { p: Math.round((po + pi) * P.ratio / 10) * 10, src: 'est', at: o[1] < i[1] ? o[1] : i[1], dep, ret, n, po, pi };
  return null;
}
// 這天這個天數算不出來：先找同一天其他天數的實查，再找前後兩週內最近的一天
function fallback(P, dep, n) {
  let b = null;
  for (const k of Object.keys(P.rt)) if (k.startsWith(dep + '|')) { const m = span(dep, k.slice(11)) + 1; const x = quote(P, dep, m); if (x && (!b || Math.abs(m - n) < Math.abs(b.n - n))) b = { ...x, alt: m }; }
  if (b) return b;
  for (let k = 1; k <= 14; k++) for (const s of [-1, 1]) { const d2 = addDay(dep, s * k); if (d2 < TODAY) continue; const x = quote(P, d2, n); if (x) return { ...x, ref: d2 }; }
  return null;
}

/* ---------- 載入 ---------- */
const cache = {};
const getJSON = async u => { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); };
const EMPTY = { ratio: .95, out: {}, in: {}, rt: {} };
const route = key => cache[key] || (cache[key] = getJSON(`data/r/${key}.json`).then(j => j.ratio ? j : EMPTY).catch(() => EMPTY));
const detail = (key, m) => cache[key + m] || (cache[key + m] = getJSON(`data/d/${key}/${m}.json`).catch(() => ({ out: {}, in: {}, rt: {} })));
const months = () => { const out = []; for (let i = 0; i < 12; i++) { const x = new Date(local.getFullYear(), local.getMonth() + i, 1); out.push(`${x.getFullYear()}-${p2(x.getMonth() + 1)}`); } return out; };
const avail = d => d.from === 'all' || d.from === st.orig;
const destOf = c => R.dests.find(d => d.code === c);
const origOf = c => R.origins.find(o => o.code === c);
const keyOf = c => `${st.orig}-${c}`;
function monthPrice(code, m) {
  const v = SUM?.routes?.[keyOf(code)]?.months?.[m]; if (!v) return null;
  return st.ci && st.dir ? (v.ci && v.direct ? Math.max(v.ci, v.direct) : null) : st.ci ? v.ci : st.dir ? v.direct : v.all;
}

/* ---------- 出發地、月份 ---------- */
function renderTop() {
  $('origs').innerHTML = R.origins.map(o => `<button data-o="${o.code}" aria-pressed="${st.orig === o.code}">${o.name}</button>`).join('');
  $('fCI').setAttribute('aria-pressed', st.ci); $('fDir').setAttribute('aria-pressed', st.dir);
  const ms = months(); if (!ms.includes(st.month)) st.month = ms[0];
  // 換月份：‹ 3 月 ›，下面小字是這個月最低價
  const mi = ms.indexOf(st.month);
  let p = null;
  if (st.dest) p = monthPrice(st.dest, st.month);
  else for (const d of R.dests) if (d.region === st.region && avail(d)) { const x = monthPrice(d.code, st.month); if (x && (p == null || x < p)) p = x; }
  const html = `<button data-mv="-1" aria-label="上個月"${mi <= 0 ? ' disabled' : ''}>‹</button><b>${st.month.slice(0, 4)} 年 ${+st.month.slice(5)} 月<small>${p ? `最低 ${money(p)} 元` : '還沒查到價格'}</small></b><button data-mv="1" aria-label="下個月"${mi >= ms.length - 1 ? ' disabled' : ''}>›</button>`;
  document.querySelectorAll('[data-mnav]').forEach(el => { el.innerHTML = html; });
  const u = SUM?.updated ? new Date(SUM.updated) : null;
  $('status').textContent = u ? `${u.getMonth() + 1}/${u.getDate()} ${p2(u.getHours())}:${p2(u.getMinutes())} 更新・每天清晨自動查價` : '還沒有價格資料';
}

/* ---------- 地圖 ---------- */
function otherMonth(code) {
  const ms = months(), i = ms.indexOf(st.month);
  for (const m of [...ms.slice(i + 1), ...ms.slice(0, i).reverse()]) { const p = monthPrice(code, m); if (p) return { m, p }; }
  return null;
}
function renderMap() {
  $('regions').innerHTML = R.regions.map(r => `<button data-r="${r.id}" aria-pressed="${st.region === r.id}">${r.name}</button>`).join('');
  const g = GEO[st.region]; if (!g) return;
  const ds = R.dests.filter(d => d.region === st.region);
  const rows = ds.map(d => { const p = avail(d) ? monthPrice(d.code, st.month) : null; return { d, p, lv: level(keyOf(d.code), p), alt: !p && avail(d) ? otherMonth(d.code) : null }; });
  const pct = ([x, y]) => `left:${(x / g.w * 100).toFixed(2)}%;top:${(y / g.h * 100).toFixed(2)}%`;
  const orgs = ['jp', 'sea'].includes(st.region) ? R.origins.map(o => g.pins[o.code] ? `<div class="org${o.code === st.orig ? ' on' : ''}" style="${pct(g.pins[o.code])}"><i></i></div>` : '').join('') : '';
  $('map').innerHTML = `<svg viewBox="0 0 ${g.w} ${g.h}" aria-hidden="true"><path d="${g.d}"/></svg>${orgs}` + rows.map(({ d, p, lv }) => {
    return `<div class="pin${lv === 0 ? ' star' : ''}" data-l="${d.lab}" style="${pct(g.pins[d.code])}"><button class="dot" data-d="${d.code}" aria-label="${d.name}"></button><span class="lb">${lv === 0 ? '★ ' : ''}${esc(d.name)} ${p ? money(p) : ''}</span></div>`;
  }).join('');
  rows.sort((a, b) => (a.p ?? (a.alt ? 1e8 + a.alt.p : 1e9)) - (b.p ?? (b.alt ? 1e8 + b.alt.p : 1e9)));
  $('plist').innerHTML = `<p class="hd">${+st.month.slice(5)} 月最低來回價・點了看每天價格</p>` + rows.map(({ d, p, lv, alt }) => {
    return `<button data-d="${d.code}"${alt ? ` data-jm="${alt.m}"` : ''}${lv === 0 ? ' class="good"' : ''}><span>${lv === 0 ? '<em>★</em>' : ''}${esc(d.name)}</span><b class="${p ? '' : 'dim'}">${!avail(d) ? '只有桃園出發' : p ? money(p) : alt ? `${+alt.m.slice(5)}月 ${money(alt.p)}` : '查價中'}</b></button>`;
  }).join('');
}

/* ---------- 月曆 ---------- */
let CELLS = {};
async function renderStage() {
  const cal = !!st.dest;
  $('stageMap').hidden = cal; $('stageCal').hidden = !cal;
  renderTop();
  if (!cal) { renderMap(); return; }
  const d = destOf(st.dest);
  if (!avail(d)) { st.orig = 'TPE'; renderTop(); }
  const key = keyOf(st.dest), o = origOf(st.orig);
  $('calTitle').textContent = `${o.name} → ${d.name}`;
  const mn = d.minLen || 3; if (st.len < mn) st.len = d.defLen || mn;
  const P = await route(key);
  const [y, m] = st.month.split('-').map(Number), first = `${st.month}-01`, nd = new Date(y, m, 0).getDate();
  // 天數按鈕：每個天數顯示這個月最便宜的價格
  const LS = [...new Set([mn, mn + 1, mn + 2, mn + 3, mn + 5, st.len].filter(n => n <= 14))].sort((a, b) => a - b);
  const lenMin = n => { let b = null; for (let i = 0; i < nd; i++) { const dep = addDay(first, i); if (dep < TODAY) continue; const x = quote(P, dep, n); if (x && (b == null || x.p < b)) b = x.p; } return b; };
  const lm = LS.map(lenMin), best = Math.min(...lm.filter(Boolean));
  $('lens').innerHTML = LS.map((n, i) => `<button data-n="${n}" aria-pressed="${st.len === n}"><b>${n} 天</b><small>${lm[i] ? (lm[i] === best ? '最省 ' : '') + money(lm[i]) : '—'}</small></button>`).join('');
  CELLS = {};
  const qs = [];
  for (let i = 0; i < nd; i++) { const dep = addDay(first, i); qs.push(dep < TODAY ? null : quote(P, dep, st.len) || fallback(P, dep, st.len)); }
  const real = qs.filter(q => q && !q.ref);
  const lo = real.length ? Math.min(...real.map(q => q.p)) : null, hi = real.length ? Math.max(...real.map(q => q.p)) : null;
  const winSet = new Set(); goodWins(budget).forEach(w => { if (w.lv.length) for (let x = w.a; x <= w.b; x = addDay(x, 1)) winSet.add(x); });
  let minDone = false;
  let html = [...WD].map(c => `<div class="wd">${c}</div>`).join('') + '<div></div>'.repeat(dow(first));
  qs.forEach((q, i) => {
    const dep = addDay(first, i);
    if (!q) { html += `<div class="day ${dep < TODAY ? 'past' : 'none'}"><span class="dn${off(dep) ? ' off' : ''}">${i + 1}</span><span class="pr">${dep < TODAY ? '' : '—'}</span></div>`; return; }
    let lv = level(key, q.p, q.alt || st.len);
    if (lv == null) lv = hi > lo ? Math.min(4, Math.floor((q.p - lo) / (hi - lo + 1) * 5)) : 2;
    const c = LV[lv], isMin = !q.ref && q.p === lo && !minDone; if (isMin) minDone = true;
    CELLS[dep] = q;
    const mark = q.ref ? '參考' : q.alt ? q.alt + '天' : q.src === 'rt' ? '●' : '';
    html += `<button class="day${q.ref ? ' ref' : ''}${winSet.has(dep) ? ' win' : ''}${isMin ? ' min' : ''}${st.pick === dep ? ' pick' : ''}" data-day="${dep}" style="--c:${c[0]};--t:${c[1]}" aria-label="${mdw(dep)} ${q.ref ? '參考價' : ''}NT$${money(q.p)} ${c[2]}"><span class="dn${off(dep) ? ' off' : ''}">${i + 1}</span><span class="pr">${q.ref ? '<u>≈</u>' : ''}${money(q.p)}</span><span class="mk">${mark}</span></button>`;
  });
  $('grid').innerHTML = html;
  const q = qOf(key);
  $('legend').innerHTML = LV.map((c, i) => `<span><i class="sw" style="background:${c[0]}"></i>${c[2]}${q ? `<small>${i === 0 ? `${money(q[0])} 以下` : i === 4 ? `${money(q[4])} 以上` : ''}</small>` : ''}</span>`).join('') +
    `<span class="br"></span><span><b>●</b> 真的查到的來回價</span><span><b>沒標記</b> 去回單程推算</span><span><b>≈</b> 附近日子的參考價</span><span><i class="sw" style="background:var(--bg);box-shadow:inset 0 -4px 0 var(--brown)"></i>特休好時段</span><span><b class="red">紅字</b> 放假日</span>`;
}

/* ---------- 彈出卡片 ---------- */
function openSheet(html) { $('sheetBody').innerHTML = html; $('sheet').hidden = false; document.body.style.overflow = 'hidden'; $('closeSheet').focus(); }
function closeSheet() { $('sheet').hidden = true; document.body.style.overflow = ''; if (st.pick) { st.pick = null; renderStage(); } }

/* ---------- Google 航班連結（直接開到那兩天） ---------- */
const varint = n => { const b = []; while (n > 127) { b.push((n & 127) | 128); n >>>= 7; } b.push(n); return b; };
const fld = (f, w) => varint((f << 3) | w);
const str = (f, s) => { const d = [...new TextEncoder().encode(s)]; return [...fld(f, 2), ...varint(d.length), ...d]; };
const msg = (f, b) => [...fld(f, 2), ...varint(b.length), ...b];
const leg = (date, a, b) => [...str(2, date), ...a.split(',').flatMap(x => msg(13, str(2, x))), ...b.split(',').flatMap(x => msg(14, str(2, x)))];
function gfUrl(o, d, dep, ret) {
  const b = [...msg(3, leg(dep, o.g, d.g)), ...msg(3, leg(ret, d.g, o.g)), ...msg(8, [1]), ...fld(9, 0), 1, ...fld(19, 0), 1];
  return `https://www.google.com/travel/flights/search?tfs=${encodeURIComponent(btoa(String.fromCharCode(...b)))}&curr=TWD&hl=zh-TW&gl=tw`;
}

/* ---------- 某一天：班次與建議 ---------- */
const hmin = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const durTxt = m => m ? `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}` : '';
const fitF = x => (!st.ci || /中華航空/.test(x.al)) && (!st.dir || x.st === 0);
function outTag(x) {
  if (x.ad > x.dd) return { t: '隔天才到', c: 'bad' };
  if (hmin(x.dt) < 300) return { t: '紅眼班機', c: 'mid' };
  if (hmin(x.at) <= 14 * 60) return { t: '中午前到', c: 'good' };
  if (hmin(x.at) <= 17 * 60) return { t: '下午到', c: 'mid' };
  return { t: '晚上才到', c: 'bad' };
}
function retTag(x) {
  if (hmin(x.dt) >= 15 * 60 && x.ad === x.dd) return { t: '玩到下午', c: 'good' };
  if (hmin(x.dt) >= 15 * 60) return { t: '半夜才到家', c: 'mid' };
  if (hmin(x.dt) >= 11 * 60) return { t: '中午走', c: 'mid' };
  return { t: '一早就走', c: 'bad' };
}
const optRow = (x, tag, price) => `<div class="opt ${tag.c}"><div class="ot"><b class="mono">${x.dt}</b> → <b class="mono">${x.at}</b>${x.ad > x.dd ? '<sup>+1</sup>' : ''}<span class="note">　${durTxt(x.du)}・${x.st ? `轉 ${x.st} 次` : '直飛'}</span></div><div class="oa">${esc(x.al)}${x.via?.length ? `<span class="note">（經${esc(x.via.join('、'))}）</span>` : ''}</div><div class="op"><span class="tagc ${tag.c}">${tag.t}</span><b class="mono">${price}</b></div></div>`;
const playTime = (a, b) => { const h = Math.max(0, Math.round((Date.parse(b.dd + 'T' + b.dt) - Date.parse(a.ad + 'T' + a.at)) / 36e5)); return `${Math.floor(h / 24)} 天 ${h % 24} 小時`; };
const optList = (list, tagF, priceF) => `<div class="opts">${list.slice(0, 6).map(x => optRow(x, tagF(x), priceF(x))).join('')}</div>${list.length > 6 ? `<details class="more"><summary>看另外 ${list.length - 6} 班</summary><div class="opts">${list.slice(6).map(x => optRow(x, tagF(x), priceF(x))).join('')}</div></details>` : ''}`;

async function showDay(dep) {
  const q0 = CELLS[dep]; if (!q0) return;
  const q = q0.ref ? null : q0;
  const d = destOf(st.dest), o = origOf(st.orig), key = keyOf(st.dest), P = await route(key);
  if (!q) {
    return openSheet(`<div class="dtop"><p class="note">${o.name} → ${d.name}</p><h2>${mdw(dep)}出發</h2><div class="big">≈ ${money(q0.p)}<small>參考價</small></div></div>
      <p style="margin-top:14px">這天還沒有價格。前後幾天通常差不多，這是 <b>${mdw(q0.dep)}</b> 出發、玩 ${q0.n} 天的價格。</p>
      <div class="links"><button class="pill main" data-day="${q0.dep}">看 ${md(q0.dep)} 的班次</button><a class="pill soft" href="${gfUrl(o, d, dep, addDay(dep, st.len - 1))}" target="_blank" rel="noopener">到 Google 航班查這天</a></div>`);
  }
  const n = q.n, ret = q.ret;
  const [D1, D2] = await Promise.all([detail(key, dep.slice(0, 7)), detail(key, ret.slice(0, 7))]);
  const rtD = D1.rt?.[dep + '|' + ret], outD = D1.out?.[dep], inD = D2.in?.[ret];
  const isRt = q.src === 'rt';
  const outs = ((isRt ? rtD : outD)?.opts || []).filter(fitF).sort((a, b) => a.p - b.p);
  const backs = (inD?.opts || []).filter(fitF).sort((a, b) => a.p - b.p);
  const lv = leaveOf(dep, ret), age = span(q.at, TODAY), qq = qOf(key), L = level(key, q.p, n);
  const vs = qq ? Math.round((1 - q.p / qq[2]) * 100) : null;
  // 推薦組合：時間好、價格合理
  let rec = '';
  const cO = outs[0], cB = backs[0], gO = outs.find(x => outTag(x).c === 'good'), gB = backs.find(x => retTag(x).c === 'good');
  const rO = gO && cO && gO.p - cO.p <= cO.p * .25 ? gO : cO, rB = gB && cB && gB.p - cB.p <= cB.p * .4 ? gB : cB;
  if (rO) {
    const rp = isRt ? rO.p + (rB && cB ? rB.p - cB.p : 0) : rB ? Math.round((rO.p + rB.p) * P.ratio / 10) * 10 : null;
    rec = `<div class="recbox"><p class="note">推薦組合（時間好、價格合理）</p><div class="rec"><div><b>去</b> ${esc(rO.al)} <span class="mono">${rO.dt}→${rO.at}${rO.ad > rO.dd ? '+1' : ''}</span></div>${rB ? `<div><b>回</b> ${esc(rB.al)} <span class="mono">${rB.dt}→${rB.at}${rB.ad > rB.dd ? '+1' : ''}</span></div>` : ''}</div>
      ${rp ? `<p class="rp"><b class="mono">約 ${money(rp)}</b><span class="note">　<span class="nw">${rp > q.p ? `比最低多 ${money(rp - q.p)}` : '就是最低價'}</span>${rB ? `<span class="nw">實際能玩 ${playTime(rO, rB)}</span>` : ''}</span></p>` : ''}</div>`;
  }
  // 更划算的選擇：改天數、提早或延後
  const sugs = [];
  for (let m = (d.minLen || 3); m <= Math.max(d.defLen + 4, 6); m++) if (m !== n) { const x = quote(P, dep, m); if (x && q.p - x.p >= 300) sugs.push({ x, why: `改玩 ${m} 天` }); }
  for (const s of [-2, -1, 1, 2]) { const d2 = addDay(dep, s); if (d2 < TODAY) continue; const x = quote(P, d2, n); if (x && q.p - x.p >= 300) sugs.push({ x, why: `${s < 0 ? '提早' : '延後'} ${Math.abs(s)} 天出發` }); }
  sugs.forEach(s => { s.lv = leaveOf(s.x.dep, s.x.ret); s.save = q.p - s.x.p; });
  sugs.sort((a, b) => (a.lv - b.lv) || b.save - a.save);
  const sugBtn = s => `<button class="sug" data-sdep="${s.x.dep}" data-sn="${s.x.n}"><span><b>${s.why}</b><br><span class="note"><span class="nw">${mdw(s.x.dep)}～${mdw(s.x.ret)}</span><span class="nw">${s.lv === lv ? '請假天數一樣' : s.lv < lv ? `少請 ${lv - s.lv} 天` : `多請 ${s.lv - lv} 天`}</span></span></span><span class="save">省 ${money(s.save)}</span></button>`;
  const h = (isRt ? rtD : outD)?.h || [];
  const trend = h.length >= 2 ? (() => { const ch = h[h.length - 1][1] - h[0][1]; return ch ? `<span class="tag" style="color:${ch < 0 ? 'var(--good)' : 'var(--bad)'}">比 ${md(h[0][0])} ${ch < 0 ? '便宜' : '貴'} ${money(Math.abs(ch))}</span>` : ''; })() : '';
  const how = isRt ? '● 真的查到的來回價' : `去回單程推算（${money(q.po)}＋${money(q.pi)}，來回約 ${Math.round(P.ratio * 100) / 10} 折）`;
  openSheet(`<div class="dtop"><p class="note">${o.name} → ${d.name}</p><h2><span class="nw">${mdw(dep)}出發</span><span class="nw">${mdw(ret)}回來</span></h2>
    <div class="big">${money(q.p)}<small>元・來回・${n} 天</small></div></div>
    <div class="chips">${L != null ? `<span class="tag" style="background:${LV[L][0]};color:${LV[L][1]}">${LV[L][2]}${vs > 0 ? `・比平常便宜 ${vs}%` : vs < 0 ? `・比平常貴 ${-vs}%` : ''}</span>` : ''}<span class="tag">${lv ? `請特休 ${lv} 天` : '不用請假'}</span><span class="tag">${age <= 0 ? '今天查到' : `${age} 天前查到`}</span>${trend}</div>
    <p class="note" style="margin-top:8px">${how}</p>
    ${sugs.length ? `<div style="margin-top:14px"><p class="note">更划算的選擇</p>${sugBtn(sugs[0])}${sugs.length > 1 ? `<details class="more"><summary>看另外 ${Math.min(sugs.length, 6) - 1} 個</summary>${sugs.slice(1, 6).map(sugBtn).join('')}</details>` : ''}</div>` : ''}
    ${rec}
    ${outs.length ? `<h3 class="oh">去程班次<span class="note">　${isRt ? '價格是來回總價' : '價格是單程'}</span></h3>${optList(outs, outTag, x => money(x.p))}` : '<p class="note" style="margin-top:14px">去程班次還沒查到，只有最低價。</p>'}
    ${backs.length ? `<h3 class="oh">回程班次<span class="note">　換成這班要多付的錢</span></h3>${optList(backs, retTag, x => x.p === cB.p ? '最低' : '+' + money(x.p - cB.p))}` : '<p class="note" style="margin-top:14px">回程班次還沒查到。</p>'}
    <div class="links"><a class="pill main" href="${gfUrl(o, d, dep, ret)}" target="_blank" rel="noopener">到 Google 航班訂</a><a class="pill soft" href="https://www.china-airlines.com/tw/zh" target="_blank" rel="noopener">華航官網</a></div>
    <p class="note" style="margin-top:10px">時間都是當地時間。價格僅供參考，以訂票頁為準。</p>`);
}

/* ---------- 特休好時段：每段假各地價格 ---------- */
async function winQuotes(a, len) {
  const ds = R.dests.filter(d => avail(d) && len >= (d.minLen || 3) && (d.from !== 'TPE' || len >= 7));
  const out = [];
  await Promise.all(ds.map(async d => { const P = await route(keyOf(d.code)); const x = quote(P, a, len); if (x) out.push({ d, x, lv: level(keyOf(d.code), x.p, len) }); }));
  return out.sort((x, y) => x.x.p - y.x.p);
}
async function showWin(a, len) {
  const b = addDay(a, len - 1), lv = leaveOf(a, b);
  openSheet(`<div class="dtop"><p class="note">${origOf(st.orig).name}出發</p><h2><span class="nw">${mdw(a)}～${mdw(b)}</span></h2><p class="note" style="margin-top:4px">連休 ${len} 天・${lv ? `請 ${lv} 天特休` : '不用請假'}</p></div><div id="wl" class="wl"><p class="note">讀取中…</p></div>`);
  const list = await winQuotes(a, len);
  $('wl').innerHTML = list.length ? list.map(({ d, x, lv }) => `<button data-pd="${d.code}" data-pdep="${a}" data-pn="${len}"${lv === 0 ? ' class="good"' : ''}><span>${lv === 0 ? '<em>★</em>' : ''}${esc(d.name)}</span><span class="note">${lv == null ? '' : LV[lv][2]}</span><b class="mono">${x.src === 'rt' ? '● ' : ''}${money(x.p)}</b></button>`).join('') : '<p class="note">這段時間還沒查到價格。</p>';
}

/* ---------- 其他分頁 ---------- */
const row = (when, title, sub, tags, bestRow, extra = '') => `<div class="row${bestRow ? ' best' : ''}"><div class="when">${when}</div><div class="what"><h3>${title}</h3>${sub ? `<p>${sub}</p>` : ''}${tags.length ? `<div class="tags">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}</div>${extra}</div>`;
const V = {
  leave() {
    const list = goodWins(budget);
    const paid = list.filter(w => w.lv.length).slice(0, 10).sort((a, b) => a.a < b.a ? -1 : 1);
    const free = list.filter(w => !w.lv.length).sort((a, b) => a.a < b.a ? -1 : 1);
    const bestW = paid.reduce((m, w) => !m || w.len / w.lv.length > m.len / m.lv.length ? w : m, null);
    const r = w => row(`${mdw(w.a)}～${mdw(w.b)}`, `連休 ${w.len} 天・${w.lv.length ? `請 ${w.lv.length} 天` : '免請假'}`, `${w.lv.length ? `<span class="nw">請 ${w.lv.map(md).join('、')}</span>` : ''}<span class="nw cheap" data-ca="${w.a}" data-cl="${w.len}"></span>`, [], w === bestW, `<button class="go" data-wa="${w.a}" data-wl="${w.len}">各地價格</button>`);
    return `<div class="vhead"><h2>特休攻略</h2><p>請幾天假能連休最久，每段都比好各地的價格。</p></div>
      <div class="seg" style="margin:0 0 10px" role="group" aria-label="最多請幾天">${[1, 2, 3, 4, 5].map(b => `<button data-b="${b}" aria-pressed="${budget === b}">最多請 ${b} 天</button>`).join('')}</div>
      <div class="card"><div class="list">${paid.map(r).join('')}</div>
      <details class="more" open><summary>免請假的連假（${free.length} 個）</summary><div class="list">${free.map(r).join('')}</div></details></div>`;
  },
  promo() {
    const conf = n => n >= 3 ? '信心高' : n === 2 ? '信心中' : '信心低';
    const by = {}; OBS.forEach(o => { (by[o.r] || (by[o.r] = { r: o.r, g: o.g, list: [] })).list.push(o); });
    const rs = Object.values(by).map(x => { const ps = x.list.map(o => o.p); const lo = x.list.reduce((m, o) => o.p < m.p ? o : m); return { ...x, min: Math.min(...ps), max: Math.max(...ps), lo }; });
    const max = 26000;
    return `<div class="vhead"><h2>華航促銷預測</h2><p>依 2023～2026 年會員日與季節大促整理，價格為來回未稅。每月 16 日都有會員日。</p></div>
      <div class="card"><div class="list">${FORE.map(f => row(f.when.join('～'), `${f.name}・${f.off}`, `${f.past}<br>預測：${f.guess}`, [conf(f.n), ...f.lines], f.n >= 3)).join('')}</div>
      <details class="more"><summary>各航線歷年促銷最低價</summary>${['港澳東南亞', '日韓', '歐洲', '美國'].map(g => `<h3 class="grp">${g}</h3>${rs.filter(x => x.g === g).sort((a, b) => a.min - b.min).map(x => `<div class="hbar"><span class="n">${esc(x.r)}</span><div class="track"><div class="fill" style="left:${x.min / max * 100}%;width:${Math.max((x.max - x.min) / max * 100, 1.5)}%"></div>${g === '歐洲' ? `<div class="target" style="left:${20000 / max * 100}%"></div>` : ''}</div><span class="v">${money(x.min)}</span><span class="note">${x.lo.d.replace('-', '/')} ${esc(x.lo.e)}</span></div>`).join('')}`).join('')}
      <p class="note" style="margin-top:14px">紅線是歐洲目標 20,000 元（含稅）。</p></details></div>`;
  }
};
async function fillCheap() {
  for (const el of document.querySelectorAll('.cheap[data-ca]')) {
    const list = await winQuotes(el.dataset.ca, +el.dataset.cl);
    el.innerHTML = list.length ? `最便宜：${list.slice(0, 3).map(({ d, x, lv }) => `<b style="color:${lv != null && lv <= 1 ? 'var(--brown)' : 'inherit'}">${esc(d.name)} ${money(x.p)}</b>`).join('、')}` : '';
  }
}
function showInfo() {
  openSheet(`<div class="info-box"><h2 style="font-size:22px;font-weight:900">資料說明</h2><ul>
    <li>每天清晨自動到 Google 航班查價，全部用免費額度。</li>
    <li>連假和特休好時段：每週查一次真的來回價（格子標 ●）。</li>
    <li>其他日子：查去程和回程的單程價，再乘上這條航線的「來回折數」推算來回價（格子沒有標記）。折數是用真的來回價自動校正的。</li>
    <li>顏色是跟這條航線未來一年的價格比：最便宜的 15% 是「好價」深綠色，加 ★。</li>
    <li>2 個月內出發的平常少查，促銷期間會加查。</li>
    <li>促銷預測整理 2023～2026 年華航會員日與季節大促的新聞報導，不是華航公告。</li>
    <li>票價僅供參考，以訂票頁為準。</li></ul></div>`);
}

/* ---------- 分頁切換 ---------- */
const VIEWS = ['radar', 'leave', 'promo'];
function showView() {
  let v = location.hash.slice(1); if (!VIEWS.includes(v)) v = 'radar';
  document.querySelectorAll('nav [data-v]').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v));
  VIEWS.forEach(x => { $('v-' + x).hidden = x !== v; });
  if (v !== 'radar') { $('v-' + v).innerHTML = V[v](); if (v === 'leave') fillCheap(); }
  window.scrollTo(0, 0);
}
function openDay(code, dep, n) {
  const d = destOf(code); st.dest = code; st.region = d.region; st.month = dep.slice(0, 7); st.len = n; st.pick = dep; save();
  if (location.hash !== '#radar') location.hash = 'radar';
  if (!$('sheet').hidden) { $('sheet').hidden = true; document.body.style.overflow = ''; }
  renderStage().then(() => showDay(dep));
}

/* ---------- 換月份（箭頭、左右滑） ---------- */
function moveMonth(step) {
  const ms = months(), i = ms.indexOf(st.month) + step;
  if (i < 0 || i >= ms.length) return;
  st.month = ms[i]; st.pick = null; save();
  renderStage().then(() => { const el = st.dest ? $('grid') : $('plist'); el.classList.remove('inL', 'inR'); void el.offsetWidth; el.classList.add(step > 0 ? 'inL' : 'inR'); });
}
let touch = null;
document.addEventListener('touchstart', e => { const el = e.target.closest('.swipe'); touch = el && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
document.addEventListener('touchend', e => {
  if (!touch) return; const t = e.changedTouches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y; touch = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { swiped = Date.now(); moveMonth(dx < 0 ? 1 : -1); }
}, { passive: true });
let swiped = 0;

/* ---------- 事件 ---------- */
const refresh = () => { save(); renderStage(); };
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('sheet').hidden) closeSheet(); });
window.addEventListener('hashchange', showView);
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t || Date.now() - swiped < 400) return;
  const ds = t.dataset;
  if (ds.v) { if (location.hash === '#' + ds.v) showView(); else location.hash = ds.v; }
  else if (t.id === 'infoBtn') showInfo();
  else if (t.id === 'closeSheet') closeSheet();
  else if (t.id === 'fCI') { st.ci = !st.ci; refresh(); }
  else if (t.id === 'fDir') { st.dir = !st.dir; refresh(); }
  else if (t.id === 'back') { st.dest = null; st.pick = null; refresh(); }
  else if (ds.o) { st.orig = ds.o; Object.keys(cache).forEach(k => delete cache[k]); refresh(); }
  else if (ds.mv) moveMonth(+ds.mv);
  else if (ds.r) { st.region = ds.r; refresh(); }
  else if (ds.d) { const d = destOf(ds.d); st.dest = d.code; st.pick = null; st.len = d.defLen || st.len; if (ds.jm) st.month = ds.jm; if (!avail(d)) st.orig = 'TPE'; refresh(); $('v-radar').scrollIntoView({ block: 'start' }); }
  else if (ds.n) { st.len = +ds.n; save(); renderStage(); }
  else if (ds.day) { if (!$('sheet').hidden) { $('sheet').hidden = true; document.body.style.overflow = ''; } st.pick = ds.day; st.month = ds.day.slice(0, 7); renderStage().then(() => showDay(ds.day)); }
  else if (ds.sdep) openDay(st.dest, ds.sdep, +ds.sn);
  else if (ds.pd) openDay(ds.pd, ds.pdep, +ds.pn);
  else if (ds.b) { budget = +ds.b; $('v-leave').innerHTML = V.leave(); fillCheap(); }
  else if (ds.wa) showWin(ds.wa, +ds.wl);
});

/* ---------- 有新版就自動換上 ---------- */
const MYV = (document.querySelector('script[src*="app.js"]')?.src.match(/v=(\d+)/) || [])[1];
async function checkNew() {
  try {
    const h = await (await fetch(`./?t=${Date.now()}`, { cache: 'no-store' })).text();
    const v = (h.match(/app\.js\?v=(\d+)/) || [])[1];
    if (v && MYV && v !== MYV) location.replace(`${location.pathname}?v=${v}${location.hash}`);
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkNew(); });
checkNew();

/* ---------- 啟動 ---------- */
(async () => {
  try { [R, GEO, SUM] = await Promise.all([getJSON('routes.json'), getJSON('geo.json'), getJSON('data/summary.json').catch(() => null)]); }
  catch (e) { $('status').textContent = '資料載入失敗：' + e.message; return; }
  if (SUM && !SUM.today) SUM = null; // 舊格式
  HOL = new Set(R.calendar.holidays); WINS = buildWins();
  if (!R.regions.some(r => r.id === st.region)) st.region = 'jp';
  if (st.dest && !destOf(st.dest)) st.dest = null;
  renderStage(); showView();
})();
}
