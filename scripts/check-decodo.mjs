// Decodo 測試：能不能拿到 Google 航班的價格月曆（日期方格／價格圖表／日期選擇器）。金鑰在 GitHub 設定 DECODO_API
import fs from 'fs';
import zlib from 'zlib';
import { flightsUrl } from './tfs.mjs';
const KEY = process.env.DECODO_API_KEY || '';
const out = { v: 4, at: new Date().toISOString(), hasKey: !!KEY, tests: [] };
const rtUrl = flightsUrl({ from: 'TPE', to: 'NRT,HND', dep: '2027-03-05', ret: '2027-03-09' });
const owUrl = flightsUrl({ from: 'TPE', to: 'NRT,HND', dep: '2027-03-05' });
const W = s => ({ type: 'wait', wait_time_s: s });
const T = v => ({ type: 'text', value: v });
const C = v => ({ type: 'css', value: v });
const variants = [
  { name: '來回_點出發日期', url: rtUrl, actions: [{ type: 'wait_for_element', selector: C('[aria-label*="出發日期"]'), timeout_s: 20, on_error: 'skip' }, { type: 'click', selector: C('[aria-label*="出發日期"]'), on_error: 'skip' }, W(8)] },
  { name: '單程_點出發日期', url: owUrl, actions: [{ type: 'wait_for_element', selector: C('[aria-label*="出發日期"]'), timeout_s: 20, on_error: 'skip' }, { type: 'click', selector: C('[aria-label*="出發日期"]'), on_error: 'skip' }, W(8)] },
  { name: '來回_點後抓資料', url: rtUrl, actions: [{ type: 'wait_for_element', selector: C('[aria-label*="出發日期"]'), timeout_s: 20, on_error: 'skip' }, { type: 'click', selector: C('[aria-label*="出發日期"]'), on_error: 'skip' }, W(5), { type: 'fetch_resource', filter: 'Calendar', on_error: 'skip' }] }
];
fs.mkdirSync('data/_check', { recursive: true });
for (const v of variants) {
  const t = { name: v.name };
  try {
    const r = await fetch('https://data.decodo.com/v1/scrape', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY }, body: JSON.stringify({ url: v.url, headless: 'html', browser_actions: v.actions }), signal: AbortSignal.timeout(180000) });
    t.status = r.status;
    const j = await r.json().catch(() => ({}));
    const html = j?.results?.[0]?.content || JSON.stringify(j).slice(0, 2000);
    t.bytes = html.length; t.head = html.slice(0, 200);
    const labs = [...new Set([...html.matchAll(/aria-label="([^"]{4,300})"/g)].map(m => m[1]))];
    t.priceLabels = labs.filter(l => /新台幣|\$|NT/.test(l) && !/搭乘/.test(l)).slice(0, 40);
    t.flightLabels = labs.filter(l => /搭乘/.test(l)).length;
    t.hasGrid = /日期方格|價格圖表/.test(html);
    t.calendarHits = (html.match(/GetCalendar/g) || []).length;
    fs.writeFileSync(`data/_check/dc-${v.name}.html.gz.b64`, zlib.gzipSync(html).toString('base64'));
  } catch (e) { t.error = e.message; }
  out.tests.push(t);
}
fs.writeFileSync('data/_check/decodo.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1).slice(0, 4000));
