// 來源四：Apify 的 Google 航班月曆模式，一次拿一整段日期的最低來回價（負責 Bright Data 沒填到的遠月份）
// 計費約每一天 0.001 美元；免費方案每月 5 美元，程式上限 apifyMonthlyUSD
const ACTOR = 'lergassy~google-flights-scraper';

export async function runApify(ctx) {
  const { R, store, summary, TODAY, addDay, daysBetween, TOKEN } = ctx;
  const month = TODAY.slice(0, 7);
  const ap = summary.apify && summary.apify.month === month ? summary.apify : { month, usd: 0, days: 0 };
  summary.apify = ap;
  const [y, m] = month.split('-').map(Number);
  const daysLeft = new Date(Date.UTC(y, m, 0)).getUTCDate() - +TODAY.slice(8) + 1;
  const cap = R.apifyMonthlyUSD || 4.5;
  let budgetDays = Math.floor(((cap - ap.usd) / daysLeft) * (ctx.promoToday ? 2.5 : 1) / 0.001);
  budgetDays = Math.min(budgetDays, Math.floor((cap - ap.usd) / 0.001));
  if (process.env.APIFY_MAX_DAYS) budgetDays = Math.min(budgetDays, +process.env.APIFY_MAX_DAYS);
  console.log(`Apify：本月已用約 $${ap.usd.toFixed(2)}/${cap}，這次可查 ${budgetDays} 天`);
  if (budgetDays < 10) return;

  // 遠月份（Bright Data 補滿範圍之後到第 11 個月）只實查重點日：週四～週六出發，以及特休好時段的出發日
  const promo = ctx.promoToday;
  const startD = addDay(TODAY, (R.fillDays || 92) + 1), endD = addDay(TODAY, 330);
  const keyStarts = new Set(ctx.windowStarts || []);
  const jobs = [];
  for (const s of Object.values(store)) {
    if (s.o.code !== 'TPE') continue;
    s.rt.ap = s.rt.ap || {};
    for (let a = startD; a <= endD; a = addDay(a, 1)) {
      const wd = new Date(a + 'T00:00:00Z').getUTCDay();
      const isKey = wd === 4 || keyStarts.has(a);
      if (!isKey) continue;
      // 週四開始一次查 3 天（四五六），連假起點查 1 天
      const span = wd === 4 ? 3 : 1;
      const have = s.rt.ap[a]; const age = have ? daysBetween(have.at, TODAY) : 99;
      if (age < (promo ? 15 : 40)) continue;
      jobs.push({ s, a, span, score: (have ? age : 200) - daysBetween(TODAY, a) / 60 + Math.random() });
    }
  }
  jobs.sort((p, q) => q.score - p.score);
  const ROWS_PER_DAY = 7;
  const picked = [];
  for (const j of jobs) { if (budgetDays < j.span * ROWS_PER_DAY) break; budgetDays -= j.span * ROWS_PER_DAY; picked.push(j); }
  let k = 0; const t0 = Date.now();
  const worker = async () => {
    while (k < picked.length && Date.now() - t0 < 25 * 60e3) {
      const j = picked[k++]; const s = j.s;
      const input = {
        origin: s.o.g.split(',')[0], destination: s.d.g.split(',')[0],
        departureDate: j.a, returnDate: addDay(j.a, s.d.defLen - 1),
        calendarDays: j.span, calendarOnly: true, currency: 'TWD', market: 'TW', adults: 1, cabinClass: 'economy'
      };
      try {
        const r = await fetch(`https://api.apify.com/v2/acts/${ACTOR}/run-sync-get-dataset-items?timeout=280&token=${encodeURIComponent(TOKEN)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(320000)
        });
        if (!r.ok) { summary.log.push(`Apify ${r.status} ${(await r.text()).slice(0, 120)}`); if (r.status === 402 || r.status === 403) { k = picked.length; } continue; }
        const items = await r.json();
        let n = 0;
        for (const it of items) {
          const date = it.date || it.departureDate; const price = it.price;
          if (it.type !== 'calendar_day' || !date || price == null) continue;
          n++;
          const len = it.tripLengthDays || (it.returnDate ? daysBetween(date, it.returnDate) + 1 : null);
          if (!len) continue;
          const e = s.rt.ap[date] && s.rt.ap[date].at === TODAY ? s.rt.ap[date] : (s.rt.ap[date] = { at: TODAY, lens: {} });
          e.lens[len] = Math.round(price);
        }
        ap.days += n; ap.usd = +(ap.days * 0.001).toFixed(3);
        console.log(`Apify ${s.o.code}-${s.d.code} ${j.a} ${j.span} 天 → ${n} 筆`);
      } catch (e) { summary.log.push('Apify ' + e.message); }
    }
  };
  await Promise.all(Array.from({ length: 1 }, worker));
}
