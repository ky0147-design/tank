import {readFileSync} from 'node:fs'
import {ContestantBot} from '../src/bots/contestant.ts'
const t=()=>performance.now()
const stats=[]
const raw=process.argv.slice(2)
for(let file of raw){
 const {frames,map,config}=JSON.parse(readFileSync(file,'utf8'))
 const slot=config.players.findIndex(p=>p.botId==='contestant')
 const b:any=new ContestantBot()
 let view:any
 let start=0
 for(const k of ['opponents','hazards','navigate','gun','plan','activate']) {
   const fn=b[k]
   b[k]=function(...a) {
     const x=t(),r=fn.apply(b,a)
     view[k]=t()-x;return r
   }
 }
 for(const f of frames){
   if(f.state!=='playing'||!f.tanks[slot].alive)continue
   const ct={...f,map,self:f.tanks[slot],match:{elapsed:f.elapsed}}
   const context={tick:f.tick,observe:()=>ct}
   view={at:f.elapsed,file:file.split('/').at(-1),n:f.bullets.length}
   start=t()
   const result=b.decide(context)
   view.total=t()-start
   view.enemies=b.rivals.length
   view.min=b.minDanger
   view.cmd=result.segments.map(s=>s.ticks).reduce((a,x)=>x+a,0)
   stats.push(view)
 }
}
for(let k of ['opponents','hazards','navigate','gun','plan','activate','total']) {
 const series=stats.map(x=>x[k]).sort((x,y)=>x-y)
 const n=series.length
 console.log(k,'n='+n,'mean,median,p95,p99,p99.9,max',...[series.reduce((a,x)=>a+x,0)/n,...[.5,.95,.99,.999,1].map(q=>series[Math.floor(q*(n-1))])].map(n=>n.toFixed(3)))
}
for(const x of stats.sort((x,y)=>y.total-x.total).slice(0,4))console.log(Object.entries(x).map(([k,v])=>k+'='+(typeof v==='number'?+v.toFixed(3):v)).join(' '))
