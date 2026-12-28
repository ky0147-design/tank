// 在相同的观察序列上重新独立决策，区分轨迹误差和计算预算带来的分支变化。
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { ContestantBot } from '../src/bots/contestant.ts';
import { RULES } from '../src/rules.ts';
import { randomGenerator } from '../src/random.ts';
import { frameFor } from '../src/players/sight.ts';
import { observeWorld } from '../src/players/observation.ts';
import { validateDecision } from '../src/players/decision.ts';
import { PerformanceObserver } from 'node:perf_hooks';
const [src='crossQ,pairedS,vs2P,starC',n='3',stride='1']=process.argv.slice(2);
const rounds=Number(n);
const rows=src.split(',').flatMap(name=>JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.json.gz')).toString()).map(q=>({...q,name})));
const times=[],by={},slow=[];
const gc=[],detail=[];
const poolSizes=[];
const inspect=process.argv.includes('detail');
const invariant=process.argv.includes('audit');
const observer=new PerformanceObserver(v=>gc.push(...v.getEntries()));
if(inspect)observer.observe({entryTypes:['gc']});
let seq=0,slips=0,contact=0,changes=0,fires=0,plans=0,first=0,miss=0;
for(const [j,w] of rows.entries()){
 if(j%Number(stride))continue;
 const id=w.config.players.findIndex(q=>q.botId==='contestant');
 const frames=w.frames.filter(f=>f.tanks[id].alive).map(s=>frameFor({...s,state:'playing',match:{elapsed:s.tick/120,kills:s.kills,scores:s.tanks.map(t=>0)}},id));
 if(!frames.length)continue;
 seq++;
 const ref=[];
 for(let r=0;r<rounds;r++){
  const init={playerId:id,map:w.map,rules:RULES};
  const rng=randomGenerator(w.map.seed+':1:'+id),b:any=new ContestantBot();
  b.decide({tick:0,tickRate:120,input:{},observe:()=>observeWorld(init,frames[0],rng)});
  const old=b.driver.search;let state,phase={};
  b.driver.search=function(limit){
    const ts=performance.now();
    state=old.call(this,limit);
    phase.search=performance.now()-ts;
    return state;
  };
  if(inspect) for(const [obj,name] of [[b.route,'update'],[b.guns,'prepare'],[b.danger,'start'],[b.guns,'aim'],[b.driver,'init'],[b,'fireTime']]){
    const f=obj[name];
    obj[name]=function(...args){
     const t0=performance.now(),a=f.apply(this,args);
     phase[name]=performance.now()-t0;
     return a;
    };
  }
  let changed=false;
  for(const f of frames){
   state=null;phase={};
   const now=performance.now();
   const out=b.decide({tick:f.tick,tickRate:120,input:{},observe:()=>{
    const o=observeWorld(init,f,rng);
    phase.observe=performance.now()-now;return o;
   }});
   const dt=performance.now()-now;
   validateDecision(out);
   if(invariant&&state){
     let last=999,ptr=state;
     while(ptr.previous){
       if(ptr.end>=last||ptr.end<=ptr.previous.end)throw Error('invalid time ordering');
       if(ptr.slot>=0&&b.driver.pool[ptr.slot]!==ptr)throw Error('invalid state anchor');
       last=ptr.end;ptr=ptr.previous;
     }
     if(ptr.end!==0||ptr!==b.driver.root)throw Error('invalid state origin');
     if(state.death===0&&last>54)throw Error('excess horizon');
   }
   times.push(dt);
   const key=b.danger.guideId?'homing':!b.danger.active?'calm':b.danger.near<.32?'tight':'active';
   const row=by[key]??={n:0,sum:0,rare:0,cut:0,compared:0,diff:0,shots:0};
   row.n++;row.sum+=dt;
   const cut=dt>=4.28 && state&&state.end<54;
   if(cut){row.cut++;slips++;}
   if(dt>7) {row.rare++;slow.push([w.label,f.tick,+dt.toFixed(3),f.bullets.length]);detail.push({tag:w.label,tick:f.tick,t:now,dt,phase});}
   if(dt>10)miss++;
   const shot=out.segments.some(q=>q.fire);
   const cmd=out.segments.map(q=>[q.ticks,q.throttle,Math.round((q.steer||0)*1000),q.fire?'fire':'',q.use?'use':''].join(',')).join('/');
   if(!r)ref.push({cmd,shot});
   else {
    const i=frames.indexOf(f),base=ref[i];
    plans++;row.compared++;
    if(base.cmd!==cmd){
     row.diff++;changes++;
     if(shot!==base.shot) {row.shots++;fires++;}
     if(!changed){first++;changed=true;}
    }
   }
  }
  poolSizes.push(b.driver.pool.length);
  if(invariant&&b.driver.pool.some((p,k)=>p.slot!==undefined&&p.slot!==k))throw Error('invalid pool');
 }
}
times.sort((a,b)=>a-b);
console.log('clips',seq,'decisions',times.length,'repeat comparisons',plans,'changes',changes,'shoot changes',fires,'changed sequences',first,'possible partial',slips,'over10',miss,'pctiles',[.5,.9,.99,.999,1].map(q=>times[Math.floor((times.length-1)*q)].toFixed(3)));
for(const [key,m] of Object.entries(by))console.log(key,m.n,'avg',(m.sum/m.n).toFixed(3),'cut',m.cut,'diff',m.diff+'/'+m.compared,'shot',m.shots);
console.log('slow',slow.slice(0,6));
console.log('pool mean/max',Math.round(poolSizes.reduce((s,t)=>s+t,0)/poolSizes.length),Math.max(...poolSizes));
if(inspect)setImmediate(()=>setImmediate(()=>{
 console.log('GC',gc.length,gc.filter(e=>e.duration>5).length);
 for(const z of detail.slice(0,20)){
   const hits=gc.filter(e=>e.startTime+e.duration>=z.t&&e.startTime<=z.t+z.dt);
   console.log(z.tag,z.tick,'spent',z.dt.toFixed(2),'gc',hits.map(h=>h.duration.toFixed(2)).join(','),'steps',Object.entries(z.phase).filter(([k,v])=>v>.5).map(([k,v])=>k+'='+v.toFixed(2)).join('/'));
 }
 observer.disconnect();
}));
