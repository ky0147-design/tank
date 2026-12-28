import fs from 'node:fs'
const [file,id='contestant',startTime='',endTime='',dt='.14',see='125']=process.argv.slice(2)
const {frames,events,config,map}=JSON.parse(fs.readFileSync(file))
const ids=config.players.map(p=>p.botId)
const i=ids.indexOf(id)
const death=events.find(e=>e.event.id===i&&e.event.type==='destroy')?.tick??frames.at(-1).tick
const start=startTime?Number(startTime)*120:death-250,end=endTime?Number(endTime)*120:death
const rad=Number(see)
const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const r=Math.round
const deg=a=>(r(a*180/Math.PI)%360+540)%360-180
const pos=t=>r(t.x)+','+r(t.y)
const tr=t=>pos(t)+'∠'+deg(t.angle)+' '+(t.throttle<0?'-':t.throttle>0?'+':'=')+(t.steer<0?'L':t.steer>0?'R':'|')+' '+(t.power??'')+(t.cooldown>0?r(t.cooldown*120):'*')
let ts=-10
const cell=frames.findLast(f=>f.tick<=end).tanks[i]
const x1=Math.max(0,(cell.x>>6)-4), x2=Math.min(19,x1+8),y1=Math.max(0,(cell.y>>6)-3),y2=Math.min(9,y1+6)
console.log('Time',start/120,'to',end/120,'death',death/120,'position',pos(cell))
for(let y=y1;y<=y2;y++){
 let a='',b=''
 for(let x=x1;x<=x2;x++){
   const c=map.cells[x+y*20],w=c.walls
   a+='+'+(w[0]?'-----':'     '); b+=(w[3]?'|':' ')+((x===cell.x>>6&&y===cell.y>>6)?'  X  ':String(x*64).padStart(5))
   if(x===x2)b+=w[1]?'|':' '
 }
 console.log((y*64+'').padStart(4),a+'+');console.log('    ',b)
}
for(const f of frames){
 if(f.tick<start || f.tick>end || f.tick<ts+dt*120-.1 || f.state!=='playing')continue
 ts=f.tick
 const t=f.tanks[i]
 const enemies=f.tanks.filter(o=>o.id!==i&&o.alive).sort((a,b)=>d(a,t)-d(b,t)).slice(0,Number(process.env.ENEMIES??1))
 const bullets=f.bullets.filter(b=>d(t,b)<rad).sort((a,b)=>d(a,t)-d(b,t))
 console.log((ts/120).toFixed(2),tr(t),'/',enemies.map(x=>tr(x)).join(' '),'/',bullets.map(b=>(b.owner===i?'o':'x')+pos(b)+'∠'+deg(Math.atan2(b.vy,b.vx))+'@'+b.bounces).join(' '))
}
