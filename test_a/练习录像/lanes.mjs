import {generateMap} from '../src/engine.ts';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const names=process.argv.slice(2),samples=[];
const more=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const round=x=>+x.toFixed(2);
const ci=a=>{
 const mu=a.reduce((s,x)=>s+x,0)/a.length;
 const u=Math.sqrt(a.reduce((s,x)=>s+(x-mu)**2,0)/a.length/Math.max(1,a.length-1))*1.96;
 return [round(mu),round(mu-u),round(mu+u)].join('/');
};
for(const sources of names){
 const rows=[];
 for(const name of sources.split(',')){
  const read=key=>JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.'+key+'.gz')));
  const maps=new Map(read('json').map(s=>[s.map.seed,s.map]));
  for(const g of read('summary')){
   const m=g.me,s=g.rec[m],original=maps.get(g.seed),map=generateMap('wide','balanced',g.seed);
   if(original&&JSON.stringify(original.cells)!==JSON.stringify(map.cells))throw Error('wrong map '+name+' '+g.seed);
   const ally=g.rec.filter(t=>s.team===t.team&&t!==s);
   const opp=g.rec.filter(t=>s.team!==t.team);
   const r={seed:g.seed,team:g.ids.join('+'),pts:g.points,win:s.w,kill:s.k,death:s.d,own:s.self,opp:opp.reduce((x,y)=>x+y.k,0)+(opp[0].w?2:0),allyk:ally.reduce((x,y)=>x+y.k,0),allyd:ally.reduce((x,y)=>x+y.d,0),first:+(g.gameEvents.find(e=>e.type==='destroy')?.id===m),time:s.dt/10,shots:s.shots,armor:s.items.filter(i=>['aegis','magnet','shield','camo'].includes(i)).length,close:0,open:0,narrow:0,wall:0,missing:+!map};
   if(map)for(const [tick,all] of g.history) {
     const a=all[m];
     if(!a||a[6]||a[7])continue;
     const e=all.filter((o,i)=>o&&g.rec[i].team!==s.team);
     if(e.length<2||e.every(b=>more(a,b)>=235))continue;
     const walls=map.cells[Math.floor(a[1]/64)*map.cols+Math.floor(a[0]/64)].walls.filter(Boolean).length;
     r.close++;r.open+=+(walls===0);r.narrow+=+(walls>=2);r.wall+=walls;
   }
   rows.push(r);
  }
 }
 const n=rows.length;
 const sum=k=>rows.reduce((a,t)=>a+t[k],0);
 console.log(sources,n,'pts/opp',sum('pts'),sum('opp'),'mean/lo/hi',ci(rows.map(t=>t.pts)),'win',sum('win'),'individual k/d/own',sum('kill'),sum('death'),sum('own'),'ally k/d',sum('allyk'),sum('allyd'),'firstfall',sum('first'),'t',round(sum('time')/n),'fired',sum('shots'),'defenses',sum('armor'),'missing',sum('missing'),'close',sum('close'),'narrow/open%',...['narrow','open'].map(k=>round(sum(k)*100/Math.max(1,sum('close')))));
 samples.push(rows);
}
for(let i=1;i<samples.length;i++){
 const key=x=>x.seed+'/'+x.team;
 const base=new Map(samples[0].map(x=>[key(x),x]));
 const paired=samples[i].filter(x=>base.has(key(x)));
 if(!paired.length)continue;
 const d=paired.map(x=>x.pts-base.get(key(x)).pts);
 console.log('relative to first',names[i],paired.length,'up/down/flat',d.filter(x=>x>0).length,d.filter(x=>x<0).length,d.filter(x=>!x).length,'changes',ci(d));
}
