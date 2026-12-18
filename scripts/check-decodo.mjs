// Decodo 測試：能不能拿到 Google 航班的價格月曆（日期方格／價格圖表／日期選擇器）。金鑰在 GitHub 設定 DECODO_API
import fs from 'fs';
import zlib from 'zlib';
import { flightsUrl } from './tfs.mjs';
const KEY = process.env.DECODO_API_KEY || '';
const out = { v: 5, at: new Date().toISOString(), hasKey: !!KEY, tests: [] };
const rtUrl = flightsUrl({ from: 'TPE', to: 'NRT,HND', dep: '2027-03-05', ret: '2027-03-09' });
const owUrl = flightsUrl({ from: 'TPE', to: 'NRT,HND', dep: '2027-03-05' });
const C = v => ({ type: 'css', value: v });
const W = s => ({ type: 'wait', wait_time_s: s });
const T = v => ({ type: 'text', value: v });
const C = v => ({ type: 'css', value: v });
const variants = [
  { name: '只等待', url: rtUrl, actions: [W(3)] },
  { name: 'universal_點出發日期', url: rtUrl, extra: { target: 'universal' }, actions: [{ type: 'click', selector: C('[aria-label*="出發日期"]'), on_error: 'skip' }, W(6)] },
  { name: 'xpath_點出發日期', url: rtUrl, actions: [{ type: 'click', selector: { type: 'xpath', value: '//input[contains(@aria-label,"出發日期")]' }, on_error: 'skip' }, W(6)] }
];
fs.mkdirSync('data/_check', { recursive: true });
for (const v of variants) {
  const t = { name: v.name };
  try {
    const r = await fetch('https://data.decodo.com/v1/scrape', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY }, body: JSON.stringify({ ...(v.extra || {}), url: v.url, headless: 'html', browser_actions: v.actions }), signal: AbortSignal.timeout(180000) });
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
