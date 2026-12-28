import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const list=process.argv.slice(2);
const games=list.map(id=>JSON.parse(gunzipSync(readFileSync('练习录像/opening'+id+'.summary.gz'))));
const sum=xs=>xs.reduce((a,b)=>a+b,0);
const stats=games.map((a,i)=>{
 const slices=a.map(g=>{
  const me=g.me,s=g.rec[me],deaths=g.gameEvents.filter(e=>e.type==='destroy');
  const death=deaths.find(t=>t.id===me);
  const killer=g.ids[death?.owner];
  const who=g.gameEvents.find(e=>e.type==='fire');
  const u=g.gameEvents.find(e=>e.type==='fire'&&e.id===me);
  const incoming=g.gameEvents.find(e=>e.type==='fire'&&e.id!==me);
  return {seed:g.seed,initial:JSON.stringify([g.ids,g.me,g.history[0]]),k:s.k,d:s.d,own:s.self,pts:g.points,
   firstFall:+(deaths[0]?.id===me),firstKill:+(deaths[0]?.owner===me&&deaths[0]?.id!==me),advantage:s.k-s.d,
   quick:+(death?.kind==='normal'&&death.age<.4),opus:+(killer==='opus56'),boomerang:+(death?.b>0),shots:s.shots,
   firstFire:+(who?.id===me),timing:Math.round(((u?.tick??1740)-(incoming?.tick??1740))/12)/10,lived:s.dt*.1};
 });
 const vals=['k','d','own','pts','firstFall','firstKill','advantage','quick','opus','boomerang','shots','firstFire'];
 console.log(list[i],slices.length,vals.map(k=>k+'='+sum(slices.map(x=>x[k]))).join(' '),'alive',(sum(slices.map(t=>t.lived))/slices.length).toFixed(2));
 return slices;
});
for(let i=1;i<stats.length;i++){
 const rows=stats[i].filter((r,j)=>stats[0][j]?.initial===r.initial);
 if(rows.length!==stats[i].length)throw Error('initial states differed');
 for(const key of ['pts','k','d','advantage','firstFall']){
   const xs=rows.map((r,j)=>r[key]-stats[0][j][key]),n=xs.length,s=sum(xs);
   const h=1.96*Math.sqrt(sum(xs.map(x=>(x-s/n)**2))*n/(n-1));
   console.log(list[i],key,'delta',s,'+/-',h.toFixed(1),'up/down',xs.filter(x=>x>0).length,xs.filter(x=>x<0).length);
 }
}
