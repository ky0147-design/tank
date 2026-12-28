import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const rows=process.argv.slice(2).flatMap(n=>JSON.parse(gunzipSync(readFileSync('练习录像/'+n+'.summary.gz'))));
const f=(x)=>+x.toFixed(2);
const acc={};
for(const g of rows){
 const m=g.me,ally=g.rec.findIndex((r,i)=>i!==m&&r.team===g.rec[m].team),enemy=g.rec.map((r,i)=>r.team!==g.rec[m].team?i:-1).filter(i=>i>=0);
 const name=i=>i===m?'self':i===ally?'ally':'enemy';
 const death=g.gameEvents.find(e=>e.type==='destroy');
 const a=g.history[0][1],old=g.history.findLast(s=>s[0]<=(death?.tick??1e6))?.[1]??a;
 const dist=(i,j,p=a)=>p[i]&&p[j]?Math.hypot(p[i][0]-p[j][0],p[i][1]-p[j][1]):1e6;
 const near=(i,p=a)=>Math.min(...enemy.map(j=>dist(i,j,p)));
 const t=(death?.tick??14400)/120;
 const keys=['total','diesFirst:'+(death?name(death.id):'-'),'firstDeath:'+(t<12?'early':t<30?'mid':'late'),'startDist:'+(near(m)<360?'close':near(m)<630?'mid':'far')];
 if(ally>=0) {
   const lead=near(m)-near(ally);
   keys.push('teamStart:'+(dist(m,ally)<490?'close':dist(m,ally)<790?'mid':'far'),
   'teamDeath:'+(dist(m,ally,old)<280?'close':dist(m,ally,old)<570?'mid':'far'),
   'firstNear:'+(lead< -130?'me':lead>130?'ally':'same'));
   if(death)keys.push('firstBy:'+(name(death.owner)));
 }
 if(death&&death.id===m)keys.push('lostTo:'+g.ids[death.owner]);
 for(const key of keys){
  const row=acc[key]??={n:0,pts:0,k:0,d:0,w:0,t:0,own:0,ak:0};
  row.n++;row.pts+=g.points;row.k+=g.rec[m].k;row.d+=g.rec[m].d;row.w+=g.rec[m].w;row.t+=t;row.own+=g.rec[m].self;row.ak+=g.rec[ally]?.k??0;
 }
}
for(const [k,s] of Object.entries(acc).sort((a,b)=>a[0].localeCompare(b[0])))console.log(k,s.n,'avg',f(s.pts/s.n),'k/d/w/ally',s.k,s.d,s.w,s.ak,'firstdeath',f(s.t/s.n));
