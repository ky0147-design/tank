import { readFileSync, readdirSync } from 'node:fs';
const bots=new Map();
const len=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y), ad=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
const ang=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
const dirs=process.argv.slice(2);
for(const dir of dirs) for(const f of readdirSync(dir).filter(s=>s.endsWith('ttr.json'))){
 const {config,frames,events}=JSON.parse(readFileSync(dir+'/'+f));
 const names=config.players.map(p=>p.botId);
 const stats=names.map(name=>{
  if(!bots.has(name))bots.set(name,{name,n:0,dt:0,dist:0,still:0,fwd:0,rev:0,close:0,near:0,face:0,both:0,shots:0,almost:0,short:0,aim:0,ammo:0,empty:0,access:0,kill:0,dead:0,suicide:0,types:{},laser:0});
  const s=bots.get(name);s.n++;return s;
 });
 for(const frame of frames){
   if(frame.state!=='playing')continue;
   for(const a of frame.tanks)if(a.alive){
    const s=stats[a.id],d=frame.tanks.filter(b=>b.team!==a.team&&b.alive).sort((p,q)=>len(a,p)-len(a,q))[0];if(!d)continue;
    s.dt++;s.dist+=len(a,d);s.ammo+=a.ammo;
    if(Math.hypot(a.vx,a.vy)<5)s.still++;
    if(a.throttle>0)s.fwd++;if(a.throttle<0)s.rev++;if(!a.ammo)s.empty++;
    if(len(a,d)<125){
     s.close++;if(ad(ang(a,d),a.angle)<.35)s.face++;
     if(ad(ang(d,a),d.angle)<.35)s.both++;
    }
    if(len(a,d)<80)s.near++;
    if(a.cooldown<.05&&a.ammo>0)s.access++;
   }
 }
 for(const {tick,event:e} of events){
   const s=stats[e.id];
   if(e.type==='destroy'){s.dead++; if(e.owner===e.id)s.suicide++;else if(e.owner>=0)stats[e.owner].kill++;}
   if(e.type==='pickup')s.types[e.power]=(s.types[e.power]??0)+1;
   if(e.type!=='fire')continue;
   const fr=frames.findLast(o=>o.tick<tick),a=fr.tanks[e.id];s.shots++;
   const enemies=fr.tanks.filter(b=>b.team!==a.team&&b.alive);
   if(enemies.some(b=>len(a,b)<125))s.short++;
   if(enemies.some(b=>ad(ang(a,b),a.angle)*len(a,b)<30))s.aim++;
   if(enemies.some(b=>len(a,b)<80))s.almost++;
 }
}
for(const s of bots.values()){
 const p=(a,b=s.dt)=>(a*100/(b||1)).toFixed(0)+'%',t=(a,b=s.n)=>(a/b).toFixed(1);
 console.log(s.name,s.n,'KD',s.kill,s.dead,s.suicide,'alive',t(s.dt/30),'dist',t(s.dist,s.dt),'still fwd rev',p(s.still),p(s.fwd),p(s.rev),'near <125 <80',p(s.close),p(s.near),'face&opp<125',p(s.face,s.close),p(s.both,s.close),'shots',s.shots,t(s.shots*300,s.dt)+'/10s','<125 <80 aim',p(s.short,s.shots),p(s.almost,s.shots),p(s.aim,s.shots),'avg empty ready',t(s.ammo,s.dt),p(s.empty),p(s.access),JSON.stringify(s.types))
}
