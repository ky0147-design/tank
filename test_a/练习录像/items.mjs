import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const [filter='contestant',...names]=process.argv.slice(2);
const pat=new RegExp(filter);
const tally={};
const val=(n,d=1)=>+(n/Math.max(d,1)).toFixed(2);
let n=0,t=0;
for(const src of names){
 const rows=JSON.parse(gunzipSync(readFileSync('练习录像/'+src+'.summary.gz')));
 for(const g of rows){
  for(const [i,p] of g.rec.entries())if(pat.test(g.ids[i])){n++;t+=p.dt/10;}
  for(const item of g.gameEvents)if(item.type==='pickup'&&pat.test(g.ids[item.id])){
    const {power,id,tick}=item;
    const bucket=tally[power]??={n:0,fire:0,shot:0,hit:0,death:0,self:0,kill:0,team:0,used:0,until:0,short:0,direct:0,close:0,elapsed:0,alive:0,blocked:0};
    bucket.n++;bucket.elapsed+=tick/120;
    const own=e=>e.id===id;
    const later=g.gameEvents.filter(e=>e.tick>=tick&&e.tick<tick+1200);
    const act=later.find(e=>own(e)&&e.type==='activate');
    if(act) {bucket.used++;bucket.until+=(act.tick-tick)/120}
    const stop=later.find(e=>own(e)&&e.type==='destroy');
    bucket.alive+=(Math.min(stop?.tick??1e6,g.tick,tick+1200)-tick)/120;
    const near=g.history.find(x=>x[0]>=tick);
    if(near&&near[1][id]){
      const me=near[1][id],d=Math.min(...near[1].map((p,j)=>p&&g.rec[j].team!==g.rec[id].team?Math.hypot(p[0]-me[0],p[1]-me[1]):1e6));
      if(d<140)bucket.close++;
    }
    const shots=later.filter(e=>own(e)&&e.type==='fire');
    const hit=later.filter(e=>e.owner===id&&e.type==='destroy'&&g.rec[e.id].team!==g.rec[id].team);
    if(shots.length>0)bucket.fire++;
    bucket.shot+=shots.length;
    bucket.hit+=+(hit.length>0);
    bucket.kill+=hit.length;
    bucket.short+=hit.filter(e=>e.age<.25).length;
    bucket.direct+=hit.filter(e=>e.tick<tick+600).length;
    bucket.blocked+=later.filter(e=>own(e)&&['shield','block'].includes(e.type)).length;
    if(stop) {bucket.death++;if(stop.owner===id)bucket.self++;else if(g.rec[stop.owner].team===g.rec[id].team)bucket.team++;}
  }
 }
}
console.log('names',filter,n,'seconds',val(t));
console.log('item n kill/death/self/ally kill<5s short fired shots/10s near used delay block alive');
for(const [item,v] of Object.entries(tally)) console.log(item,v.n,[v.kill,v.death,v.self,v.team].join('/'),v.direct,v.short,v.fire,val(v.shot*10,v.alive),v.close,v.used,val(v.until,v.used),v.blocked,val(v.alive,v.n));
