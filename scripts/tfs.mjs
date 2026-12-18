// 組 Google 航班搜尋網址的 tfs 參數（protobuf 編碼）
const varint = n => { const b = []; while (n > 127) { b.push((n & 127) | 128); n >>>= 7; } b.push(n); return b; };
const key = (f, w) => varint((f << 3) | w);
const str = (f, s) => { const d = [...Buffer.from(s, 'utf8')]; return [...key(f, 2), ...varint(d.length), ...d]; };
const msg = (f, bytes) => [...key(f, 2), ...varint(bytes.length), ...bytes];
const en = (f, v) => [...key(f, 0), ...varint(v)];
const arr = x => Array.isArray(x) ? x : String(x).split(',');
const leg = (date, from, to) => [...str(2, date), ...arr(from).flatMap(a => msg(13, str(2, a))), ...arr(to).flatMap(a => msg(14, str(2, a)))];
export function tfs({ from, to, dep, ret, adults = 1, maxStops = null }) {
  const legs = [leg(dep, from, to)]; if (ret) legs.push(leg(ret, to, from));
  let b = [];
  for (const l of legs) b.push(...msg(3, maxStops == null ? l : [...l, ...en(5, maxStops)]));
  b.push(...msg(8, Array(adults).fill(1)));   // 乘客：成人
  b.push(...en(9, 1));                          // 艙等：經濟艙
  b.push(...en(19, ret ? 1 : 2));               // 1 來回、2 單程
  return Buffer.from(b).toString('base64');
}
export const flightsUrl = (o) => `https://www.google.com/travel/flights/search?tfs=${encodeURIComponent(tfs(o))}&curr=TWD&hl=zh-TW&gl=tw`;
