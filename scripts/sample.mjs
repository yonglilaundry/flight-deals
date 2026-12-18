// 產生示意資料（只在還沒接上金鑰前使用；第一次真正查價會整個覆蓋）
import fs from 'fs';
const R=JSON.parse(fs.readFileSync('routes.json','utf8'));
let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const p2=n=>String(n).padStart(2,'0');
const TODAY='2026-12-18';
const add=(s,n)=>new Date(Date.parse(s+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
const base={TYO:13200,UKB:12800,TOY:14200,SPK:17500,FUK:11600,KMJ:11900,KOJ:12600,OKA:9200,SEL:10400,PUS:10100,HKG:6400,BKK:9600,SEA:31000,YVR:32500,LON:37000,AMS:35500,FRA:34500,PRG:33500,VIE:34200,ROM:33800,BNE:25500,SYD:27500,MEL:28500,AKL:31000};
const dur={TYO:200,UKB:170,TOY:185,SPK:240,FUK:135,KMJ:130,KOJ:120,OKA:85,SEL:150,PUS:135,HKG:110,BKK:235,SEA:690,YVR:715,LON:870,AMS:820,FRA:810,PRG:800,VIE:790,ROM:840,BNE:570,SYD:555,MEL:560,AKL:690};
const season=m=>({1:1.0,2:1.25,3:0.95,4:1.0,5:0.9,6:0.95,7:1.2,8:1.2,9:0.9,10:1.0,11:0.88,12:1.15})[m];
const asiaAl=['CI','BR','JX','IT'],longAl=['CI','BR','JX'],conn=['CX','TK','EK','KE','SQ'];
const fnum={CI:[100,180],BR:[100,200],JX:[800,860],IT:[200,290],CX:[400,470],TK:[24,90],EK:[360,390],KE:[690,700],SQ:[870,880]};
const fn=al=>{const [a,b]=fnum[al];return String(Math.floor(a+rnd()*(b-a)))};
const hh=()=>`${p2(6+Math.floor(rnd()*16))}:${p2(Math.floor(rnd()*12)*5)}`;
const sum={updated:new Date('2026-12-18T05:23:00+08:00').toISOString(),sample:true,sources:['sample'],routes:{},log:[]};
fs.mkdirSync('data/r',{recursive:true});
for(const d of R.dests)for(const o of R.origins){
 if(!(d.from==='all'||d.from===o.code))continue;
 const key=`${o.code}-${d.code}`;const long=d.from==='TPE';
 const sparse=o.code==='TPE'?0.08:o.code==='KHH'?0.35:0.65;
 const out={},inn={},rt={},live={},hist={};
 const ow=(day,dirIn)=>{
   const dt=new Date(day+'T00:00:00Z');const w=dt.getUTCDay();const m=dt.getUTCMonth()+1;
   const list=[];const als=long?[...longAl,...conn]:asiaAl;
   for(const al of als){ if(rnd()<0.45)continue;
     const tr=long&&conn.includes(al)?1:(o.code!=='TPE'&&!long&&rnd()<0.2?1:0);
     let p=base[d.code]*0.58*season(m)*(w===5||w===0?1.12:1)*(0.85+rnd()*0.35)*(al==='IT'?0.72:al==='CI'?1.04:1)*(tr?0.82:1)*(o.code==='TPE'?1:1.08);
     list.push({p:Math.round(p/10)*10,al,fn:fn(al),dt:`${day}T${hh()}:00+08:00`,du:dur[d.code]+(tr?240+Math.floor(rnd()*300):0),tr,rdt:'',rdu:0,rtr:null,at:add(TODAY,-Math.floor(rnd()*3))});
   }
   list.sort((a,b)=>a.p-b.p);const keep=[];const ad=t=>t&&!keep.includes(t)&&keep.push(t);
   ad(list[0]);ad(list.find(t=>t.tr===0));ad(list.find(t=>t.al==='CI'));return keep;
 };
 for(let i=1;i<365;i++){const day=add(TODAY,i);
   if(rnd()>sparse){const l=ow(day);if(l.length)out[day]=l}
   if(rnd()>sparse){const l=ow(day,1);if(l.length)inn[day]=l}
   if(o.code==='TPE'&&rnd()<0.25){const len=3+Math.floor(rnd()*7);const ret=add(day,len-1);
     const a=out[day]?.[0];if(a){const t={...a,p:Math.round(a.p*1.55/10)*10,rdt:`${ret}T${hh()}:00+08:00`,rdu:a.du,rtr:a.tr};rt[day+'|'+ret]=[t]}}
   if(out[day]){hist[day]=[];let p=out[day][0].p*(1.1+rnd()*0.1);for(let k=14;k>=0;k--){p=p*(0.97+rnd()*0.05);hist[day].push([add(TODAY,-k),Math.round(p/10)*10])}hist[day][hist[day].length-1][1]=out[day][0].p}
 }
 // 即時價示意：幾個特休時段
 if(o.code==='TPE')for(const [a,b] of [['2027-04-03','2027-04-11'],['2027-09-25','2027-09-28'],['2027-10-09','2027-10-12'],['2027-12-24','2028-01-02']]){
   if(rnd()<0.5)continue;const len=(Date.parse(b)-Date.parse(a))/864e5+1;if(long?len<7:len>6)continue;
   const p=Math.round(base[d.code]*season(+a.slice(5,7))*(0.9+rnd()*0.2)/10)*10;
   const mk=(al,pp,tr)=>({p:pp,du:dur[d.code]+(tr?300:0),tr,al,fl:tr?[{al:'國泰航空',fn:'CX '+fn('CX'),from:'TPE',dt:`${a} 07:40`,to:'HKG',at:`${a} 09:35`,du:115,pl:'Airbus A350'},{al:'國泰航空',fn:'CX '+fn('CX'),from:'HKG',dt:`${a} 12:05`,to:d.g.split(',')[0],at:`${a} 19:30`,du:dur[d.code]-60,pl:'Boeing 777'}]:[{al:al==='CI'?'中華航空':'長榮航空',fn:al+' '+fn(al),from:'TPE',dt:`${a} 08:50`,to:d.g.split(',')[0],at:`${a} 13:10`,du:dur[d.code],pl:'Airbus A350'}]});
   live[a+'|'+b]={at:'2026-12-17',best:long?mk('CX',Math.round(p*0.85/10)*10,1):mk('BR',p,0),direct:mk('BR',p,0),ci:mk('CI',Math.round(p*1.06/10)*10,0),typical:[Math.round(p*0.95),Math.round(p*1.3)]};
 }
 fs.writeFileSync(`data/r/${key}.json`,JSON.stringify({o:o.code,d:d.code,updated:sum.updated,out,in:inn,rt,live,hist}));
 const sm={};
 for(let i=0;i<13;i++){const dd=new Date(Date.UTC(2026,11+i,1));const m=`${dd.getUTCFullYear()}-${p2(dd.getUTCMonth()+1)}`;
   const mn=(obj,f=()=>true)=>{const v=Object.entries(obj).filter(([k])=>k.startsWith(m)).flatMap(([,l])=>l).filter(f).map(t=>t.p);return v.length?Math.min(...v):null};
   const est=f=>{const a=mn(out,f),b=mn(inn,f);return a&&b?a+b:null};
   const pick=(...v)=>{const x=v.filter(Boolean);return x.length?Math.min(...x):null};
   sm[m]={all:pick(mn(rt),est()),ci:pick(mn(rt,t=>t.al==='CI'),est(t=>t.al==='CI')),direct:pick(mn(rt,t=>t.tr===0),est(t=>t.tr===0))};}
 sum.routes[key]=sm;
}
fs.writeFileSync('data/summary.json',JSON.stringify(sum));
console.log('ok',Object.keys(sum.routes).length);
