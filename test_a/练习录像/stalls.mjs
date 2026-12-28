import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const len=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const deg=a=>Math.round(Math.abs(Math.atan2(Math.sin(a),Math.cos(a)))*180/Math.PI);
for(const source of process.argv.slice(2)){
 const games=JSON.parse(gunzipSync(readFileSync('练习录像/'+source+'.summary.gz')));
 let silent=0,stops=0,contact=0,aggressive=0,turning=0;
 const examples=[];
 for(const g of games) {
  const m=g.me,q=g.rec[m];
  for(let i=0;i<g.history.length;i++) {
   const [tick,state]=g.history[i],cur=state[m];if(!cur)break;
   let j=i+1,v=0,r=0;
   for(;j<g.history.length && g.history[j][1][m] && len(cur,g.history[j][1][m])<24;j++){
    const a=g.history[j-1][1][m],b=g.history[j][1][m];
    v+=len(a,b);r+=deg(a[2]-b[2]);
   }
   if(j-i<11)continue;
   const end=g.history[j-1][0];
   const shots=g.gameEvents.filter(e=>e.type==='fire'&&e.id===m&&e.tick>=tick&&e.tick<end).length;
   let gas=0,total=0;
   for(const [t,d] of g.myMoves) if(t>=tick&&t<end)for(const seg of d){total+=seg.ticks;gas+=seg.ticks*Math.abs(seg.throttle)}
   const d=Math.min(...state.filter((a,j)=>a&&j!==m&&g.rec[j].team!==q.team).map(a=>len(cur,a)));
   const rate=gas/(total||1), speed=v/(.9*(end-tick));
   const kind=rate>.55 && speed<.35?'blocked':shots?'fire':r>150?'turn':'still';
   if(!shots)silent++;if(kind==='blocked')contact++;if(kind==='turn')turning++;if(kind==='fire')aggressive++;
   stops++;
   if(kind==='blocked'||(!shots&&kind==='still'))examples.push(g.seed+'@'+(tick/120).toFixed(1)+' '+((end-tick)/120).toFixed(1)+'s '+kind+' d'+Math.round(d)+' v'+Math.round(speed*100)+'% drive'+Math.round(rate*100)+'% '+shots+' fired');
   i=j-1;
  }
 }
 console.log(source,games.length,{stops,silent,contact,turning,aggressive},examples.slice(0,5));
}
