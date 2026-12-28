import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const d=(a,x,y)=>Math.hypot(a[0]-x,a[1]-y);
function path(map,x,y){
 const c=y/64-0.5,z=x/64-0.5;
 const goal=map.cols*c+z;
 const dis=Array(map.cells.length).fill(500);dis[goal]=0;
 const q=[goal];for(const i of q){
  const cell=map.cells[i];
  for(let j=0;j<4;j++)if(!cell.walls[j]){
    const n=i+[-map.cols,1,map.cols,-1][j];
    if(dis[n]>dis[i]+1){dis[n]=dis[i]+1;q.push(n)}
  }
 }
 return (a)=>a?dis[Math.floor(a[1]/64)*map.cols+Math.floor(a[0]/64)]:999;
}
for(const name of process.argv.slice(2)){
 const data=JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.summary.gz')));
 const stock=JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.json.gz')));
 for(const g of data){
  const map=stock.find(s=>s.map.seed===g.seed)?.map;
  if(!map)continue;
  const found=new Set();
  for(const [tick,state,nb,list] of g.history){
   const m=state[g.me];if(!m)break;
   for(const [type,x,y] of list){
    const key=type+x+','+y;
    if(found.has(key))continue;found.add(key);
    const end=g.gameEvents.find(e=>e.tick>=tick&&e.type==='pickup'&&e.power===type&&e.tick<tick+1920);
    const p=path(map,x,y);
    const ds=state.map(p);
    const best=Math.min(...ds),i=ds.indexOf(best);
    const us=Math.min(...g.history.filter(t=>t[0]>=tick&&t[1][g.me]&&t[0]<(end?.tick??tick+1900)).map(t=>p(t[1][g.me])));
    const close=Math.round(Math.min(...state.filter((t,j)=>t&&j!==g.me).map(t=>d(t,m[0],m[1]))));
    console.log(g.seed,(tick/120).toFixed(0),type,'us / nearest',p(m),best,g.ids[i],'nearEnemy',close,'got',end?g.ids[end.id]:'-',end?((end.tick-tick)/120).toFixed(2):'-','minSteps',us);
   }
  }
 }
}
