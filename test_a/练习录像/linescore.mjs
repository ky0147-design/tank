import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const results=[];
for(const tag of process.argv.slice(2)){
 const games=JSON.parse(gunzipSync(readFileSync('练习录像/track'+tag+'.summary.gz')));
 const tally={};
 for(const g of games) {
  const m=g.me,us=g.rec[m],other=g.rec[1-m],s=g.corridor,shot=s.first;
  const [x,y,,ammo]=g.history[0][1][m],e=g.history[0][1][1-m];
  const d=Math.hypot(x-e[0],y-e[1]), a=Math.abs((s.vertical?x:y)-s.station);
  const near=Math.abs((s.vertical?e[0]:e[1])-s.station);
  const miss=shot?Math.abs(shot.delta):1e3;
  const tags=['all',!shot?'none':miss<2?'line0':miss<5?'line1':miss<8?'line2':'line3',a<6?'weCenter':'weWall',d<110?'near':'far',near<6?'targetCenter':'targetWall',e[4]<.15?'ready':'cool',g.ids[1-m]];
  for(const key of tags){
    const z=tally[key]??={n:0,points:0,k:0,d:0,own:0,w:0,loss:0,hit:0,time:0,center:0};
    z.n++;z.points+=g.points;z.k+=us.k;z.d+=us.d;z.own+=us.self;z.w+=us.w;z.loss+=other.w;
    if(shot){z.hit++;z.time+=shot.tick;if(miss<2)z.center++;}
  }
 }
 results.push(new Map(games.map(g=>[g.seed,g.points])));
 console.log(tag,'cases pts kills deaths self won lost shots avgTick axis');
 for(const [key,q] of Object.entries(tally).sort((a,b)=>b[1].n-a[1].n)){
  if(q.n>12)console.log(key,q.n,q.points,q.k,q.d,q.own,q.w,q.loss,q.hit,(q.time/q.hit).toFixed(1),q.center);
 }
}
for(const z of results.slice(1)){
 const a=[...z].filter(([n])=>results[0].has(n)).map(([n,v])=>v-results[0].get(n));
 const sum=a.reduce((s,p)=>s+p,0),avg=sum/a.length;
 console.log('change n up down sum ci',a.length,a.filter(x=>x>0).length,a.filter(x=>x<0).length,sum,(1.96*Math.sqrt(a.reduce((s,p)=>s+(p-avg)**2,0)*a.length/(a.length-1))).toFixed(2));
}
