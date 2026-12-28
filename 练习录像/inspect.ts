import fs from 'node:fs'
import {ContestantBot} from '../src/bots/contestant.ts'
import {sweepWall} from '../src/geometry.ts'
const [file,id='contestant',startTime='',endTime='',dt='.14']=process.argv.slice(2)
const {frames,events,config,map}=JSON.parse(fs.readFileSync(file,'utf8'))
const ids=config.players.map(p=>p.botId)
const i=ids.indexOf(id)
const death=events.find(e=>e.event.id===i&&e.event.type==='destroy')?.tick??frames.at(-1).tick
const start=startTime?Number(startTime)*120:death-240,end=endTime?Number(endTime)*120:death
const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const r=Math.round
const deg=a=>(r(a*180/Math.PI)%360+540)%360-180
const pos=t=>r(t.x)+','+r(t.y)
const b:any=new ContestantBot()
let ts=-10,tot=0,n=0
const times=[]
for(const f of frames){
 if(f.tick>end || f.state!=='playing'||!f.tanks[i].alive)continue
 const t=f.tanks[i]
 const ctx={...f,match:{elapsed:f.elapsed},self:t,map}
 let notes=[],prev=b.next, all=0, last=-1, best=-1e6
 b.next=function(s,u,v,e){
   const op=prev.call(b,s,u,v,e)
   all++
   if(s.step!==last){notes.push({e,m:-1e8,hit:0,step:0,nd:0});last=s.step}
   const note=notes.at(-1)
   if(op.hit)note.nd++
   if(op.rank>note.m){note.m=op.rank;note.hit=op.hit;note.step=op.step;note.danger=op.danger;note.x=op.x;note.y=op.y}
   return op
 }
 const time=performance.now()
 const cmd=b.decide({observe:()=>ctx,tick:f.tick}).segments[0]
 const took=performance.now()-time
 times.push(took)
 b.next=prev
 if(f.tick<start || f.tick<ts+dt*120-.1)continue
 ts=f.tick
 console.log((ts/120).toFixed(2),pos(t),deg(t.angle),took.toFixed(2),'ms',cmd.throttle,cmd.steer.toFixed(1),cmd.fire?'F':'-', 'aim',b.aim.quality.toFixed(2),deg(b.aim.a),'goal',pos(b.waypoint), 'risk',b.minDanger,'n',all,notes.slice(-8).map(o=>o.e+(o.hit?'!'+o.hit:'~'+r(o.danger))+':'+o.nd).join(' '),notes.length?pos(notes.at(-1)):'')
}
times.sort((a,b)=>a-b)
console.log(times.length,times.reduce((n,s)=>n+s,0)/times.length,[.5,.95,.99,.999].map(f=>times[Math.floor(times.length*f)]),times.at(-1))
