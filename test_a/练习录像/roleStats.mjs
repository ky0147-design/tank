import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
for(const label of process.argv.slice(2)){
 const games=label.split(',').flatMap(n=>JSON.parse(gunzipSync(readFileSync('练习录像/'+n+'.summary.gz'))));
 const groups={};
 for(const g of games){
  const me=g.rec[g.me],team=me.team,ally=g.rec.find(r=>r!==me&&r.team===team);
  const events=g.gameEvents.filter(x=>x.type==='destroy'),foe=e=>g.rec[e.id].team!==team;
  const fall=events[0],mine=fall?.id===g.me,first=fall?(mine?'me':foe(fall)?'them':'ally'):'neither';
  const later=events.find(e=>e.id===g.me),killed=events.filter(e=>e.owner===g.me&&foe(e));
  const friendly=events.filter(e=>e.owner===g.me&&e.id!==g.me&&!foe(e));
  for(const k of ['all',first,ally?.name||'solo','spawn'+g.me]){
    const s=groups[k]??={n:0,pts:0,own:0,other:0,win:0,self:0,friend:0,death:0,deadly:0,meet:0};
    s.n++;s.pts+=g.points;s.own+=me.k;s.other+=ally?.k||0;s.win+=me.w;s.self+=me.self;
    s.friend+=friendly.length;s.death+=me.d;
    s.deadly+=killed.filter(e=>e.tick>=(later?.tick??1e5)).length;
    s.meet+=fall?.tick/120||120;
  }
 }
 console.log(label,'group n pts us ally survive self friend death after-death avg-first');
 for(const [name,r] of Object.entries(groups)) console.log(name,...['n','pts','own','other','win','self','friend','death','deadly'].map(k=>r[k]),(r.meet/r.n).toFixed(1));
}
