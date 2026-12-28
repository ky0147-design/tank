// 对照静止或同样的机动靶，分别测试道具的射击效果和躲避效果。
import {Game} from '../src/engine.ts';
import {randomGenerator} from '../src/random.ts';
import {Arena,ContestantBot} from '../src/bots/contestant.ts';
import {CONTEST_PROFILE} from '../src/rules.ts';
import {DecisionExecutor} from '../src/players/decision.ts';
import {lineOfSight,firstWall} from '../src/queries.ts';
import {sweepTank} from '../src/geometry.ts';
const [mode='avoid',types='rail,laser',count='20',seed='set',extra='']=process.argv.slice(2);
const defence=mode.startsWith('avoid'), mobile=mode.includes('move');
const fmt=n=>+n.toFixed(2);
// 听见蓄力后，靶车一次选择两个动作，尽量走到光束以外。以实际引擎结算。
function evade(terrain,t,ch,frames){
 const initial={x:t.x,y:t.y,angle:t.angle,c:Math.cos(t.angle),s:Math.sin(t.angle)};
 const span=Math.floor(frames/2);
 const choices=[];
 for(const steer of [-1,0,1])for(const throttle of [1,-1,0])choices.push({steer,throttle});
 let winner,top=-Infinity;
 function drive(p,move,n){
  const q={...p};
  while(n>=4){terrain.advance(q,move.steer,move.throttle);n-=4}
  while(n-->0)terrain.advance(q,move.steer,move.throttle,.25);
  return q;
 }
 for(const u of choices){
  const mid=drive(initial,u,span);
  for(const v of choices){
   const p=drive(mid,v,frames-span);
   let val=90;
   for(let i=1;i<ch.path.length;i++){
    const a=ch.path[i-1],b=ch.path[i],dx=b.x-a.x,dy=b.y-a.y;
    const r=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));
    let dis=Math.hypot(p.x-a.x-r*dx,p.y-a.y-r*dy);
    if(sweepTank(a.x,a.y,dx,dy,p,ch.radius)!==null)dis-=120;
    val=Math.min(val,dis);
   }
   if(val>top){winner={u,v,span};top=val;}
  }
 }
 return winner;
}
function sample(kind,i,score) {
 const cfg={size:'wide',density:'balanced',target:0,contest:true,powerups:false,players:[{kind:'human'},{kind:'human'}],teams:[0,1]};
 const name=seed+':'+i;
 const rng=randomGenerator(name);
 const game:any=new Game(cfg as any,name);
 game.start();game.state='playing';game.tick=340;game.elapsed=340/120;
 for(const t of game.tanks) game.playerReady(t.id,CONTEST_PROFILE);
 const me=game.tanks[i%2],other=game.tanks[1-i%2];
 const a=defence?other:me,b=defence?me:other;
 const rail=kind==='rail',beam=rail||kind==='laser';
 let d,heading;
 let positioned=false;
 for(let j=0;j<1600;j++){
   heading=rng()*2*Math.PI;
   d=rail?120+840*rng():beam?90+270*rng():100+140*rng();
   a.x=rng()*(game.map.width-50)+25;a.y=rng()*(game.map.height-50)+25;
   b.x=a.x+Math.cos(heading)*d;b.y=a.y+Math.sin(heading)*d;
   a.angle=heading+(defence?0:(rng()-.5)*Math.PI*1.4);b.angle=rng()*Math.PI*2;
   if(b.x<26||b.x>game.map.width-26||b.y<26||b.y>game.map.height-26||!game.canPlaceTank(b)||!game.canPlaceTank(a))continue;
   if(!rail&&firstWall(game.map,a.x,a.y,b.x-a.x,b.y-a.y))continue;
   positioned=true;break;
 }
 if(!positioned)return;
 a.cooldown=b.cooldown=0;
 if(kind!=='normal'){
  a.power=kind;a.powerTime=12;a.powerShots=kind==='mine'?3:['rapid','scatter'].includes(kind)?0:1;
 }
 if(extra && extra!=='verbose')b.kit={type:extra,left:5};
 const bot:any=new ContestantBot(),control=new DecisionExecutor();
 const first=game.tick;
 const dur=defence?(beam?70:kind==='homing'?530:kind==='frag'?447:200):(beam?325:455);
 const avoid=defence && beam;
 const results={fired:false,used:false,hit:false,lost:false,blocked:false,pointed:false,burst:false,manual:false,charge:-1,potential:false,age:0};
 const turn=(rng()-.5)*2;
 let action=null;
 const terrain=mode.includes('evade')?new Arena(game.map):null;
 let peak=0;
 while(game.state==='playing'&&me.alive&&other.alive&&game.tick-first<dur) {
   const tick=game.tick,age=tick-first;
   if(control.due(me.id,tick)){
     const obs=game.getBotContext(me);
     const start=performance.now();
     const act=bot.decide({tick,tickRate:120,input:{},observe:()=>obs});
     const elapsed=performance.now()-start;peak=Math.max(peak,elapsed);
     score.calls++;score.time+=elapsed;
     control.accept(me.id,act,tick);
   }
   const ctrl=control.controls(me.id,tick);
   if((kind==="frag"&&results.fired&&!game.bullets.some(b=>b.kind==="frag"))||defence||results.fired && !beam && !['mine','frag','scatter','rapid'].includes(kind))ctrl.fire=false;
   const move={throttle:mobile?1:0,steer:mobile?turn:0,fire:defence&&age===0,use:false};
   if(terrain&&a.charging&&age>=results.charge+3){
    if(!action)action={...evade(terrain,b,a.charging,Math.round(a.charging.left*120)-(a.id<b.id?1:0)),start:age};
    Object.assign(move,age-action.start<action.span?action.u:action.v);
   }
   for(const tank of [me,other])game.submitDecision(tank.id,{...game.controlStamp(),sequence:tick+1,decision:tank===me?ctrl:move});
   game.update(1/120);
   for(const event of game.drainEvents()) {
     const {type,id}=event;
     if(type==='charge') {
       results.charge=age;
       const ray=a.charging;
       if(extra==='verbose'&&!defence){
         const shots=[];
         for(let j=-12;j<=12;j++){
           const q=game.traceLaser(ray.path[0],a.angle+j/1000);
           shots.push(q.points.slice(1).some((p,z)=>z>0&&sweepTank(q.points[z].x,q.points[z].y,p.x-q.points[z].x,p.y-q.points[z].y,a,ray.radius)!==null)?'X':'.');
         }
         const selfHit=ray.path.slice(1).findIndex((p,z)=>z>0&&sweepTank(ray.path[z].x,ray.path[z].y,p.x-ray.path[z].x,p.y-ray.path[z].y,a,ray.radius)!==null);
         const rates=shots.map((_,j)=>bot.guns.rate(a.x,a.y,a.angle,(j-12)/1000,0)<-1000?'X':'.');
         const old=bot.guns.me;bot.guns.me=a;
         const same=shots.map((_,j)=>bot.guns.rate(a.x,a.y,a.angle,(j-12)/1000,0)<-1000?'X':'.');
         bot.guns.me=old;
         console.log('self-test',i,a.id,'age',age,'diff',fmt((ray.angle-a.angle)*1000),shots.join(''),rates.join(''),same.join(''),'bounce',selfHit,fmt(a.x),fmt(a.y),fmt(a.angle));
         if(selfHit>=0){
           const center=Math.round((ray.angle-a.angle)*100000);
           let line='';
           for(let j=center-60;j<=center+60;j++){
             const q=game.traceLaser(ray.path[0],a.angle+j*.00001);
             line+=q.points.slice(1).some((p,z)=>z>0&&sweepTank(q.points[z].x,q.points[z].y,p.x-q.points[z].x,p.y-q.points[z].y,a,ray.radius)!==null)?'X':'.';
           }
           console.log('local',center,'+/-60',line,ray.path.map(t=>[fmt(t.x),fmt(t.y)]));
         }
       }
       results.pointed=!!ray?.path.slice(1).some((q,j)=>{
         const p=ray.path[j];return sweepTank(p.x,p.y,q.x-p.x,q.y-p.y,b,ray.radius)!==null;
       });
     }
     if(type==="fire") {results.fired=true;results.since=age;} if(type==="blast"&&kind==="frag"){results.burst=true;results.manual=age-results.since<355;}
     if(type==='activate')results.used=true;
     if(type==='shield'||type==='block')results.blocked=true;
     if(type==='destroy'){
       results.hit=!b.alive;results.lost=!a.alive;results.age=age;
     }
   }
   if(beam&&results.fired || kind==="frag"&&results.fired&&!game.bullets.length)break;
 }
 for(const k of ['fired','used','hit','lost','blocked','pointed','manual','burst'])score[k]+=+results[k];
 score.n++;score.peak=Math.max(score.peak,peak);score.charge+=Math.max(0,results.charge);
 if((defence?results.hit:results.lost)&&score.unwanted.length<20)score.unwanted.push(i);
 if(extra==='verbose')console.log(i,Math.round(d),JSON.stringify(results));
}
for(const kind of types.split(',')){
 const stats={n:0,calls:0,time:0,peak:0,hit:0,lost:0,fired:0,pointed:0,used:0,blocked:0,charge:0,manual:0,burst:0,unwanted:[]};
 const base=Number(process.argv[7]||0);
 for(let i=base;i<base+ +count;i++)sample(kind,i,stats);
 const s=stats;
 console.log(mode,kind,extra,s.n,'hit target',s.hit,'shooter died',s.lost,'fired',s.fired,'pointed',s.pointed,'used',s.used,'blocked',s.blocked,'charge',fmt(s.charge/s.n),'mean/peak',fmt(s.time/s.calls),fmt(s.peak),"manual",s.manual,"blast",s.burst,"unwanted",s.unwanted.join(','));
}
