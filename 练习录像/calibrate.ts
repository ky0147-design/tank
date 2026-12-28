import {contactTest} from './contact.ts'
import {readFileSync} from 'node:fs'
import {ContestantBot} from '../src/bots/contestant.ts'
const fmt=(x:number)=>x.toFixed(3)
const stats=new Map<string,number[]>()
function add(id:string,x:number){if(!stats.has(id))stats.set(id,[]);stats.get(id)!.push(x)}
const wrap=(x:number)=>Math.atan2(Math.sin(x),Math.cos(x))
const {abs,cos,sin}=Math
const dist=(a:any,b:any)=>Math.hypot(a.x-b.x,a.y-b.y)
for(let file of process.argv.slice(2)){
 const {frames,map,config}=JSON.parse(readFileSync(file,'utf8'))
 const decisions=JSON.parse(readFileSync(file.replace('.ttr.','.decisions.'),'utf8')).decisions
 const slot=config.players.findIndex((p:any)=>p.botId==='contestant')
 const commands:any[]=[]
 for(const d of decisions)if(d.id===slot){
   let t=d.tick
   for(const seg of d.segments)for(let i=0;i<seg.ticks;i++)commands[t++]=seg
 }
 const b:any=new ContestantBot()
 const list=frames.filter((f:any)=>f.state==='playing'&&f.tanks[slot].alive)
 if(!list.length)continue
 b.decide({observe:()=>({...list[0],match:{elapsed:0},self:list[0].tanks[slot],map}),tick:0})
 if(process.env.TEST){const v=contactTest(b.grid);b.grid.advance=v.advance.bind(v)}
 for(let j=0;j<list.length;j++) {
   const f=list[j],m=f.tanks[slot]
   if(j%12===0) {
    const steps=[2,8,20,38,52]
    for(const item of f.bullets) {
      if(item.kind || item.held!==undefined || !item.age)continue
      b.me=item
      const pts=[]
      b.add=(i,x,y)=>pts[i]={x,y}
      b.forecast(item.x,item.y,item.vx/140,item.vy/140,140,item.life,-1,item.bounces,1)
      for(const k of steps) {
        const f2=list[j+k]
        if(!f2 || f2.tick!==f.tick+4*k)continue
        const actual=f2.bullets.filter((v:any)=>v.owner===item.owner&&abs(v.age-item.age-k/30)<.001&&!v.kind&&!v.grace&&v.held===undefined)
        if(!actual.length)continue
        const err=!pts[k]?999:Math.min(...actual.map((x:any)=>dist(x,pts[k])))
        add('shell'+k,err)
      }
    }
   }
   if(m.charging || f.tanks.some((t:any)=>t.id!==slot&&t.alive&&dist(m,t)<66))continue
   const p={x:m.x,y:m.y,a:m.angle,c:cos(m.angle),s:sin(m.angle)}
   let wall=false
   for(let k=1;k<=15;k++) {
    const f2=list[j+k]
    if(!f2||f2.tick!==f.tick+4*k||f2.tanks[slot].charging||f2.tanks.some((t:any)=>t.id!==slot&&t.alive&&dist(p,t)<56))break
    const actual=f2.tanks[slot]
    let invalid=false
    for(let i=f2.tick-4;i<f2.tick;i++){
      const cmd=commands[i]
      if(!cmd){invalid=true;break}
      const a=p.a,x=p.x,y=p.y,steer=cmd.steer??0,drive=cmd.throttle??0
      if(b.grid.advance) b.grid.advance(p,steer,drive)
      else{
       p.a+=steer*.0325;p.c=cos(p.a);p.s=sin(p.a)
       p.x+=.9*drive*p.c;p.y+=.9*drive*p.s
       b.grid.fit(p)
      }
      if(abs(wrap(p.a-a)-steer*.0325)>.001||abs(dist(p,{x,y})-abs(drive*.9))>.01)wall=true
    }
    if(invalid)break
    if(k===1||k===4||k===15){
      const err=dist(p,actual)+abs(wrap(p.a-actual.angle))*24
      if(process.env.CASE && f.tick===Number(process.env.CASE) && k===1) {const v:any=contactTest(b.grid); const c={x:m.x,y:m.y,c:cos(m.angle),s:sin(m.angle),a:m.angle};console.log(file,m.x,m.y,m.angle,b.grid.edges[b.grid.cell(m.x,m.y)],v.sides[b.grid.cell(m.x,m.y)].toString(16),v.contact(c),v.depth,v.px,v.py,v.cx,v.cy,map.walls.filter((w:any)=>Math.max(w.x1-m.x,m.x-w.x2,w.y1-m.y,m.y-w.y2)<30).map((w:any)=>[w.x1,w.y1,w.x2,w.y2]))}
      if(process.env.DEBUG&&k===1&&err>1) console.log(f.tick,"err",fmt(err),"pos",fmt(m.x),fmt(m.y),fmt(m.angle),"pred",fmt(p.x),fmt(p.y),fmt(p.a),"act",fmt(actual.x),fmt(actual.y),fmt(actual.angle),commands[f.tick].throttle,commands[f.tick].steer)
      add('pose'+k,err)
      if(wall ||err>.01)add('wall'+k,err)
    }
   }
 }
}
for(let [name,arr] of stats){
 arr.sort((a,b)=>a-b)
 const n=arr.length
 console.log(name.padEnd(10),n,'mean',fmt(arr.reduce((s,v)=>s+v,0)/n),'p50/95/99/max',...[.5,.95,.99,1].map(v=>fmt(arr[Math.floor(v*(n-1))])),'>1px',arr.filter(v=>v>1).length)
}
