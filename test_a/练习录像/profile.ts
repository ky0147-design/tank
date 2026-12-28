import { ContestantBot } from '../src/bots/contestant.ts';
import { randomGenerator } from '../src/random.ts';
import { observeWorld } from '../src/players/observation.ts';
import { frameFor } from '../src/players/sight.ts';
import { RULES } from '../src/rules.ts';
import { readFileSync } from 'node:fs';
const f=JSON.parse(readFileSync(process.argv[2],'utf8'));
const id=+(process.argv[3]??f.config.players.findIndex(p=>p.botId==='contestant'));
const random=randomGenerator('profile');
const player=new ContestantBot();
const groups={};
const init={playerId:id,map:f.map,rules:RULES};
const order=['all','observe','route','prepare','aim','start','init','search','fireTime','use'];
const log=[];
for(const step of f.frames){
 if(step.state!=='playing'||!step.tanks[id].alive) continue;
 const frame=frameFor({...step,match:{elapsed:step.elapsed,kills:step.kills,scores:step.scores}},id);
 const start=performance.now();
 const out=player.decide({tick:step.tick,tickRate:120,input:{},observe(){const now=performance.now();const r=observeWorld(init,frame,random);(groups.observe??=[]).push(performance.now()-now);return r;}});
 const dur=performance.now()-start;
 if(dur>4 || !groups.all) log.push({t:step.tick,d:+dur.toFixed(3),n:step.bullets.length,nodes:player.driver.count});
 if(!groups.all){
  for(const [obj,method] of [[player.route,'update'],[player.guns,'prepare'],[player.guns,'aim'],[player.danger,'start'],[player.driver,'init'],[player.driver,'search'],[player,'fireTime'],[player,'use']]){
   const fun=obj[method];
   obj[method]=function(...args){
    const now=performance.now();const r=fun.apply(this,args);
    (groups[method]??=[]).push(performance.now()-now);
    return r;
   }
  }
 }
 (groups.all??=[]).push(dur);
 (groups.nodes??=[]).push(player.driver.count);
 if(step.tick>Number(process.argv[4]??1e6))break;
}
console.log('tail',log.length,log.slice(0,14));
for(const [k,g] of Object.entries(groups)) {
 const s=g.sort((a,b)=>a-b);
 console.log(k,s.length,'avg/med/p90/p99/max', [s.reduce((a,b)=>a+b,0)/s.length,...[.5,.9,.99,.999,1].map(p=>s[Math.floor(p*(s.length-1))])].map(v=>v.toFixed(3)).join(' '));
}
