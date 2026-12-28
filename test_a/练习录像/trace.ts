import { Arena } from '../src/bots/contestant.ts';
import { readFileSync,readdirSync } from 'node:fs';
const groups=[1,5,15,30,50];
const err=groups.map(()=>[]);
for(const dir of process.argv.slice(2)) for(const f of readdirSync(dir).filter(file=>file.endsWith('.ttr.json'))){
 const {map,frames}=JSON.parse(readFileSync(dir+'/'+f,'utf8'));
 const a=new Arena(map);
 for(let i=0;i<frames.length;i+=3){
  const frame=frames[i];if(frame.state!=='playing')continue;
  let k=0;
  for(const b of frame.bullets){
   if(b.kind||b.held!==undefined)continue;
   let x=b.x,y=b.y,c=b.vx/140,s=b.vy/140,prev=0;
   for(let j=0;j<groups.length;j++){
    const h=groups[j],then=frames[i+h];
    if(!then)break;
    const dt=(then.tick-frame.tick)/120;
    let left=140*(dt-prev);
    for(let step=0;step<20;step++){
     const l=a.ray(x,y,c,s,left);
     if(l===1e6){x+=left*c;y+=left*s;break;}
     const p=2*(c*a.nx+s*a.ny);
     x+=c*l+.02*a.nx;y+=s*l+.02*a.ny;left-=l;c-=p*a.nx;s-=p*a.ny;
    }
    prev=dt;
    const same=then.bullets.filter(t=>t.owner===b.owner&&!t.kind&&t.held===undefined&&Math.abs(t.age-b.age-dt)<1e-4);
    if(!same.length)break;
    const d=Math.min(...same.map(t=>Math.hypot(x-t.x,y-t.y)));
    if(d>.1 && j===0 && err[0].filter(n=>n>.1).length<3)console.log('diff',map.seed,frame.tick,d,b.x,b.y,b.vx,b.vy);
    err[j].push(d);
   }
  }
 }
}
for(let k=0;k<groups.length;k++){
 const z=err[k].sort((a,b)=>a-b);
 console.log(groups[k]*4,z.length,z.filter(e=>e>.025).length,'err percentile',z[Math.floor(z.length*.9999)],z[z.length-1]);
}
