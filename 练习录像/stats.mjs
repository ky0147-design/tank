import fs from 'node:fs';
const files=process.argv.slice(2).flatMap(f=>f.endsWith('ttr.json')?[f]:fs.readdirSync(f).filter(s=>s.endsWith('.ttr.json')).map(s=>f+'/'+s))
const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const ad=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))
const heading=(a,b)=>ad(a.angle,Math.atan2(b.y-a.y,b.x-a.x))
const R=Math.round
const rows={}, deaths=[]
for(const file of files){
 const {frames,events,config,map}=JSON.parse(fs.readFileSync(file))
 const ids=config.players.map(p=>p.botId), names=ids.map(s=>s==='contestant'?'me':s)
 const fr=t=>frames[Math.max(0,frames.findLastIndex(x=>x.tick<t))]
 const rec=JSON.parse(fs.readFileSync(file.replace('ttr','decisions'))).decisions
 const alive=frames.at(-1).tanks.filter(t=>t.alive), team=alive[0]?.team
 const g=ids.map((s,i)=>{
  const a=rows[s]??={g:0,t:0,m:0,r:0,near:0,close:0,f:0,dist:0,far:0,p:0,k:0,d:0,self:0,w:0,req:0,stuck:0,inactive:0}
  a.req+=rec.filter(p=>p.id===i).length
  a.g++
  if(team===frames[0].tanks[i].team&&alive.every(t=>t.team===team))a.w++
  return a
 })
 const important=[]
 for(const f of frames)if(f.state==='playing'){
   for (const t of f.tanks)if(t.alive){
    const a=g[t.id], dist=Math.min(...f.tanks.filter(x=>x.alive&&x.team!==t.team).map(x=>d(t,x)))
    a.t++
    a.m+=Math.hypot(t.vx,t.vy)
    a.r+=t.throttle<0
    a.near+=dist<200
    a.close+=dist<105
    a.stuck+=t.stuck>.1
    a.inactive+=!t.throttle&&!t.steer
   }
 }
 for(const {tick,event:e} of events){
  const a=g[e.id]
  if(e.type==='fire'){
   const {tanks}=fr(tick), t=tanks[e.id]
   const dst=Math.min(1200,...tanks.filter(x=>x.alive&&x.team!==t.team).map(x=>d(t,x)))
   a.f++
   a.dist+=dst
   a.far+=dst>260
  }
  if(e.type==='pickup'){a.p++;important.push([tick,names[e.id]+'+'+e.power])}
  if(e.type==='activate')important.push([tick,names[e.id]+'!'+e.power])
  if(e.type==='destroy'){
   a.d++
   const me=names[e.id],who=names[e.owner], f=fr(tick),v=f.tanks[e.id],k=f.tanks[e.owner]
   const self=e.owner===e.id
   if(self)a.self++;else if(k.team!==v.team)g[e.owner].k++
   let b=f.bullets.filter(x=>x.owner===k.id&&d(x,v)<35).sort((a,b)=>d(a,v)-d(b,v))[0]
   const age=b?.age??0,prev=fr(tick-age*120-1),vt=prev.tanks[v.id],kt=prev.tanks[k.id]
   const kind=k.charging?.weapon??b?.kind??(b?'shell':'flash')
   const ten=Math.min(...f.tanks.filter(t=>t.alive&&t.team!==v.team).map(t=>R(d(v,t))))
   const item=t=>(t.shield?'S':'')+(t.kit?.type||'')+(t.power||'')+(t.aegis?'A':'')+(t.magnet?'M':'')+(t.camo?'C':'')
   const summary=R(tick/12)/10+' '+who+item(k)+' > '+me+item(v)+' '+kind+' '+age.toFixed(2)+'s '+(b?.bounces??0)+'b d'+R(d(kt,vt))+'→'+R(d(k,v))+' n'+ten+' face'+heading(vt,kt).toFixed(1)+' cd'+vt.cooldown.toFixed(2)+' ammo'+vt.ammo+' stuck'+R(v.stuck*100)/100
   important.push([tick,summary.slice(summary.indexOf(' ')+1)])
   if(me==='me'||who==='me'||process.env.ALL)deaths.push(file.split('/').at(-1).slice(0,-17)+' '+summary)
  }
 }
 if(process.env.LOG)console.log(file,important.map(([t,x])=>(t/120).toFixed(1)+' '+x).join(' | '))
}
console.log(deaths.join('\n'))
console.log('name g sec speed rev% near% close% stuck% idle% shots/g meters/shot far% pickups k d self w planTicks')
for(let [s,a] of Object.entries(rows))console.log(s,a.g,R(a.t/30/a.g),R(a.m/a.t),...[a.r,a.near,a.close,a.stuck,a.inactive].map(x=>R(100*x/a.t)),(a.f/a.g).toFixed(1),R(a.dist/a.f),R(100*a.far/a.f),a.p,a.k,a.d,a.self,a.w,(a.t*4/a.req).toFixed(1))
