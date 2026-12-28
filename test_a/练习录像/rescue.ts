import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Game } from '../src/engine.ts';
import { ContestantBot,beamHits } from '../src/bots/contestant.ts';
import { CONTEST_PROFILE } from '../src/rules.ts';
import { DecisionExecutor } from '../src/players/decision.ts';
const [names,pat='-contestant',span='0.5,1,1.5',mode='off',duration='30',minage='0.45',kind='']=process.argv.slice(2);
const lengths=span.split(',').map(Number);
const p=new RegExp(pat);
const data=names.split(',').flatMap(n=>JSON.parse(gunzipSync(readFileSync('练习录像/'+n+'.json.gz')).toString()).filter(w=>p.test(w.label)&&w.age>=+minage&&(!kind||kind===w.kind)).map(w=>({...w,label:n+'@'+w.label})));
let total=0,ok=0,kills=0;
let dts=0,steps=0,slow=0,over=0;const items=lengths.map(()=>({count:0,ok:0,kills:0,wasSafe:0}));
function test(w,dt,idx) {
 const {id,frames,config,map,tick,moves}=w;
 const start=structuredClone(frames.findLast((f)=>f.tick<=tick-dt*120+5)??frames[0]);
 const game=new Game(config,map.seed);
 const bot:any=new ContestantBot();
 const controls=new DecisionExecutor();
 game.start();game.map=map;game.state='playing';game.tick=start.tick;game.elapsed=start.tick/120;
 game.powerTimer=99;game.tanks=start.tanks;game.bullets=start.bullets;game.kills=start.kills;game.mines=start.mines;game.powerups=start.powerups;
 for(let t of game.tanks) game.playerReady(t.id,CONTEST_PROFILE);
 const m=game.tanks[id],k=m.kills;
 bot.decide({tick:0,tickRate:120,input:{},observe:()=>game.getBotContext(m)});
 const get=bot.driver.search;
 let action,active;
 bot.driver.search=function(...args){return action=get.apply(this,args)};
 let at=0,wasSafe=false,changed=0,alwaysSafe=true,go=0,spent=0,risk=0,latest=0,blocked=false,rescued=0;
 while(m.alive && game.tick<tick+(+duration) && game.state==='playing'){
   while(moves[at]?.tick<=game.tick){
    const d=moves[at++];
    if(d.id!==id)controls.accept(d.id,d,d.tick);
   }
   if(controls.due(id,game.tick)){
    const obs=game.getBotContext(m);
    const now=performance.now();
    const out=bot.decide({tick:game.tick,tickRate:120,input:{},observe:()=>obs});
    const t=performance.now()-now;
    steps++;dts+=t;slow=Math.max(slow,t);if(t>7)over++;
    controls.accept(id,out,game.tick);
    active=out.segments[0];
    if(action){
     if(action.death) {
      alwaysSafe=false;
      if(!blocked)latest=game.tick;
      blocked=true;
     }else if(action.end*4+game.tick>=tick) {
      if(blocked)rescued++;
      wasSafe=true;blocked=false;
     }
     if(mode.includes('log')){
       let pl=action,path=[];
       while(pl?.previous){path.unshift([pl.end,pl.gas,Math.round(pl.steer*10)/10].join(':'));pl=pl.previous;}
       console.log([game.tick-tick,m.x.toFixed(2),m.y.toFixed(2),Math.round(m.angle*180/Math.PI)%360, action.end,action.death,Math.round(action.cost),Math.round(action.value),Math.round(bot.driver.count),out.segments[0].ticks,path.slice(0,6).join(',')].join(' '));
     }
    }
   }
   for(const t of game.tanks)if(t.alive){
    const move=controls.controls(t.id,game.tick);
    if(mode.startsWith('off'))move.fire=false;
    game.submitDecision(t.id,{...game.controlStamp(),sequence:game.tick+1,decision:move});
   }
   const inspect=mode.includes("inspect");
   const shots=inspect?game.bullets.filter(b=>Math.hypot(m.x-b.x,m.y-b.y)<35).map(b=>({...b})):[];
   if(inspect&&(game.tick-tick)%4===0){const q={...m,c:Math.cos(m.angle),s:Math.sin(m.angle)};bot.terrain.advance(q,active.steer??0,active.throttle??0);console.log("guess",game.tick-tick,q.x,q.y,q.angle,active);}
   game.update(1/120);
   for(const b of shots) {const dx=b.x-m.x,dy=b.y-m.y,c=Math.cos(m.angle),s=Math.sin(m.angle);const u=dx*c+dy*s,v=dy*c-dx*s;console.log(" step",game.tick-tick, [m.x,m.y,m.angle,b.x,b.y,u,v].map(n=>n.toFixed(3)).join(" "),m.alive,beamHits(b.x,b.y,b.vx/120,b.vy/120,m));}
   game.drainEvents();
 }
 const rec=items[idx];
 rec.count++; total++;
 if(m.alive){rec.ok++;ok++;}
 else if(wasSafe)rec.wasSafe++;
 const ko=m.kills-k;
 if(ko>0){rec.kills+=ko;kills+=ko;}
 return (m.alive?'ok':(game.tick-tick+'')).padStart(4)+(ko?'*':' ')+(m.alive?(alwaysSafe?' ':rescued?'R':'?'):(alwaysSafe?'!':blocked&&wasSafe?'~':wasSafe?'!':'D'));
}
for(const w of data) {
 const result=lengths.map((dt,idx)=>test(w,dt,idx));
 console.log(w.label.padEnd(33),w.kind.padEnd(7),w.age.toFixed(2),w.bounces.toString().padStart(2),result.join(' '));
}
console.log('survive',ok,'/',total,'kills',kills,'avg',+(dts/steps).toFixed(3),'slowest',+slow.toFixed(3),'over7',over,'windows',lengths,'by time',JSON.stringify(items));
