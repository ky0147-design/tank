import fs from 'node:fs'
const files=process.argv.slice(2).flatMap(f=>f.endsWith('ttr.json')?[f]:fs.readdirSync(f).filter(s=>s.endsWith('.ttr.json')).map(s=>f+'/'+s))
const r=Math.round,d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),deg=(t,b)=>Math.abs(Math.atan2(Math.sin(t.angle-Math.atan2(b.y-t.y,b.x-t.x)),Math.cos(t.angle-Math.atan2(b.y-t.y,b.x-t.x)))*180/Math.PI)
const names={}
for(let file of files){
 const {config,frames,events,map}=JSON.parse(fs.readFileSync(file))
 const ids=config.players.map(p=>p.botId)
 const rows=ids.map(id=>names[id]??={n:0,alive:0,imm:0,can:0,waste:0,expose:0,back:0,closer:0,incoming:0,front:0,incomingAim:0,prog:0,idle:0,drive:0,on:0,items:0,def:0,same:0,load:0,active:0,fight:0,open:0,fire:0,lead:0,self:0,hit:0,sf:0,high:0,dry:0})
 const wall=(x,y,u,v)=>map.walls.some(w=>{
   let t=w.x1===w.x2?(w.x1-x)/u:(w.y1-y)/v
   return t>0&&t<1&&(w.x1===w.x2?y+t*v>w.y1-4&&y+t*v<w.y2+4:x+t*u>w.x1-4&&x+t*u<w.x2+4)
 })
 for(const f of frames){
   if(f.state!=='playing')continue
   for(const t of f.tanks) {
    if(!t.alive)continue
    let all=f.tanks.filter(e=>e.team!==t.team&&e.alive).sort((a,b)=>d(t,a)-d(t,b))
    const a=rows[t.id],o=all[0]
    if(!o)continue
    const range=d(t,o),angle=deg(t,o),opp=deg(o,t)
    a.alive++
    a.idle+=+(!t.throttle&&!t.steer)
    if(t.ammo<2&&f.elapsed<70)a.dry++
    if(t.shield||t.kit||t.aegis||t.magnet||t.camo)a.def++
    if(range>250)continue
    a.active++
    if(range<160){
      a.fight++;a.front+=angle<45
      a.back+=angle>100
      a.closer+=range<90
    }
    if(wall(t.x,t.y,o.x-t.x,o.y-t.y))continue
    a.open++
    if(range>160)continue
    a.n++
    if(t.ammo&&t.cooldown<=.001){
       a.can++
       if(angle<15)a.on++
    }
    if(o.ammo&&o.cooldown<=.001&&opp<25) {
     a.incoming++
     if(!t.ammo||t.cooldown>.1||angle>50)a.expose++
    }
    if(angle<25&&opp>60)a.lead++
   }
 }
 for(const {tick,event:e} of events){
  if(e.type==='pickup')rows[e.id].items++
  if(e.type!=='fire')continue
  const {tanks}=frames.findLast(f=>f.tick<tick),t=tanks[e.id]
  let o=tanks.filter(t2=>t2.team!==t.team&&t2.alive).sort((a,b)=>d(t,a)-d(t,b))[0]
  if(!o)continue
  const a=rows[e.id]
  a.fire++
  if(d(t,o)>190)a.high++
  if(d(t,o)<110)a.sf++
  if(o.cooldown>.16 || deg(o,t)>45)a.hit++
  if(d(t,o)<160 && deg(t,o)<19 && !wall(t.x,t.y,o.x-t.x,o.y-t.y))a.imm++
 }
}
console.log('name    %idle lowAmmo guard <250 <160 aim45 back100 <90 vis160 canF enemyAim unsafe side shots close pressure clear far items')
for(const [id,a] of Object.entries(names)){
 const pct=(x,m=a.alive)=>r(x/m*100)
 console.log(id,...[a.idle,a.dry,a.def,a.active,a.fight].map(x=>pct(x)),...[a.front,a.back,a.closer,a.n].map(x=>pct(x,a.fight)),...[a.can,a.incoming,a.expose,a.lead].map(x=>pct(x,a.n)),a.fire,...[a.sf,a.hit,a.imm,a.high].map(x=>pct(x,a.fire)),a.items)
}
