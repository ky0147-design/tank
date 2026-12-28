import {readFileSync,readdirSync} from 'node:fs'
import {ContestantBot} from '../src/bots/contestant.ts'
const files=process.argv.slice(2).flatMap(f=>f.endsWith('ttr.json')?[f]:readdirSync(f).filter(s=>s.endsWith('.ttr.json')).map(s=>f+'/'+s))
const r=Math.round, d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),deg=(t,b)=>Math.abs(Math.atan2(Math.sin(t.angle-Math.atan2(b.y-t.y,b.x-t.x)),Math.cos(t.angle-Math.atan2(b.y-t.y,b.x-t.x)))*180/Math.PI)
const stats={}
for(const file of files) {
 const {config,map,frames,events}=JSON.parse(readFileSync(file,'utf8'))
 const ids=config.players.map(p=>p.botId)
 const bot:any=new ContestantBot()
 const f=frames.find(f=>f.state==='playing'),slot=ids.indexOf('contestant')
 bot.decide({observe:()=>({...f,map,self:f.tanks[slot],match:{elapsed:f.elapsed}}),tick:f.tick})
 const g=bot.grid
 let at=0
 for(const {tick,event:e} of events){
   if(e.type!=='fire')continue
   while(at+1<frames.length && frames[at+1].tick<tick)at++
   const f=frames[at],f2=frames[at+1]
   if(!f2)continue
   const m=f.tanks[e.id]
   let b=f2.bullets.filter(b=>b.owner===m.id && b.age<.039 && b.bounces===0 && !b.kind)[0]
   let targets=f.tanks.filter(t=>t.alive&&t.team!==m.team).sort((a,b)=>d(a,m)-d(b,m))
   if(!targets.length || ['mine','laser','homing','frag','rail'].includes(m.power)) continue
   const n=targets[0]
   if(!b&&d(n,m)>65)continue
   const a=stats[ids[e.id]]??={n:0,kill:0,near:0,back:0,static:0,bounce:0,long:0,early:0,direct:0,returning:0,pred:0,angle:0,miss:0,threat:0,pursued:0,ammo:0,heated:0,empty:0}
   a.n++
   let x=b?.x??(m.x+27.75*Math.cos(m.angle)),y=b?.y??(m.y+27.75*Math.sin(m.angle))
   let u=b?b.vx/140:Math.cos(m.angle),v=b?b.vy/140:Math.sin(m.angle)
   let close=false,back=999,hit=999,nh=0,early=999,threat=999
   for(let j=0,total=0;j<9&&total<520;j++) {
    const l=g.cast(x,y,u,v,520-total),nx=g.nx,ny=g.ny
    for(const t of [m,...targets]){
      if(!j&&t===m)continue
      const h=Math.max(0,Math.min(l,(t.x-x)*u+(t.y-y)*v)),dist=Math.hypot(t.x-x-h*u,t.y-y-h*v)
      if(t===m){if(dist<20)back=Math.min(back,total+h);continue}
      if(dist<20 && total+h<hit) {hit=total+h;nh=j}
      if(dist<34) early=Math.min(early,total+h)
    }
    total+=l;x+=l*u+nx*.02;y+=l*v+ny*.02
    const z=2*(nx*u+ny*v)
    u-=z*nx;v-=z*ny
   }
   if(back<180)a.returning++
   if(hit<999){a.static++;a.bounce+=nh>0;a.direct+=nh===0;a.long+=hit>210;a.early+=hit<92}
   else if(early>390)a.miss++
   a.back+=back<hit
   a.near+=d(n,m)<115
   a.angle+=deg(m,n)<18
   a.pred+=deg(n,m)<24
   a.ammo+=m.ammo
   a.empty+=m.ammo<3
   a.heated+=f.elapsed>68
   if(b)for(let s=at+1;s<frames.length&&s<=at+62;s++){
      const f3=frames[s],age=(f3.tick-tick+1)/120
      const b3=f3.bullets.find(b=>b.owner===e.id && Math.abs(b.age-age)<.004)
      if(!b3)break
      for(const t of f3.tanks) if(t.alive && t.team!==m.team)threat=Math.min(threat,d(t,b3))
   }
   a.threat+=threat<41||!b
   a.pursued+=threat<29||!b
 }
}
console.log('name n nearest115 facing18 vs24 ammo ammo<3 late fixed direct reflect early long noThreat self180 selfFirst track41 track29')
for(const [name,a] of Object.entries(stats)){
 const pct=k=>r(a[k]/a.n*100)
 console.log(name,a.n,pct('near'),pct('angle'),pct('pred'),(a.ammo/a.n).toFixed(1),...['empty','heated','static','direct','bounce','early','long','miss','returning','back','threat','pursued'].map(pct))
}
