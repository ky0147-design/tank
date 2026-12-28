import fs from 'node:fs'
const files=process.argv.slice(2).flatMap(f=>f.endsWith('ttr.json')?[f]:fs.readdirSync(f).filter(s=>s.endsWith('.ttr.json')).map(s=>f+'/'+s))
const r=Math.round,d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),deg=(t,b)=>Math.abs(Math.atan2(Math.sin(t.angle-Math.atan2(b.y-t.y,b.x-t.x)),Math.cos(t.angle-Math.atan2(b.y-t.y,b.x-t.x)))*180/Math.PI)
const stats={}
const fmt=t=>(t/30).toFixed(1)
for(let file of files){
 const {frames,config,events,map}=JSON.parse(fs.readFileSync(file)),ids=config.players.map(p=>p.botId)
 for(const name of ['contestant','astra63','opus56','fable52','sonnet56']) {
   let i=ids.indexOf(name)
   if(i<0)continue
   const s=stats[name]??={f:0,g:0,heat:0,high:0,behind:0,close:0,vs:0,far:0,first:0,stranded:0,shot:0,whiff:0,reload:0,buff:0,closeBuff:0,hit:0,early:0,dry:0,back:0,last:0,acc:0,dead:0,items:0,wp:0,push:0}
   s.g++
   let fts=[], cur=-1,duration=0,contact=-1,alive=0,delta=0
   let ref=null
   for(const f of frames){
    let t=f.tanks[i]
    if(f.state!=='playing'||!t.alive)continue
    const all=f.tanks.filter(t2=>t2.team!==t.team&&t2.alive).sort((a,b)=>d(t,a)-d(t,b))
    if(!all.length)continue
    const o=all[0],gap=d(t,o),facing=deg(t,o)
    let meBuff=t.shield||t.aegis||t.camo||t.magnet||t.kit
    s.f++;alive++
    if(meBuff)s.buff++
    if(!ref||d(ref,t)>24) {ref=t;delta=0}
    else delta++
    if(delta>40)s.stranded++
    if(all.length===1)s.last++
    if(all.filter(x=>d(x,t)<215).length>1)s.heat++
    if(t.ammo<2)s.dry++
    if(gap>290)s.far++
    if(gap<170){
      s.vs++
      if(o.shield || o.magnet||o.aegis||o.kit)s.high++
      if(meBuff)s.closeBuff++
      if(facing>106)s.back++
      if(t.throttle>0&&facing<30)s.push++
      if(contact<0)contact=f.tick
      if(cur===o.id)duration++
      else{
         if(duration>60)fts.push(ids[cur]+' '+fmt(duration))
         cur=o.id;duration=1
      }
      if(gap<95){
        s.close++
        if(t.cooldown>.1 || !t.ammo)s.reload++
        if(facing<20&&!t.cooldown&&t.ammo)s.acc++
        if(facing>85)s.behind++
      }
    }else if(duration){
      if(duration>60)fts.push(ids[cur]+' '+fmt(duration))
      duration=0;cur=-1
    }
    if(f.powerups.length) {
      const p=f.powerups[0]
      if(d(p,t)<150)s.wp++
    }
   }
   if(duration>60)fts.push(ids[cur]+' '+fmt(duration))
   if(process.env.LOG && ['contestant','opus56'].includes(name))console.log(name,fmt(alive),fts.join(', '))
   s.first+=Math.max(0,contact/120)
   for(const {event:e,tick} of events){
     if(e.type==='destroy'&&e.owner===i&&e.id!==i){s.hit++;s.early+=tick<3600}
     if(e.type==='destroy'&&e.id===i)s.dead++
     if(e.type==='fire'&&e.id===i)s.shot++
     if(e.type==='pickup'&&e.id===i)s.items++
   }
 }
}
console.log('name games alive first %multi %stuck %duel %dry %buff %far %<170 %<95 %back170 %push170 %reload95 %face95 %back95 kills km30 deaths shots items')
for(const [n,a] of Object.entries(stats))console.log(n,a.g,fmt(a.f/a.g),r(a.first/a.g),...['heat','stranded','last','dry','buff','far','vs','close'].map(k=>r(a[k]/a.f*100)),r(a.back/a.vs*100),r(a.push/a.vs*100),...['reload','acc','behind'].map(k=>r(a[k]/a.close*100)),a.hit,a.early,a.dead,a.shot,a.items)
