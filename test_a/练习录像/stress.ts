import {Game} from '../src/engine.ts';
import {ContestantBot} from '../src/bots/contestant.ts';
import {validateDecision} from '../src/players/decision.ts';
import {observeWorld} from '../src/players/observation.ts';
import {randomGenerator} from '../src/random.ts';
import {RULES,CONTEST_PROFILE} from '../src/rules.ts';
const [rounds='50',seed='latency',which='plain,crowd,shards,magnet,beam,homing,late']=process.argv.slice(2);
const R=+rounds;
const spawn=randomGenerator(seed);
const f=(v,n=2)=>+v.toFixed(n);
const all=[];
for(const type of which.split(',')){
 const costs=[],starts=[],lengths=[],outs=[],marks=[];
 for(let i=0;i<R;i++) {
  const cfg={size:'wide',density:'balanced',target:0,contest:true,powerups:true,players:Array.from({length:6},()=>({kind:'human'})),teams:[0,1,2,3,4,5]};
  const game:any=new Game(cfg as any,seed+':'+i);
  game.start();game.state='playing';game.tick=90*120;game.elapsed=90;
  for(const t of game.tanks)game.playerReady(t.id,CONTEST_PROFILE);
  const m=game.tanks[0];
  const bot:any=new ContestantBot();
  const init={playerId:0,map:game.map,rules:RULES};
  const first=game.snapshot();
  bot.decide({tick:0,tickRate:120,input:{},observe:()=>observeWorld(init,first,spawn)});
  m.x=32+64*(6+Math.floor(spawn()*8));m.y=32+64*(2+Math.floor(spawn()*6));m.angle=spawn()*Math.PI*2;
  for(let t=1;t<6;t++){
    const e=game.tanks[t];
    const phi=Math.PI*2*t/5+spawn()*.45,r=type==='crowd'?70:64+128*spawn();
    e.x=m.x+r*Math.cos(phi);e.y=m.y+r*Math.sin(phi);
    e.angle=phi+Math.PI;e.cooldown=spawn()*.2;
    if(type==='beam') {
      e.cooldown=0;e.powerShots=1;e.power=t%2?'rail':'laser';e.powerTime=11;
      game.fire(e);
    }
    if(type==='magnet'&&t===1)e.magnet=1;
  }
  if(type==='beam')m.power='laser',m.powerShots=1,m.powerTime=5;
  if(type==='shards')m.shield=true;
  const N=({plain:14,crowd:35,shards:92,magnet:45,beam:18,homing:35,late:96})[type];
  for(let j=0;j<N;j++) {
    const a=Math.PI*2*spawn(),r=type==='crowd'?55+spawn()*150:50+spawn()*320,theta=a+Math.PI+(spawn()-.5)*1.75;
    const kind=type==='shards'&&j<48?'shard':type==='homing'&&j<3?'homing':undefined;
    const speed=kind==='shard'?190:kind==='homing'?161:140;
    game.bullets.push({x:m.x+r*Math.cos(a),y:m.y+r*Math.sin(a),vx:speed*Math.cos(theta),vy:speed*Math.sin(theta),owner:j%6,age:1.5,life:kind==='shard'?.7:6,bounces:1,dead:false,trail:[],kind,...(type==='magnet'&&j<18?{held:1,spin:j%2?1:-1,owner:1}:{})});
  }
  const frame=game.snapshot();
  for(let k=0;k<2;k++) {
    const before=performance.now();
    let obs;
    const result=bot.decide({tick:game.tick+k*4,tickRate:120,input:{},observe(){const b=observeWorld(init,frame,spawn);obs=performance.now();return b;}});
    validateDecision(result);
    const after=performance.now();
    const dt=after-before;
    costs.push(dt);starts.push(obs-before);outs.push(after-obs);lengths.push(bot.driver.count);
    if(dt>7)marks.push([i,k,f(dt),bot.driver.count]);
    all.push(dt);
  }
 }
 const vals=a=>{const s=a.sort((x,y)=>x-y);return [.5,.9,.99,1].map(p=>f(s[Math.floor(p*(s.length-1))])).join('/');};
 console.log(type,'total',vals(costs),'obs',vals(starts),'search+',vals(outs),'nodes',vals(lengths),'max cases',JSON.stringify(marks.slice(0,5)));
}
console.log('requests',all.length,'avg',f(all.reduce((s,t)=>s+t,0)/all.length),'max',f(Math.max(...all)),'over 7/10',all.filter(t=>t>7).length,all.filter(t=>t>10).length);
