import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const [type,...names]=process.argv.slice(2);
const f=n=>+n.toFixed(2);
for(const name of names){
 for(const g of JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.summary.gz')))){
  for(const x of g.gameEvents)if(x.type==='pickup'&&x.power===type&&x.id===g.me){
   const recs=g.gameEvents.filter(e=>e.tick>=x.tick&&e.tick<x.tick+1360&&(e.id===x.id||e.owner===x.id));
   const events=recs.map(e=>(e.type==='fire'&&e.target?Math.round(Math.hypot(e.target[0]-e.pose[0],e.target[1]-e.pose[1])):e.type+(e.type==='destroy'?(e.owner===x.id?'+':'-')+e.kind:''))+'@'+f((e.tick-x.tick)/120));
   const spikes=g.history.filter(([t,p,count],i,arr)=>i&&t>=x.tick&&t<x.tick+1700&&count-arr[i-1][2]>5);
   console.log(name,g.seed,f(x.tick/120),'spikes',spikes.map(x1=>f((x1[0]-x.tick)/120)).join(','),events.slice(0,9).join(' '));
  }
 }
}
