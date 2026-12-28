import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const val=(n,d)=>Number((n/Math.max(d,1)).toFixed(2));
const diff=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b))),len=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const teamScore=(g)=>{const id=g.me;return g.rec.filter(r=>r.team===g.rec[id].team).reduce((n,r)=>n+r.k,0)+2*g.rec[id].w};
for(const source of process.argv.slice(2)){
 const games=JSON.parse(gunzipSync(readFileSync('练习录像/'+source+'.summary.gz')));
 const s={n:0,points:0,k:0,w:0,d:0,own:0,friend:0,byFriend:0,t:0,shots:0,ready:0,empty:0,close:0,still:0,stuck:0,long:0,lost:0,rt:0,enemyClose:0,nearDeath:0,quick:0,early:0,over:0,exposed:0,distant:0,expired:0,half:0,low:0,react:0,cpu:0,slow:0,shielded:0,ray:0,homing:0};
 const kills=Array(5).fill(0),deaths=Array(5).fill(0),items={},by={},picks={},deaders=[];
 const streaks=[];
 for(const g of games) {
  const m=g.me,q=g.rec[m];s.n++;s.points+=teamScore(g);s.k+=q.k;s.w+=q.w;s.d+=q.d;s.own+=q.self;s.t+=q.dt;s.shots+=q.shots;s.empty+=q.empty;s.close+=q.close;s.still+=q.still;s.ready+=q.armed;
  s.cpu+=q.mean;s.react+=q.react;s.slow=Math.max(s.slow,q.longest);s.over+=q.miss;
  for(const t of q.items)items[t]=(items[t]||0)+1;
  let start=0,stall=0,st=0,dmg=false,intervened=false;
  for(let i=0;i<g.history.length;i++){
   const [tick,all]=g.history[i],p=all[m];if(!p)break;
   const enemy=all.filter((o,k)=>o&&g.rec[k].team!==q.team).sort((a,b)=>len(p,a)-len(p,b))[0];if(!enemy)break;
   if(len(p,enemy)<160)s.enemyClose++;
   if(p[3]<=2)s.low++;
   if(len(p,enemy)>300)s.distant++;
   if(len(p,g.history[start][1][m])>24)start=i;
   if(i-start>=8)s.stuck+=.2;
   if(i-start>stall){stall=i-start;st=start;}
  }
  if(stall>=10){s.long++;streaks.push(g.seed+'@'+(st*.2).toFixed(1)+'-'+(stall*.2).toFixed(1));}
  for(const e of g.gameEvents)if(e.type==='destroy'){
   if(e.owner===m&&e.id!==m && g.rec[e.id].team===q.team)s.friend++;
   if(e.id===m){
    const j=g.ids[e.owner];by[j]=(by[j]||0)+1;
    if(q.team===g.rec[e.owner].team&&e.owner!==m)s.byFriend++;
    if(e.tick/120<15)s.early++;if(e.age<.28)s.quick++;
    if(e.d<95)s.nearDeath++;
    if(e.b>0)s.rt++;
    if(!e.m[3])s.expired++;
    if(e.m[4]>0)s.half++;
    if(e.kind==='homing')s.homing++;
    if(e.kind==='?')s.ray++;
    if(e.m[6]||e.m[7])s.shielded++;
   }
   const a=e.age<.25?0:e.age<.6?1:e.age<1.5?2:e.age<3?3:4;
   if(e.id===m)deaths[a]++;
   if(e.owner===m&&q.team!==g.rec[e.id].team)kills[a]++;
  }
 }
 const mu=s.points/s.n;
 const se=Math.sqrt(games.reduce((v,g)=>v+(teamScore(g)-mu)**2,0)/s.n/Math.max(1,s.n-1));
 console.log(source,'n',s.n,'pts',s.points,'avg',mu.toFixed(2),'+/-',(1.96*se).toFixed(2),'k/d/w',s.k,s.d,s.w,'self',s.own,'ally',s.friend,s.byFriend,'alive',val(s.t,s.n*10),'cpu',val(s.cpu,s.react),s.slow.toFixed(1),s.over);
 console.log('per 10s shots',val(s.shots*100,s.t),'pct empty/low/idle/close/ready',val(s.empty*100,s.t),val(s.low*200,s.t),val(s.still*100,s.t),val(s.close*100,s.t),val(s.ready*100,s.close),'long stalls',s.long,'per game',val(s.stuck,s.n),streaks.slice(0,6).join(', '));
 console.log('death early/near/rebound/noammo/cd/homing/?',s.early,s.nearDeath,s.rt,s.expired,s.half,s.homing,s.ray,'flight KD <.25/.6/1.5/3/>3',kills.join('/'),deaths.join('/'));
 console.log('items',JSON.stringify(items),'by',JSON.stringify(by));
}
