// 解析 Google 航班頁面裡每個航班的描述文字
const tm = (ap, h, m) => { h = +h; m = +m; if (/下午|晚上|傍晚/.test(ap) && h < 12) h += 12; if (/中午/.test(ap) && h < 11) h += 12; if (/凌晨|午夜|清晨|上午/.test(ap) && h === 12) h = 0; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
const RE = /^(?:來回總價 )?([\d,]+) 新台幣起。 搭乘(.+?)的(直達航班|航班，中途停留 (\d+) 次)。 星期., (\d+)月 (\d+) (\S*?)(\d+):(\d+) 於(.+?)出發，星期., (\d+)月 (\d+) (\S*?)(\d+):(\d+) 抵達(.+?)。 總交通時間：(?:(\d+) 小時)? ?(?:(\d+) 分鐘)?(.*)$/;
export function parseLabels(html, year) {
  const labs = [...new Set([...html.matchAll(/aria-label="([^"]{30,900})"/g)].map(m => m[1]).filter(l => l.includes('新台幣起')))];
  const out = [];
  for (const l of labs) {
    const m = l.match(RE); if (!m) continue;
    const [, p, al, , st, dM, dD, dAp, dH, dMin, from, aM, aD, aAp, aH, aMin, to, hh, mm, rest] = m;
    const via = [...(rest || '').matchAll(/於(.+?)的(.+?)停留 ([\d 小時分鐘]+)/g)].map(x => `${x[1]}（${x[3].replace(/ /g, '')}）`);
    out.push({
      p: +p.replace(/,/g, ''), al: al.replace(/、|和/g, '・'), st: st ? +st : 0,
      dd: `${p2(dM)}-${p2(dD)}`, dt: tm(dAp, dH, dMin), from,
      ad: `${p2(aM)}-${p2(aD)}`, at: tm(aAp, aH, aMin), to,
      du: (+(hh || 0)) * 60 + (+(mm || 0)), via
    });
  }
  return out;
}
const p2 = n => String(n).padStart(2, '0');
