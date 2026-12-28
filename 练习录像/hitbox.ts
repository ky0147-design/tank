import {ContestantBot} from '../src/bots/contestant.ts'
import {sweepTank} from '../src/geometry.ts'
import {readFileSync} from 'node:fs'
const b:any=new ContestantBot()
const pose={x:0,y:0,angle:0}
let total=0,miss=0,extra=0
b.me={shield:false}
const p={x:0,y:0,a:0,c:1,s:0,used:0,hit:0,danger:0,loss:0}
const v={x:0,y:0,id:1,weight:1,radius:(process.env.EXACT?-.44:0)}
b.dangers[8]=[v]
function check(x:number,y:number) {
 v.x=x;v.y=y;p.hit=0
 b.check(p,8,0,0,0)
 const actual=sweepTank(x,y,0,0,pose)!==null
 if(!p.hit&&actual)miss++
 if(p.hit&&!actual)extra++
 total++
}
for(let x=-20;x<=30;x+=.25)for(let y=-19;y<=19;y+=.25) check(x,y)
console.log('Grazing tests',{total,miss,extra})
total=0;miss=0;extra=0
for(const file of process.argv.slice(2)){
 const {frames,config}=JSON.parse(readFileSync(file,'utf8'))
 for(const f of frames)if(f.state==='playing')for(const t of f.tanks)if(t.alive)for(const v of f.bullets) {
   const x=v.x-t.x,y=v.y-t.y
   if(x*x+y*y>1024)continue
   check(x*Math.cos(t.angle)+y*Math.sin(t.angle),y*Math.cos(t.angle)-x*Math.sin(t.angle))
 }
}
console.log('Replay probes including muzzle and immunities',{total,miss,extra})
