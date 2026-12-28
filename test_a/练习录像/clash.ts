// 从练习录像接管将要发生的遭遇战。重置各车记忆，恢复所有车、墙、子弹和道具，让所有存活选手重新决策。
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Game } from '../src/engine.ts';
import { RULES, CONTEST_PROFILE } from '../src/rules.ts';
import { DecisionExecutor, validateDecision } from '../src/players/decision.ts';
import { frameFor } from '../src/players/sight.ts';
import { randomGenerator } from '../src/random.ts';
import { createBot } from '../src/bots/index.ts';
import { freezeTree } from '../src/bots/context.ts';
import { cellAt, findPath, lineOfSight, predictShot } from '../src/queries.ts';
const [sets='strongR,eliteR',age='.65',lead='.45',duration='1.25',who='.',cases='0',mode='all']=process.argv.slice(2);
const names=sets.split(',');
const match=new RegExp(who);
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const diff=(a,b)=>Math.round(Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))*180/Math.PI);
const sym=(d)=>d?.toFixed(1)??'';
const log=[],start=performance.now();
let ticks=0,calls=0,spent=0,peak=0;
function test(w,me,i,seed) {
 const config=w.config, map=freezeTree(w.map);
 const ids=config.players.map(p=>p.botId),op=w.id===me?w.owner:w.id;
 const from=w.tick-Math.round((w.age+i)*120);
 if(from<0)return;
 const frame=structuredClone(w.frames.findLast(z=>z.tick<=from+4)??w.frames[0]);
 if(!frame.tanks[op].alive||!frame.tanks[me].alive||frame.tick>=w.tick-w.age*120) return;
 const game=new Game(config,map.seed);
 game.start();game.map=map;game.state='playing';game.tick=frame.tick;game.elapsed=frame.tick/120;
 game.powerTimer=99;game.tanks=frame.tanks;game.bullets=frame.bullets;game.kills=frame.kills;game.mines=frame.mines;game.powerups=frame.powerups;
 for(const t of game.tanks) game.playerReady(t.id,CONTEST_PROFILE);
 game.drainEvents();
 const queries={cellAt:(x,y)=>cellAt(map,x,y),findPath:(x,y)=>findPath(map,x,y),lineOfSight:(a,b)=>lineOfSight(a,b,map)};
 const controls=new DecisionExecutor();
 const random=ids.map((_,i)=>randomGenerator(map.seed+':1:'+i));
 const bots=game.tanks.map(t=>t.alive?createBot(ids[t.id]):null);
 const m=game.tanks[me],e=game.tanks[op];
 const target=Math.atan2(e.y-m.y,e.x-m.x);
 const initial=[Math.round(dist(m,e)),diff(m.angle,target),diff(e.angle,target+Math.PI),Math.round(m.cooldown*120),Math.round(e.cooldown*120),m.shield?'S':m.power||'-',e.shield?'S':e.power||'-'];
 let hit=0,loss=0,trade=0,own=0,kill=0,enemy=0,shots=0,short=0,fired=-1,opp=-1,closest=1e6;
 const first=game.tick;
 while(game.tick<=w.tick+Number(duration)*120 && game.state==='playing'){
  ticks++;
  const tick=game.tick;
  if(m.alive&&e.alive)closest=Math.min(closest,dist(m,e));
  let raw;
  for(const t of game.tanks) if(t.alive) {
    const ix=t.id;
    if(controls.due(ix,tick)) {
      raw??=freezeTree(game.snapshot());
      const f=frameFor(raw,ix),self=f.tanks[ix];
      const obs=Object.freeze({...queries,map,rules:RULES,self,tanks:f.tanks,bullets:f.bullets,mines:f.mines,powerups:f.powerups,match:f.match,
        enemies:f.tanks.filter(o=>o.alive&&o.team!==self.team),random:random[ix],
        predictShot:(angle,maxBounces=0)=>predictShot(self,angle,maxBounces,{map,tanks:f.tanks})});
      const before=performance.now();
      const res=bots[ix].decide(Object.freeze({tick,tickRate:120,input:{},observe:()=>obs}));
      const elapsed=performance.now()-before;
      if(ix===me) {calls++; spent+=elapsed;peak=Math.max(peak,elapsed);}
      controls.accept(ix,validateDecision(res),tick);
    }
    game.submitDecision(ix,{...game.controlStamp(),sequence:tick+1,decision:controls.controls(ix,tick)});
  }
  game.update(1/120);
  for(const ev of game.drainEvents()){
    if(ev.type==='fire'){
      if(ev.id===me) {
        if(fired<0)fired=tick-first;
        shots++;if(dist(m,e)<80&&e.alive)short++;
      }
      if(ev.id===op&&opp<0)opp=tick-first;
    }
    if(ev.type==='destroy'){
      if(ev.id===me){loss++;if(ev.owner===me)own++;if(ev.owner===op)enemy++;}
      if(ev.owner===me&&game.tanks[ev.id].team!==m.team){kill++;if(ev.id===op)hit++;}
    }
  }
  if(!m.alive&&!e.alive)break;
 }
 const entry={seed,vs:ids[op],orig:w.id===me?'loss':'win',kill,loss,trade:+(!m.alive&&!e.alive),hit,enemy,own,shots,short,fast:+(fired>=0&&(fired<opp||opp<0)),closest:Math.round(closest)};
 log.push(entry);
 console.log(seed,entry.vs,entry.orig,i,[entry.kill,entry.loss,entry.hit,entry.enemy].join('/'),[fired,opp,entry.closest].join('/'),initial.join(' '));
}
for(const name of names) {
 const data=JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.json.gz')).toString());
 for(const w of data) {
  const ids=w.config.players.map(t=>t.botId);
  const m=ids.indexOf('contestant');
  if((w.id!==m&&w.owner!==m)||w.owner===w.id||w.kind!=='normal'||w.age>Number(age))continue;
  if(mode==='loss'&&w.id!==m||mode==='win'&&w.id===m)continue;
  const seed=name+'@'+w.label;
  if(!match.test(seed+':'+ids[m===w.id?w.owner:w.id]))continue;
  for(const l of lead.split(',').map(Number)) test(w,m,l,seed);
  if(+cases&&log.length>=+cases)break;
 }
 if(+cases&&log.length>=+cases)break;
}
for(const [key,rows] of [['all',log],['loss',log.filter(t=>t.orig==='loss')],['win',log.filter(t=>t.orig==='win')],['duel',log.filter(t=>t.vs==='opus56')]]){
 const s=k=>rows.reduce((n,t)=>n+t[k],0);
 console.log('SUMMARY',key,rows.length,'kill/loss hit/enemy own trades shots close fast dist',...['kill','loss','hit','enemy','own','trade','shots','short','fast'].map(s),sym(s('closest')/rows.length));
}
console.log('runtime',sym((performance.now()-start)/1000),'s',ticks,'ticks',calls,'plans',sym(spent/calls),sym(peak));
