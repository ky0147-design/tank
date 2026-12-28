// 用公开的决策记录逐物理帧复演，确认死亡对应的是在飞的旧弹还是本帧刚发射的新弹。
// 只有各物理坐标和击毁时刻都能对上时，才把复演用于归因。
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {Game} from '../src/engine.ts';
import {CONTEST_PROFILE} from '../src/rules.ts';
import {DecisionExecutor} from '../src/players/decision.ts';
const [name,...dirs]=process.argv.slice(2);
const rows=[];
function compact(t){return [t.id,Math.round(t.x),Math.round(t.y),Math.round(t.angle*180/Math.PI)%360,t.ammo,Math.round(t.cooldown*120)];}
for(const dir of dirs)for(const file of readdirSync(dir).filter(x=>x.endsWith('.ttr.json')).sort()){
 const replay=JSON.parse(readFileSync(dir+'/'+file,'utf8'));
 const inputs=JSON.parse(readFileSync(dir+'/'+file.replace('.ttr.','.decisions.'),'utf8')).decisions.sort((a,b)=>a.tick-b.tick);
 const {config,map}=replay;
 const seed=map.seed.toLowerCase();
 const ids=config.players.map(x=>x.botId);
 const g:any=new Game(config,seed);
 g.start();g.state='playing';g.tanks.forEach(t=>g.playerReady(t.id,CONTEST_PROFILE));g.drainEvents();
 const target=replay.events.filter(v=>v.event.type==='destroy').map(v=>[v.tick,v.event.id,v.event.owner]);
 const actual=[],results=[],frames=[];
 const log=new Map(replay.frames.filter(t=>t.state==='playing').map(t=>[t.tick,t]));
 const controls=new DecisionExecutor();
 let i=0,bad=0,checked=0,err=0;
 const births=new WeakMap();
 while(g.state==='playing'&&g.tick<=14500){
  const now=g.tick;
  const f=log.get(now);
  if(f){
   for(const t of g.tanks)if(t.alive){
    const old=f.tanks[t.id];checked++;
    const d=Math.hypot(t.x-old.x,t.y-old.y);
    if(d>1e-4||!old.alive)bad++;
    err=Math.max(d,err);
   }
  }
  if(now%8===0){
    const snap=g.snapshot();
    frames.push({tick:now,tanks:snap.tanks,bullets:g.bullets.map(b=>({...b,trail:[]})),kills:snap.match.kills,mines:snap.mines,powerups:snap.powerups});
    if(frames.length>34)frames.shift();
  }
  while(i<inputs.length&&inputs[i].tick<=now){
   const item=inputs[i++];
   controls.accept(item.id,item,item.tick);
  }
  for(const t of g.tanks)if(t.alive)g.submitDecision(t.id,{...g.controlStamp(),sequence:now+1,decision:controls.controls(t.id,now)});
  const shells=g.bullets;
  g.update(1/120);
  for(const b of shells)if(!births.has(b))births.set(b,{tick:now+1,state:g.tanks.map(compact)});
  for(const ev of g.drainEvents()){
    if(ev.type!=='destroy')continue;
    const m=g.tanks[ev.id];
    actual.push([g.tick,ev.id,ev.owner]);
    const shot=shells.filter(b=>b.dead&&b.owner===ev.owner&&Math.hypot(b.x-m.x,b.y-m.y)<31).sort((a,b)=>Math.hypot(a.x-m.x,a.y-m.y)-Math.hypot(b.x-m.x,b.y-m.y))[0];
    const birth=shot?births.get(shot):null;
    const cause=shot?.kind??(shot?'normal':'?');
    results.push({label:map.seed+'-'+ids[ev.id],config,map,id:ev.id,owner:ev.owner,tick:g.tick,frames:frames.slice(),moves:inputs.filter(d=>d.tick>=now-380&&d.tick<=now+70),age:shot?.age??0,bounces:shot?.bounces??0,kind:cause,birth});
  }
 }
 const match=JSON.stringify(target)===JSON.stringify(actual);
 console.log(seed,checked,'frames, errors',bad,'max',err.toFixed(3),'events',match);
 if(bad||!match){console.log('unmatched',target,actual);continue;}
 for(const info of results){
  rows.push(info);
  console.log(' ',info.label,info.tick,ids[info.owner],info.kind,info.age.toFixed(4),info.bounces,info.birth?.state.map(p=>p.join(',')).join(' | '));
 }
}
if(rows.length)writeFileSync('练习录像/'+name+'.json.gz',gzipSync(JSON.stringify(rows)));
console.log('verified deaths',rows.length);
