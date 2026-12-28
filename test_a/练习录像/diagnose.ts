import { ContestantBot } from '../src/bots/contestant.ts';
import { randomGenerator } from '../src/random.ts';
import { observeWorld } from '../src/players/observation.ts';
import { frameFor } from '../src/players/sight.ts';
import { RULES } from '../src/rules.ts';
import { readFileSync } from 'node:fs';
import {gunzipSync} from 'node:zlib';
const file=process.argv[2];
const [path,pattern]=file.split('@');
let f;
if(pattern) {
 const w=JSON.parse(gunzipSync(readFileSync('练习录像/'+path+'.json.gz'))).find(t=>t.label===pattern);
 f={...w,events:[{tick:w.tick,event:{type:'destroy',id:w.id}}],frames:w.frames.map(r=>({...r,state:'playing',elapsed:r.tick/120}))};
}else f=JSON.parse(readFileSync(path,'utf8'));
const name=process.argv[3]??'contestant';
const id=pattern?f.id:f.config.players.findIndex(p=>p.botId===name);
const random=randomGenerator('diagnose');
const bot:any=new ContestantBot();
const init={playerId:id,map:f.map,rules:RULES};
const death=f.events.find(({event:e})=>e.type==='destroy'&&e.id===id);
const target=process.argv[4]?+process.argv[4]:death?.tick;
const dt=+(process.argv[5]??2);
const t=f.frames.findLast(s=>s.tick<=target).tanks[id];
function dist(a,b){return Math.hypot(a.x-b.x,a.y-b.y)}
function num(n){return Math.round(n)}
function pos(a){return num(a.x)+','+num(a.y)}
function deg(p){return (num(p.angle*180/Math.PI)%360+360)%360;}
for(let y=Math.max(0,Math.floor(t.y/64)-3);y<=Math.min(f.map.rows-1,Math.floor(t.y/64)+3);y++){
 let one='',two='',three='';
 for(let x=Math.max(0,Math.floor(t.x/64)-4);x<=Math.min(f.map.cols-1,Math.floor(t.x/64)+4);x++){
 const w=f.map.cells[y*f.map.cols+x].walls;
 one+='+'+(w[0]?'------':'      ');two+=(w[3]?'|':' ')+(x*64+32+','+(y*64+32)).padStart(6).slice(-6);three+='+'+(w[2]?'------':'      ');
 }
 console.log(one+'+');console.log(two+'|'); if(y===Math.min(f.map.rows-1,Math.floor(t.y/64)+3))console.log(three+'+')
}
console.log('delta pose angle ammo gas/steer | recommended | plan end death cost utility | closest threats | closest enemy');
const search=bot.driver.search;
let best;
bot.driver.search=function(...args){return best=search.apply(this,args)};
for(const step of f.frames){
 if(step.state!=='playing'||!step.tanks[id].alive || step.tick<target-120*(dt+1) || step.tick>=target)continue;
 const frame=frameFor({...step,match:{elapsed:step.elapsed,kills:step.kills,scores:step.scores}},id);
 const m=frame.tanks[id];
 const out=bot.decide({tick:step.tick,tickRate:120,input:{},observe:()=>observeWorld(init,frame,random)});
 if(step.tick<target-120*dt || !best)continue;
 const shots=frame.bullets.filter(b=>dist(b,m)<90).sort((a,b)=>dist(a,m)-dist(b,m)).slice(0,4).map(b=>b.owner+'@'+pos(b)+'∠'+deg({angle:Math.atan2(b.vy,b.vx)})).join(' ');
 const close=frame.tanks.filter(t=>t.alive&&t.id!==id).sort((a,b)=>dist(a,m)-dist(b,m))[0];
 const res=out.segments[0];
 console.log((step.tick-target).toString().padStart(4),pos(m),deg(m),m.ammo,num(m.throttle)+'/'+num(m.steer),'|',num(res.throttle)+'/'+num(res.steer)+(out.segments.some(t=>t.fire)?'*':' '),'|',best.end,best.death,num(best.cost),num(best.value),'|',shots,'|',close?close.id+'@'+pos(close)+'∠'+deg(close):'');
}
