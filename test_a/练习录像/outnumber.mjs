import {generateMap} from '../src/engine.ts';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const [mode="solo",...names]=process.argv.slice(2);
const bucket={},defeatseq={};
const yards=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const diff=(x,y)=>Math.abs(Math.atan2(Math.sin(x-y),Math.cos(x-y)));
const map=(f,m)=>m.cells[Math.floor(f[1]/64)*m.cols+Math.floor(f[0]/64)];
function visible(a,b,m) {
  let x=Math.floor(a[0]/64),y=Math.floor(a[1]/64);
  const dx=b[0]-a[0],dy=b[1]-a[1],u=dx>0?1:-1,v=dy>0?1:-1;
  for(let i=0;i<50;i++){
    const c=m.cells[y*m.cols+x];
    const s=!dx?Infinity:((x+(u>0?1:0))*64-a[0])/dx,t=!dy?Infinity:((y+(v>0?1:0))*64-a[1])/dy;
    if(Math.min(s,t)>1)break;
    if(s<t){if(c.walls[u>0?1:3])return false;x+=u;}
    else {if(c.walls[v>0?2:0])return false;y+=v;}
  }
  return true;
}
let n=0;
for(const name of names){
 const read=s=>JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.'+s+'.gz')));
 const games=read('summary'),maps=new Map(read('json').map(w=>[w.map.seed,w.map]));
 for(const g of games) {
   const id=g.me, team=g.rec[id].team, foes=g.rec.map((t,i)=>[t,i]).filter(([t])=>t.team!==team).map(([t,i])=>i);
   if(mode==='solo'&&foes.length!==3)continue;
   if(mode==='all'&&foes.length<2)continue;
   const m=generateMap('wide','balanced',g.seed),old=maps.get(g.seed);
   if(old&&JSON.stringify(old.cells)!==JSON.stringify(m.cells))throw Error(name+': '+g.seed);
   n++;
   const ds=g.gameEvents.filter(e=>e.type==='destroy'),last=ds.find(e=>e.id===id);
   if(last) {
     const e=foes.filter(i=>!ds.some(d=>d.id===i&&d.tick<last.tick));
     const seq=e.length+' left';
     const kind=last.kind==='normal'?(last.age<.4?'quick':last.b?'bounce':'direct'):last.kind;
     const k=defeatseq[seq]??={n:0};
     k.n++;k[kind]=(k[kind]||0)+1;
   }
   for(const [t,q,nb,loot] of g.history) {
     const c=q[id];if(!c)continue;
     const enemies=foes.filter(i=>q[i]).map(i=>q[i]).sort((a,b)=>yards(c,a)-yards(c,b));
     if(!enemies.length)continue;
     const target=enemies[0],d=yards(c,target),s=enemies[1]?yards(c,enemies[1]):1e4;
     const near=enemies.filter(o=>yards(o,c)<235&&visible(c,o,m));
     const covered=c[6]||c[7];
     const cell=map(c,m),nw=cell.walls.filter(Boolean).length;
     const dt=1.6*120;
     const dying=last&&last.tick>t&&last.tick<=t+dt?1:0;
     const k=ds.filter(e=>foes.includes(e.id)&&e.tick>t&&e.tick<=t+dt).length;
     const kills=ds.filter(e=>foes.includes(e.id)&&e.owner===id&&e.tick>t&&e.tick<=t+dt).length;
     const shot=g.gameEvents.some(e=>e.id===id&&e.type==='fire'&&e.tick>t&&e.tick<=t+dt)?1:0;
     const angle=Math.atan2(target[1]-c[1],target[0]-c[0]);
     const center=(lo,hi,x)=>x<lo?'<'+lo:x<hi?lo+'..'+hi:'>'+hi;
     const keys=['all','enemies '+enemies.length,covered?'shielded':'unshielded'];
     if(enemies.length>1&&!covered&&d<235){
       const nt=near.length,same=nt>=2?'cross':'single';
       const many=nb>=12;
       const turn=diff(angle,c[2])<.4?'aim':'back';
       const theirs=diff(angle+Math.PI,target[2])<.4?'aim':'back';
       keys.push('close',same,'second '+center(165,290,s),'nearest '+center(100,175,d),'sight '+nt,'wall '+nw,'count '+center(7,14,nb),'bulletrate '+center(2.5,4.8,nb/(enemies.length+1)),turn+' vs '+theirs,same+(many?' crowded':' quiet'));
       if(s<255){
         const a=diff(angle,Math.atan2(enemies[1][1]-c[1],enemies[1][0]-c[0]));
         keys.push('split '+center(.68,1.9,a));
       }
     }
     for(const key of keys){
       const z=bucket[key]??={n:0,death:0,k:0,kil:0,f:0};
       z.n++;z.death+=dying;z.k+=k;z.kil+=kills;z.f+=shot;
     }
   }
 }
}
console.log(mode,'games',n,defeatseq);
console.log('class / samples / deaths, own kills, all enemy deaths within 1.6s per 100 samples / kd / fired pct');
for(const key of Object.keys(bucket).sort()){
 const v=bucket[key];
 console.log(key,v.n,...[v.death,v.kil,v.k].map(x=>(100*x/v.n).toFixed(1)),(v.kil/Math.max(1,v.death)).toFixed(2),Math.round(100*v.f/v.n));
}
