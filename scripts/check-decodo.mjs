// Decodo 測試：試幾種參數，看哪種拿得到 Google 航班的完整 HTML（結果寫到 data/_check/decodo.json，不含金鑰）。金鑰在 GitHub 設定 DECODO_API
import fs from 'fs';
import { flightsUrl } from './tfs.mjs';
const KEY = process.env.DECODO_API_KEY || '';
const out = { v: 2, at: new Date().toISOString(), hasKey: !!KEY, tests: [] };
const url = flightsUrl({ from: 'TPE', to: 'NRT,HND', dep: '2027-03-05', ret: '2027-03-09' });
const variants = [
  { url, headless: 'html' },
  { url, headless: 'html', geo: 'Taiwan' },
  { url, headless: 'html', geo: 'United States' },
  { url, geo: 'Taiwan' },
  { url, js_render: true },
  { url, render_js: true, country: 'tw' },
  { url, proxy_pool: 'premium', headless: 'html' }
];
for (const body of variants) {
  const t = { body: Object.keys(body).filter(k => k !== 'url').map(k => k + '=' + body[k]).join(',') || '(只有 url)' };
  try {
    const r = await fetch('https://data.decodo.com/v1/scrape', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
    t.status = r.status;
    const txt = await r.text(); t.bytes = txt.length;
    let html = txt;
    try {
      const j = JSON.parse(txt); t.keys = Object.keys(j);
      const walk = (o, p = '') => { for (const [k, v] of Object.entries(o || {})) { if (typeof v === 'string' && v.length > 1000) { t.contentField = (t.contentField || []).concat(p + k + ':' + v.length); html = v.length > html.length / 2 ? v : html; } else if (v && typeof v === 'object') walk(v, p + k + '.'); } };
      walk(j); t.head = JSON.stringify(j).slice(0, 300);
    } catch { t.head = txt.slice(0, 300); }
    t.labels = (html.match(/新台幣起/g) || []).length + (html.match(/TWD/g) || []).length * 0;
    t.title = (html.match(/<title>([^<]*)/) || [])[1];
  } catch (e) { t.error = e.message; }
  out.tests.push(t);
  if (t.labels > 0) break;
}
fs.mkdirSync('data/_check', { recursive: true });
fs.writeFileSync('data/_check/decodo.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
