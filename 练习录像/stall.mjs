import fs from 'node:fs'
for(let file of process.argv.slice(2)){
 const {frames,config,events,map}=JSON.parse(fs.readFileSync(file))
 const ids=config.players.map(p=>p.botId),slot=ids.indexOf('contestant'),pos=t=>Math.round(t.x)+','+Math.round(t.y)
 const a=frames.filter(f=>f.state==='playing'&&f.tanks[slot].alive), d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
 let total=0, span=[]
 for(let i=0;i<a.length;i++){
   let j=i+1;while(j<a.length&&d(a[i].tanks[slot],a[j].tanks[slot])<24)j++
   if(j-i>75) {
    let m=a[i].tanks[slot],fr=a[j-1],e=fr.tanks.filter(o=>o.team!==m.team&&o.alive).sort((x,y)=>d(x,m)-d(y,m))[0]
    span.push((a[i].tick/120).toFixed(1)+'-'+(fr.tick/120).toFixed(1)+'@'+pos(m)+' vs'+(e?ids[e.id]+' '+pos(e):'none'))
    total+=j-i;i=j-1
   }
 }
 console.log(file.split('/').at(-1).split('-round')[0],Math.round(a.length/30)+'s','stalled',Math.round(total/30)+'s',span.join(' / '))
}
