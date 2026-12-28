import {gunzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
const summaries=[];
for (const source of process.argv.slice(2)){
 const games=JSON.parse(gunzipSync(readFileSync('练习录像/'+source+'.summary.gz')));
 const tally={};
 const res=[];
 for(const g of games) {
  const c=g.me, opp=1-c, m=g.rec[c],e=g.rec[opp], all=g.history[0][1];
  const dx=all[opp][0]-all[c][0], dy=all[opp][1]-all[c][1],d=Math.hypot(dx,dy);
  const phi=Math.atan2(dy,dx);
  const state=(q,a)=>Math.max(q[4],(Math.abs(Math.atan2(Math.sin(q[2]-a),Math.cos(q[2]-a)))-.15)/3.9);
  const us=state(all[c],phi),them=state(all[opp],phi+Math.PI);
  const first=id=>g.gameEvents.find(t=>t.type==='fire'&&t.id===id)?.tick??1e5;
  const firstShot=first(c)-first(opp);
  const keys=['all',g.ids[opp],d<60?'a<60':d<80?'b<80':'c>80',us<them-.06?'ahead':us>them+.06?'behind':'equal',firstShot< -4?'fast':firstShot>4?'slow':'same'];
  const weight=m.k+2*m.w-e.k-2*e.w;
  res.push({tag:g.seed,weight});
  for(const k of keys){
    const r=tally[k]??={n:0,pts:0,w:0,l:0,k:0,d:0,trade:0,self:0,moves:0,fires:0,time:0};
    r.n++;r.pts+=weight;r.w+=m.w;r.l+=e.w;r.k+=m.k;r.d+=m.d;r.trade+=+(m.d&&e.d);r.self+=m.self;r.fires+=m.shots;r.time+=(g.tick-480)/120;
  }
 }
 summaries.push({source,res});
 console.log(source,'start n diff w/l k/d trade own shots');
 for(const k of Object.keys(tally).sort()){
  const z=tally[k];
  console.log(k,z.n,z.pts,z.w+'/'+z.l,z.k+'/'+z.d,z.trade,z.self,z.fires);
 }
}
for(const [i,{source,res}] of summaries.entries())if(i){
 const other=summaries[0].res;
 const arr=res.flatMap((r,j)=>r.tag===other[j]?.tag?[r.weight-other[j].weight]:[]);
 const n=arr.length,m=arr.reduce((a,b)=>a+b,0)/n;
 const ci=1.96*Math.sqrt(arr.reduce((a,b)=>a+(b-m)**2,0)/n/(n-1));
 console.log(source,'vs',summaries[0].source,n,'up/down',arr.filter(x=>x>0).length,arr.filter(x=>x<0).length,'mean diff diff',m.toFixed(3),'+/-',ci.toFixed(3));
}
