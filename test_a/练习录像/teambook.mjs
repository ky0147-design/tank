import {readFileSync} from 'node:fs';import {gunzipSync} from 'node:zlib';
const f=(x,n=0)=>Number(x.toFixed(n)),range=(p,q)=>p&&q?Math.hypot(p[0]-q[0],p[1]-q[1]):Infinity;
for(const tag of process.argv.slice(2)){
 const data=JSON.parse(gunzipSync(readFileSync('练习录像/'+tag+'.summary.gz')));
 console.log(tag);
 for(const g of data){
  const m=g.me,me=g.rec[m],label=i=>i===m?'M':g.rec[i].team===me.team?'F':g.ids[i].slice(0,3);
  const ally=g.rec.findIndex((t,i)=>i!==m&&t.team===me.team);
  const enemy=g.rec.map((t,i)=>t.team!==me.team?i:-1).filter(i=>i!==-1);
  const first=g.gameEvents.find(x=>x.type==='destroy');
  const frame=g.history.findLast(h=>h[0]<=(first?.tick??1e8))?.[1];
  const ds=frame?[range(frame[m],frame[ally]),...enemy.map(i=>range(frame[m],frame[i]))].map(x=>f(x)).join('/'):0;
  let danger=0,near=0,alone=0,over=0,duel=0,dive=0,rear=0,cross=0,all=0,spread=0;
  for(const [tick,a] of g.history){
   if(!a[m])break;
   const d=enemy.map(i=>range(a[m],a[i])).sort((a,b)=>a-b);
   all++;
   if(a[ally]){
    const ad=enemy.map(i=>range(a[ally],a[i])).sort((a,b)=>a-b);
    if(ad[0]<180&&d[0]>300)rear++;
    if(d[0]<180&&ad[0]>300)dive++;
    if(d[0]<180&&ad[0]<180)cross++;
    spread+=range(a[ally],a[m]);
   }else if(d[1]!==Infinity)alone++;
   if(d[1]<200)over++;
   if(d[1]!==Infinity&&d[0]<150)danger++;
   if(d[0]<150&&d[1]===Infinity)duel++;
   if(d[0]<160)near++;
  }
  const events=g.gameEvents.filter(x=>x.type==='destroy').map(x=>label(x.owner)+'>'+label(x.id)+'@'+f(x.tick/120,1)).join(' ');
  console.log(g.seed,g.points,g.ids[ally],enemy.map(i=>g.ids[i]).join('/'),events,'|',ds,'|times',[all*.2,alone*.2,danger*.2,over*.2,dive*.2,rear*.2,cross*.2].map(x=>f(x)).join('/'));
 }
}
