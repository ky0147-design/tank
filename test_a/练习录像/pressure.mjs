import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const val=(n,d=1)=>+(n/Math.max(d,1)).toFixed(2);
const diff=a=>Math.atan2(Math.sin(a),Math.cos(a));
const data=process.argv.slice(2).flatMap(source=>JSON.parse(gunzipSync(readFileSync('练习录像/'+source+'.summary.gz'))));
const bins=[0,55,70,85,100,125,155,200,280,400,600,1e7];
const heads=['n','k','f','s','d','hit','angle','their','cd','ht','time','ammo','direct','fire'];
const all={};
for(const game of data) {
 for(const shot of game.gameEvents) {
  if(shot.type!=='fire'||!shot.target)continue;
  const {id,pose:m,target:e,tick}=shot;
  const who=game.ids[id];
  const dist=Math.hypot(e[0]-m[0],e[1]-m[1]);
  const i=bins.findIndex(x=>x>dist)-1;
  const k=game.gameEvents.find(q=>q.type==='destroy'&&q.owner===id&&(q.birth?.[0]===tick||!q.birth&&q.tick===tick+1));
  const death=game.gameEvents.find(q=>q.type==='destroy'&&q.id===id&&q.tick>tick&&q.tick<tick+60);
  const phi=Math.atan2(e[1]-m[1],e[0]-m[0]);
  const aim=Math.abs(diff(m[2]-phi));
  const facing=Math.abs(diff(e[2]-phi-Math.PI));
  const b=all[who]??=Array.from({length:bins.length},()=>Object.fromEntries(heads.map(h=>[h,0])));
  for(const j of [i,bins.length-1]) {
    const s=b[j];s.n++;s.d+=+!!death;
    if(k){
      if(k.id===id)s.s++;
      else if(game.rec[k.id].team===game.rec[id].team)s.f++;
      else {s.k++;s.time+=k.age;if(k.age<1)s.hit++;if(!k.b)s.direct++;}
    }
    if(aim<.25)s.fire++;
    s.ammo+=m[3];s.angle+=Math.min(60,aim*57.3);s.their+=Math.min(135,facing*57.3);
    if(e[4]>.05)s.cd++;
  }
 }
}
for(const who of ['contestant','opus56','astra63','sonnet56']){
 if(!all[who])continue;
 console.log(who,'range # k/f/s d@.5s kill% close% direct% aim foe theirCD ammo aimed%');
 for(const [i,s] of all[who].entries()){
  if(!s.n)continue;
  console.log(i===bins.length-1?'all':bins[i],s.n,[s.k,s.f,s.s].join('/'),s.d, val(s.k*100,s.n),val(s.hit*100,s.k),val(s.direct*100,s.k),val(s.angle,s.n),val(s.their,s.n),val(s.cd*100,s.n),val(s.ammo,s.n),val(s.fire*100,s.n));
 }
}
