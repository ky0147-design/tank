import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Game } from '../src/engine.ts';
import { ContestantBot } from '../src/bots/contestant.ts';
import { CONTEST_PROFILE } from '../src/rules.ts';
import { DecisionExecutor } from '../src/players/decision.ts';
const [name,pat='.',span='0.4,0.8,1.2,1.6',mode='all']=process.argv.slice(2);
const shots=JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.json.gz')).toString());
const lengths=span.split(',').map(Number);
const p=new RegExp(pat);
let total=0,ok=0,kills=0;
let dts=0,steps=0,slow=0;const items=lengths.map(()=>({count:0,ok:0,kills:0,unknown:0}));
function test(w,dt,idx) {
 const {id,frames,config,map,tick,moves}=w;
 const start=structuredClone(frames.findLast((f)=>f.tick<=tick-dt*120+10)??frames[0]);
 const game=new Game(config,map.seed);
 const bot=new ContestantBot();
 const controls=new DecisionExecutor();
 // 保留原场地、敌我位置、带弹、冷却和炮弹，用记录的操作驱动其他车。
 game.start();game.map=map;game.state='playing';game.tick=start.tick;game.elapsed=start.tick/120;
 game.powerTimer=99;game.tanks=start.tanks;game.bullets=start.bullets;game.kills=start.kills;game.mines=start.mines;game.powerups=start.powerups;
 for(let t of game.tanks) game.playerReady(t.id,CONTEST_PROFILE);
 const m=game.tanks[id],k=m.kills;
 if(mode!=='replay')bot.decide({tick:0,tickRate:120,input:{},observe:()=>game.getBotContext(m)});
 let at=0;
 while(m.alive && game.tick<tick+30 && game.state==='playing'){
   while(moves[at]?.tick<=game.tick){
    const d=moves[at++];
    if(d.id!==id || mode==='replay')controls.accept(d.id,d,d.tick);
   }
   if(mode!=='replay' && controls.due(id,game.tick)){
    const now=performance.now();
    const obs=game.getBotContext(m);
    const out=bot.decide({tick:game.tick,tickRate:120,input:{},observe:()=>obs});
    const duration=performance.now()-now;
    dts+=duration;steps++;slow=Math.max(slow,duration);
    controls.accept(id,out,game.tick);
   }
   for(const t of game.tanks)if(t.alive){
    const move=controls.controls(t.id,game.tick);
    if(mode==='noFire')move.fire=false;
    game.submitDecision(t.id,{...game.controlStamp(),sequence:game.tick+1,decision:move});
   }
   game.update(1/120);
   game.drainEvents();
 }
 const rec=items[idx];
 rec.count++; total++; if(w.age<dt)rec.unknown++;
 if(m.alive){rec.ok++;ok++;}
 const ko=m.kills-k;
 if(ko>0){rec.kills+=ko;kills+=ko;}
 return (m.alive?'ok':(game.tick-tick+'')).padStart(4)+(ko?'*':' ');
}
for(const w of shots) if(p.test(w.label)){
 const result=lengths.map((dt,idx)=>test(w,dt,idx));
 console.log(w.label.padEnd(24),w.kind.padEnd(7),w.age.toFixed(2),w.bounces.toString().padStart(2),result.join(' '));
}
console.log('survive',ok,'/',total,'kills',kills,'avg time',+(dts/steps).toFixed(3),'slowest',+slow.toFixed(3),'windows',lengths,items);
