import {Game} from '../src/engine.ts';
import {ContestantBot} from '../src/bots/contestant.ts';
import {RULES,CONTEST_PROFILE} from '../src/rules.ts';
import {DecisionExecutor} from '../src/players/decision.ts';
import {findPath,cellAt,lineOfSight,firstWall} from '../src/queries.ts';
import {randomGenerator} from '../src/random.ts';
const [mode='go',n='50',seed='road',debug='']=process.argv.slice(2);
let rates=[],errors=0,slow=0,arrivals=0;
const first=debug?+debug:0;
for(let i=first;i<first+ +n;i++){
 const g=new Game({size:'wide',players:[{kind:'human'},{kind:'bot',botId:'hard'}],contest:true,powerups:false},seed+':'+i);
 const map=g.map;
 const random=randomGenerator('r'+i);
 const b=new ContestantBot();
 if(mode==='noaim')b.guns.aim=()=>{};
 g.start();g.state='playing';g.tanks.forEach(t=>g.playerReady(t.id,CONTEST_PROFILE));g.drainEvents();
 const m=g.tanks[i%2],t=g.tanks[1-i%2];
 const path=findPath(map,cellAt(map,m.x,m.y),cellAt(map,t.x,t.y));
 const ref=(path.length-1)*64/108;
 let stalled=0,stop=0,x=m.x,y=m.y,spare=100;
 const control=new DecisionExecutor();
 const launch=mode==='fire';
 const power=mode==='item';
 if(power){
    const j=path[Math.min(path.length-1,9)]??path[0];
    g.powerups.push({type:'shield',x:map.cells[j].x*64+32,y:map.cells[j].y*64+32,life:16});
 }
 const p=power?g.powerups[0]:t;
 const start=performance.now();
 const initial=Math.hypot(p.x-m.x,p.y-m.y);
 const active=()=>g.state==='playing' && g.elapsed<Math.min(32,ref*2+5);
 const arrived=()=>power?Math.hypot(m.x-p.x,m.y-p.y)<26:Math.hypot(m.x-t.x,m.y-t.y)<160 && !firstWall(map,m.x,m.y,t.x-m.x,t.y-m.y);
 while(active()&&!arrived()){
   if(control.due(m.id,g.tick)){
    if(mode==='noaim'){m.cooldown=5;t.cooldown=5;}
    const state={tick:g.tick,tickRate:120,input:{},observe:()=>({self:m,map,tanks:g.tanks,enemies:[t],rules:RULES,match:{elapsed:g.elapsed},random,mines:[],powerups:g.powerups,bullets:g.bullets,
       lineOfSight:(x,y)=>lineOfSight(x,y,map),cellAt:(x,y)=>cellAt(map,x,y),findPath:(x,y)=>findPath(map,x,y)})};
    const plan=b.decide(state);
    control.accept(m.id,plan,g.tick);
   }
   const c=control.controls(m.id,g.tick);
   if(!launch)c.fire=false;
   g.submitDecision(m.id,{...g.controlStamp(),sequence:g.tick+1,decision:c});
   g.update(1/120);g.drainEvents();
   if(g.tick%60===0){
    const d=Math.hypot(m.x-x,m.y-y);
    if(d<16)stop+=.5;else stop=0;
    stalled=Math.max(stalled,stop);x=m.x;y=m.y;
    if(debug)console.log(i,g.elapsed.toFixed(1),x.toFixed(1),y.toFixed(1),Math.round(m.angle*180/Math.PI),c.steer.toFixed(1),c.throttle,b.route.x,b.route.y,'goal',b.route.gx,b.route.gy,b.guns.quality.toFixed(1),b.route.stall,b.route.visible,b.route.recovering);
    if(stop>4 && !debug)break;
   }
 }
 const ok=arrived()||!t.alive;
 if(!ok)errors++;
 const r=power? g.elapsed/5.33:(g.elapsed+1.1)/ref;
 if(ok){rates.push(r);arrivals+=g.elapsed;}
 if(!ok||stalled>1||r>1.55||debug)console.log(i,ok?'ok':'stuck',g.elapsed.toFixed(1),path.length,r.toFixed(2),stalled,'from',initial.toFixed(0),'to',Math.round(Math.hypot(m.x-p.x,m.y-p.y)));
 if(stalled>=1.5)slow++;
}
rates.sort((a,b)=>a-b);
console.log('total',n,'failed',errors,'slow',slow,'mean time',arrivals/rates.length,'relative mean',rates.reduce((a,b)=>a+b,0)/rates.length,'percs',[.25,.5,.75,.9,.99].map(p=>rates[Math.floor(p*rates.length)]));
