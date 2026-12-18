// 金鑰檢查：各查一筆，結果寫到 data/_check/（不含金鑰）
import fs from 'fs';
import { flightsUrl } from './tfs.mjs';
fs.mkdirSync('data/_check', { recursive: true });
const out = { at: new Date().toISOString() };
const BD = process.env.BRIGHTDATA_API_KEY || '', ZONE = process.env.BRIGHTDATA_ZONE || '', SERP = process.env.SERPAPI_KEY || '';
out.brightdata = { hasKey: !!BD, keyPrefix: BD.slice(0, 3), zone: ZONE || null };
out.serpapi = { hasKey: !!SERP };
if (SERP) {
  try { const j = await (await fetch('https://serpapi.com/account.json?api_key=' + encodeURIComponent(SERP))).json(); out.serpapi.left = j.total_searches_left; out.serpapi.renew = j.plan_renewal_date; } catch (e) { out.serpapi.error = e.message; }
}
if (BD && ZONE) {
  const tests = { rt: { from: 'TPE', to: 'NRT,HND', dep: '2027-03-05', ret: '2027-03-09' }, ow: { from: 'NRT,HND', to: 'TPE', dep: '2027-03-09' } };
  for (const [name, q] of Object.entries(tests)) {
    try {
      const r = await fetch('https://api.brightdata.com/request', { method: 'POST', headers: { Authorization: 'Bearer ' + BD, 'Content-Type': 'application/json' }, body: JSON.stringify({ zone: ZONE, url: flightsUrl(q), format: 'raw' }) });
      let t = await r.text();
      let tries = 1;
      while (t.length < 200000 && tries < 3) { tries++; const r2 = await fetch('https://api.brightdata.com/request', { method: 'POST', headers: { Authorization: 'Bearer ' + BD, 'Content-Type': 'application/json' }, body: JSON.stringify({ zone: ZONE, url: flightsUrl(q), format: 'raw' }) }); t = await r2.text(); }
      const all = [...new Set([...t.matchAll(/aria-label="([^"]{25,800})"/g)].map(m => m[1]))];
      const labs = [...new Set([...t.matchAll(/aria-label="([^"]{30,800})"/g)].map(m => m[1]).filter(l => l.includes('新台幣')))];
      out.brightdata[name] = { status: r.status, bytes: t.length, n: labs.length, tries, labs: labs.slice(0, 40), other: all.filter(l => /\d{1,2}:\d{2}|元|價/.test(l)).slice(0, 15), title: (t.match(/<title>([^<]*)/) || [])[1] };
    } catch (e) { out.brightdata[name] = { error: e.message }; }
  }
}
try { fs.unlinkSync('data/_check/brightdata-sample.txt'); } catch {}
fs.writeFileSync('data/_check/result.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
