// 同进程对练。复用静态地图，保留最后约两秒观察和控制作死亡回放。积分和限时另用 ./contest 复核。
import { Game } from '../src/engine.ts';
import { RULES, CONTEST_PROFILE } from '../src/rules.ts';
import { DecisionExecutor, validateDecision } from '../src/players/decision.ts';
import { frameFor } from '../src/players/sight.ts';
import { randomGenerator } from '../src/random.ts';
import { createBot } from '../src/bots/index.ts';
import { freezeTree } from '../src/bots/context.ts';
import { cellAt, findPath, lineOfSight, predictShot } from '../src/queries.ts';
import { soleSurvivor } from '../src/scoring.ts';
import { gzipSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const [mode='vs',list='opus56',count='3',seed='tour',save='',start='0']=process.argv.slice(2);
const rounds=+count;
const lineups=list.split('/').map(s=>s.split(','));
const sides={vs:[0,1],'2v2':[0,0,1,1],'1v3':[0,1,1,1],'3v1':[0,0,0,1]};
const total=new Map(), recap=[],stock=[];
const now=performance.now();
function diff(a,b){return Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))}
function dist(a,b){return Math.hypot(a.x-b.x,a.y-b.y)}
function r(a,n=1){return +a.toFixed(n);}
function pose(t){return [r(t.x),r(t.y),r(t.angle,3),t.ammo,r(t.cooldown,2),t.power,t.shield,(t.magnet||t.aegis||t.camo?.left||0)>0]}
function sample(index){
 const lineup=lineups[index%lineups.length], names=['contestant',...lineup];
 const n=names.length;
 const order=Array.from({length:n},(_,i)=>(i+n-(Math.floor(index/lineups.length)%n))%n);
 const config={size:'wide',density:'balanced',target:0,contest:true,powerups:true,players:order.map(j=>({kind:'bot',botId:names[j]})),teams:order.map(j=>sides[mode]?.[j]??j)};
 const game=new Game(config,seed+':'+index);
 const map=freezeTree(structuredClone(game.map));
 const me=order.indexOf(0);
 const ids=order.map(j=>names[j]);
 const team=game.tanks[me].team;
 const controls=new DecisionExecutor();
 const random=order.map((j,i)=>randomGenerator(map.seed+':1:'+i));
 const bots=ids.map(b=>createBot(b));
 const rec=ids.map((id,i)=>({name:id,team:config.teams[i],n:1,k:0,d:0,w:0,dt:0,shots:0,short:0,empty:0,still:0,dist:0,close:0,armed:0,aim:0,him:0,self:0,early:0,react:0,mean:0,longest:0,miss:0,items:[]}));
 const queries={cellAt:(x,y)=>cellAt(map,x,y),findPath:(x,y)=>findPath(map,x,y),lineOfSight:(a,b)=>lineOfSight(a,b,map)};
 const gameEvents=[],frames=[],moves=[],myMoves=[],history=[];
 const births=new WeakMap();
 const tickAt=performance.now();
 const point=mode==='contact';
 const lab=mode==='encounter'||point;
 if(mode==='skirmish' || mode==='rush' || mode==='draw'||lab){
  const a=game.tanks[0],b=game.tanks[1],rng=randomGenerator(seed+'lab'+index);
  const size=mode==='draw'? .1:mode==='rush'?.55:point?[.12,.24,.37,.55][(index>>1)%4]:lab?[.15,.4,.72,1.27][(index>>1)%4]:2;
  for(let it=0;it<2000;it++){
   const phi=rng()*2*Math.PI;
   const d=mode==='draw'?55+52*rng():point?45+19*rng():lab?51+65*rng():70+100*rng();
   a.x=rng()*(map.width-50)+25;a.y=rng()*(map.height-50)+25;
   b.x=a.x+d*Math.cos(phi);b.y=a.y+d*Math.sin(phi);
   a.angle=phi+(rng()-.5)*size*2;b.angle=phi+Math.PI+(rng()-.5)*size*2;
   if(b.x<25||b.x>map.width-25||b.y<25||b.y>map.height-25||!game.canPlaceTank(a)||!game.canPlaceTank(b))continue;
   if(lineOfSight(a,b,game.map))break;
  }
  if(mode==='draw')a.cooldown=b.cooldown=0;
  else {a.cooldown=.24*rng();b.cooldown=.24*rng();}
  if(lab){
    for(const t of [a,b]){if(rng()<.46)t.cooldown=0;t.ammo=2+Math.floor(rng()*7)}
    if(point){a.cooldown=b.cooldown=0;a.ammo=b.ammo=1+Math.floor(9*rng());}
  }
  game.tick=lab?480:500;game.elapsed=game.tick/120;
 }
 game.start();game.state='playing';
 game.tanks.forEach(t=>game.playerReady(t.id,CONTEST_PROFILE));
 game.drainEvents();
 let lastNew=0;
 while(game.state==='playing' && (lab?game.tick<(point?620:800):(!(mode==='skirmish'||mode==='rush'||mode==='draw') || game.tick<1700))){
  const tick=game.tick;let raw;
  if(save && tick%12===0){
   raw=freezeTree(game.snapshot());
   frames.push({tick,tanks:raw.tanks,bullets:game.bullets.map(b=>({...b,trail:[]})),mines:raw.mines,powerups:raw.powerups,kills:raw.match.kills});
   if(frames.length>23)frames.shift();
   if(tick%24===0)history.push([tick,game.tanks.map(t=>t.alive?pose(t):null),game.bullets.length,game.powerups.map(p=>[p.type,p.x,p.y])]);
  }
  for(const t of game.tanks) if(t.alive) {
    const i=t.id,s=rec[i];
    if(tick%12===0){
     const other=game.tanks.filter(z=>z.team!==t.team && z.alive).sort((x,y)=>dist(t,x)-dist(t,y))[0];
     if(other){
      const d=dist(t,other);s.dt++;s.dist+=d;
      if(!t.ammo)s.empty++;
      if(Math.hypot(t.vx,t.vy)<6)s.still++;
      if(d<130) {
       s.close++;
       if(!t.cooldown&&t.ammo>0)s.armed++;
       const a=Math.atan2(other.y-t.y,other.x-t.x);
       if(diff(t.angle,a)<.32)s.aim++;
       if(diff(other.angle,a+Math.PI)<.32)s.him++;
      }
     }
    }
    if(controls.due(i,tick)){
      raw??=freezeTree(game.snapshot());
      const f=frameFor(raw,i);
      const self=f.tanks[i];
      const obs=Object.freeze({...queries,map,rules:RULES,self,tanks:f.tanks,bullets:f.bullets,mines:f.mines,powerups:f.powerups,match:f.match,
        enemies:f.tanks.filter(o=>o.alive && o.team!==self.team),random:random[i],
        predictShot:(angle,maxBounces=0)=>predictShot(self,angle,maxBounces,{map,tanks:f.tanks})});
      const start=performance.now();
      const result=bots[i].decide(Object.freeze({tick,tickRate:120,input:{},observe:()=>obs}));
      const dur=performance.now()-start;
      if(i===me){
        s.react++;s.mean+=dur;s.longest=Math.max(s.longest,dur);
        if(dur>8)s.miss++;
      }
      const decision=validateDecision(result);
      controls.accept(i,decision,tick);
      if(save){
       moves.push({id:i,tick,segments:decision.segments});
       if(i===me)myMoves.push([tick,decision.segments]);
      }
    }
    game.submitDecision(i,{...game.controlStamp(),sequence:tick+1,decision:controls.controls(i,tick)});
  }
  if(save && tick%120===0){while(moves.length && moves[0].tick<tick-390)moves.shift()}
  const shells=game.bullets;
  game.update(1/120);
  const events=game.drainEvents();
  for(const {type,id,owner,power} of events as any[]) {
   const tank=game.tanks[id], shooter=game.tanks[owner];
   if(type==='fire'){
      rec[id].shots++;
      const other=game.tanks.filter(t=>t.alive&&t.team!==tank.team).sort((a,b)=>dist(a,tank)-dist(b,tank))[0];
      if(other && dist(other,tank)<125)rec[id].short++;
      if(save)gameEvents.push({tick,type,id,pose:pose(tank),target:other?pose(other):null});
   }
   if(type==='destroy'){
     rec[id].d++;if(owner===id)rec[id].self++;
     const b=shells.find(b=>b.dead && b.owner===owner && dist(b,tank)<30);
     const info={tick:game.tick,id,owner,kind:b?.kind??(b?'normal':'?'),d:r(dist(tank,shooter)),b:b?.bounces,age:r(b?.age??0,3),m:pose(tank),o:pose(shooter),birth:b&&births.get(b)};
     gameEvents.push({type,...info});
     if((b?.age??1)<.35)rec[id].early++;
     if(save&&!lab)stock.push({label:map.seed+'-'+ids[id],config,map,id,owner,tick:game.tick,frames:frames.slice(),moves:moves.slice(),age:info.age,bounces:info.b??0,kind:info.kind});
   }
   if(type==='pickup'){rec[id].items.push(power);}
   if(['activate','pickup','shield','block','charge'].includes(type))gameEvents.push({tick,type,id,power});
  }
  for(const b of game.bullets) if(!births.has(b)){
    const t=game.tanks[b.owner];
    births.set(b,[tick,b.owner,pose(t),...game.tanks.filter(o=>o.alive && o.team!==t.team).map(o=>[o.id,...pose(o)])]);
  }
 }
 const won=soleSurvivor(game.tanks);
 let kills=0;
 for(const [i,s] of rec.entries()) {
   s.k=game.kills[i]; s.w=+(won===s.team);if(s.team===team)kills+=s.k;
   const old=total.get(s.name)??{};
   for(const [k,v] of Object.entries(s))if(typeof v==='number')old[k]=k==='longest'?Math.max(old[k]||0,v):(old[k]||0)+v;
   total.set(s.name,old);
 }
 const points=kills+(won===team?2:0);
 const summary={seed:map.seed,ids,me,rec,gameEvents,history,myMoves,points,won,tick:game.tick};
 recap.push(summary);
 const events=gameEvents.filter(e=>e.type==='destroy').map(e=>ids[e.owner].slice(0,5)+'>'+ids[e.id].slice(0,5)+'@'+r(e.tick/120)+'('+e.kind[0]+(e.b??'')+'/'+r(e.age,2)+'/'+e.d+')').join(' ');
 const s=rec[me];
 console.log(map.seed,points+'pts',ids.map(n=>n.slice(0,6)).join('/'),r(game.elapsed)+'s',s.shots+'shots',s.items.join(','),events,'|',r((performance.now()-tickAt)/1e3)+'s wall');
 if(save && (!lab || index%40===39 || index===+start+rounds-1)) {
   writeFileSync('练习录像/'+save+'.summary.gz',gzipSync(JSON.stringify(recap)));
   if(!lab)writeFileSync('练习录像/'+save+'.json.gz',gzipSync(JSON.stringify(stock)));
 }
}
for(let i=+start;i<+start+rounds;i++)sample(i);
for(const [name,s] of total) console.log(name,s.n,'avg',r((s.k+2*s.w)/s.n,2),'k/d/w/self/quick',s.k,s.d,s.w,s.self,s.early,
 'alive',r(s.dt/s.n*.1),'dist',r(s.dist/s.dt),'shot/10',r(s.shots*100/s.dt),'empty/still/close/ready/aim/opp',[s.empty,s.still,s.close,s.armed,s.aim,s.him].map((v,i)=>r(v*100/(i<3?s.dt:s.close),0)).join('/'),s.react?'cpu '+[r(s.mean/s.react,3),r(s.longest,2),s.miss].join('/'):'');
console.log('pts',recap.reduce((n,s)=>s.points+n,0),rounds,'wall',r((performance.now()-now)/1000));
