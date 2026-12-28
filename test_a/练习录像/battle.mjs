import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const [name,pattern='.',time='5',step='1']=process.argv.slice(2);
const load=JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.summary.gz')));
const deg=r=>Math.round(Math.atan2(Math.sin(r),Math.cos(r))*180/Math.PI);
const n=Math.round,mag=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const pos=a=>[n(a[0]),n(a[1])].join(',')+'∠'+deg(a[2]);
const f=a=>[Math.round(a[3]),Math.round(a[4]*100),a[5]||'',a[6]?'S':'',a[7]?'K':''].join('/');
for(const g of load)if(new RegExp(pattern).test(g.seed)){
 const id=g.me,z=g.gameEvents.filter(e=>e.type==='destroy'),end=(z.find(e=>e.id===id)??z.at(-1))?.tick??g.tick;
 console.log(g.seed,'|',id,g.ids.join(),z.map(e=>[e.id+'<-'+e.owner,e.tick,e.d,e.b,e.age].join(':')).join(' '));
 for(const [tick,all,nb,pu] of g.history){
  if(tick<end-120*(+time) || tick>end || tick%(+step*24))continue;
  const m=all[id];if(!m)continue;
  const j=all.map((v,i)=>i).filter(i=>i!==id && all[i]).sort((i,j)=>mag(m,all[i])-mag(m,all[j]))[0];
  const t=all[j];
  if(!t)continue;
  const angle=Math.atan2(t[1]-m[1],t[0]-m[0]);
  const shots=g.gameEvents.filter(e=>e.tick>=tick && e.tick<tick+24*step && e.type==='fire').map(e=>e.id+'*'+deg(e.pose[2])).join(' ');
  console.log((tick/120).toFixed(1),pos(m),f(m),deg(angle-m[2]),'|',n(mag(m,t)),'|',deg(angle+Math.PI-t[2]),j+'@'+pos(t),f(t),nb,shots);
 }
}
