import {readFileSync,readdirSync} from 'node:fs'
import {ContestantBot} from '../src/bots/contestant.ts'
const {cos,sin,min,max,abs,atan2,sqrt}=Math
function clearance(dx:number,dy:number,c:number,s:number) {
 const u=dx*c+dy*s,v=abs(dy*c-dx*s)
 const q=max(u-13,-14-u,0),b=max(0,9-v,v-12),l=max(0,abs(u)-10),h=max(0,v-6),f=max(0,1.3-u,u-23.7),z=max(0,v-1.7)
 return min(sqrt(q*q+b*b)-4.7,sqrt(l*l+h*h)-5.7,sqrt(f*f+z*z)-4)
}
const files=process.argv.slice(2).flatMap(f=>f.endsWith('ttr.json')?[f]:readdirSync(f).filter(s=>s.endsWith('.ttr.json')).map(s=>f+'/'+s))
const r=Math.round, d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),deg=(t,b)=>Math.abs(Math.atan2(Math.sin(t.angle-Math.atan2(b.y-t.y,b.x-t.x)),Math.cos(t.angle-Math.atan2(b.y-t.y,b.x-t.x)))*180/Math.PI)
const stats={}
for(const file of files){
 const {frames,map,events,config}=JSON.parse(readFileSync(file,'utf8'))
 const ids=config.players.map(p=>p.botId)
 const b:any=new ContestantBot(),f=frames.find(f=>f.state==='playing'),slot=ids.indexOf('contestant')
 b.decide({observe:()=>({...f,map,self:f.tanks[slot],match:{elapsed:f.elapsed}}),tick:f.tick})
 const g=b.grid
 let at=0
 for(const {tick,event:e} of events) {
   if(e.type!=='fire')continue
   while(at+1<frames.length && frames[at+1].tick<tick)at++
   const f=frames[at],f2=frames[at+1]
   if(!f2)continue
   const m=f.tanks[e.id],name=ids[e.id]
   const item=f2.bullets.find(v=>v.owner===e.id&&v.age<.034&&!v.bounces)
   if(m.power && m.power!=='rapid')continue
   let target=f.tanks.filter(t=>t.team!==m.team&&t.alive).sort((a,b)=>d(a,m)-d(b,m))[0]
   if(!target||d(target,m)>165 || (target.magnet||target.aegis||target.camo))continue
   const a=stats[name]??=Array.from({length:6},()=>[0,0,0,0,0,0,0])
   const bullets=[]
   b.me=m
   b.add=(i,x,y)=>bullets.push({x,y})
   if(item) b.forecast(item.x-item.vx*item.age,item.y-item.vy*item.age,item.vx/140,item.vy/140,140,1,-1,0,7)
   else b.forecast(m.x+cos(m.angle)*27.75,m.y+sin(m.angle)*27.75,cos(m.angle),sin(m.angle),140,1,-1,0,7)
   let results=[]
   const start={x:target.x,y:target.y,a:target.angle,c:cos(target.angle),s:sin(target.angle)}
   for(let steer=-1;steer<=1;steer++) for(let drive=-1;drive<=1;drive++) {
    const p={...start}
    let margin=999
    for(let i=0;i<bullets.length;i++){
     const q=bullets[i]
     g.arc(p,steer,drive,i<10)
     margin=min(margin,clearance(q.x-p.x,q.y-p.y,p.c,p.s))
     if(margin<0)break
    }
    results.push(margin)
   }
   const hit=results.filter(v=>v<.01).length
   const bin=hit===9?5:Math.floor(hit/2)
   const row=a[bin]
   row[0]++;row[1]+=d(m,target)
   row[2]+=deg(target,m)
   row[3]+=target.cooldown
   const kill=events.some(({tick:t,event:z})=>t>=tick&&t<tick+120&&z.type==='destroy'&&z.owner===m.id&&z.id===target.id)
   row[4]+=kill
   row[5]+=deg(m,target)<20
   row[6]+=deg(target,m)<45
   if(process.env.DETAIL && (kill || hit>=8)) console.log(name, (tick/120).toFixed(1),'vs',ids[target.id],r(d(m,target))+'px',r(deg(m,target)),r(deg(target,m)),r(target.cooldown*120),hit,kill?'K':'-')
 }
}
for(let [name,arr] of Object.entries(stats)) {
 console.log(name,arr.map(([n,d,t,c,k,f,s])=>n?r(d/n)+'px '+r(t/n)+'° '+r(c/n*120)+'cd '+r(100*f/n)+'%front '+r(100*s/n)+'%vs '+k+'/'+n:'-').join(' | '))
}
