// 每局录像开启单独的进程，避开跨局堆积。每个存活的录像帧重新取观测、判断、检查计划格式。
// 只测计算量。本车的新决策不会改变录像中的下一帧。
import { readFileSync } from 'node:fs';
import { ContestantBot } from '../src/bots/contestant.ts';
import { RULES } from '../src/rules.ts';
import { randomGenerator } from '../src/random.ts';
import { frameFor } from '../src/players/sight.ts';
import { observeWorld } from '../src/players/observation.ts';
import { validateDecision } from '../src/players/decision.ts';
const f=JSON.parse(readFileSync(process.argv[2],'utf8'));
const id=f.config.players.findIndex(p=>p.botId==='contestant');
if(id<0){console.log('no contestant',f.map.seed);process.exit(0)}
const bot=new ContestantBot(),rng=randomGenerator(f.map.seed+':1:'+id);
const init={playerId:id,map:f.map,rules:RULES};
let shots=0,uses=0;
const times=[];
for(const s of f.frames) {
 if(s.state!=='playing'||!s.tanks[id].alive)continue;
 const frame=frameFor({...s,match:{elapsed:s.elapsed,kills:s.kills,scores:s.scores}},id);
 const start=performance.now();
 const out=bot.decide({tick:s.tick,tickRate:120,input:{},observe:()=>observeWorld(init,frame,rng)});
 const elapsed=performance.now()-start;
 validateDecision(out);
 times.push(elapsed);
 if(out.segments.some(z=>z.fire))shots++;
 if(out.segments.some(z=>z.use))uses++;
}
times.sort((x,y)=>x-y);
const total=times.reduce((s,v)=>s+v,0);
console.log(JSON.stringify({seed:f.map.seed,players:f.tanks?.length??f.config.players.length,n:times.length,sum:+total.toFixed(2),p99:+times[Math.floor((times.length-1)*.99)].toFixed(3),max:+times.at(-1)!.toFixed(3),over7:times.filter(t=>t>7).length,over10:times.filter(t=>t>10).length,shots,uses}));
