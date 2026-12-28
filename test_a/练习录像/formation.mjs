import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const distance=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const angle=(a,b)=>Math.atan2(b[1]-a[1],b[0]-a[0]);
const gap=(x,y)=>Math.abs(Math.atan2(Math.sin(x-y),Math.cos(x-y)));
const data={};
const q=(a,b)=>+(100*a/Math.max(1,b)).toFixed(1);
let trials=0;
for(const name of process.argv.slice(2)){
 const logs=JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.summary.gz')));
 for(const g of logs){
   const m=g.me,us=g.rec[m].team,f=g.rec.findIndex((s,j)=>s.team===us&&j!==m),e=g.rec.flatMap((u,i)=>u.team===us?[]:[i]);
   if(f<0||e.length!==2)continue;
   trials++;
   const first=g.gameEvents.find(ev=>ev.type==='destroy');
   for(const [tick,a,bullets] of g.history){
    if(a.some(t=>!t))break;
    let [i,j]=e;
    if(distance(a[m],a[j])<distance(a[m],a[i]))[i,j]=[j,i];
    const da=distance(a[m],a[i]),db=distance(a[m],a[j]),dc=distance(a[f],a[i]),dd=distance(a[f],a[j]);
    const key=['all'];
    if(Math.min(da,dc,dd)<=255){
     const common=dc<dd?'shared':'split';
     const spread=distance(a[f],a[m]);
     const fast=da<215,other=Math.min(dc,dd)<215;
     const both=fast&&other;
     const shape=both?'both':fast?'me':other?'ally':'neither';
     const area=spread<170?'near':spread<360?'mid':'far';
     key.push('ring',common,'dist-'+area,'eng-'+shape,common+'-'+shape,common+'-'+area);
     if(da<225){
       const crowded=db<245;
       const aim=gap(angle(a[m],a[i]),a[m][2]);
       const opp=gap(angle(a[i],a[m]),a[i][2]);
       key.push(crowded?'targeted-many':'targeted-one',aim<.45?'aim-front':'aim-turn',opp<.45?'opp-front':'opp-turn');
       if(dc<260&&da<260) {
         const phi=gap(angle(a[i],a[m]),angle(a[i],a[f]));
         key.push('joint',phi<.7?'joint-same':phi>2.3?'joint-opposite':'joint-side');
       }
     }
    }
    for(const tag of key){
      const b=data[tag]??={n:0,k:0,me:0,f:0,win:0,loss:0,points:0};
      b.n++;b.points+=g.points;
      if(first&&first.tick-tick<=240){
       if(first.id===m)b.me++;else if(first.id===f)b.f++;else b.k++;
       if(first.id===m||first.id===f)b.loss++;else b.win++;
      }
    }
   }
 }
}
console.log('games',trials,'samples win/loss me/ally per100 in 2s | share of enemy first / pts');
for(const [k,b] of Object.entries(data).sort((a,b)=>b[1].n-a[1].n)){
 console.log(k,b.n,...['win','loss','me','f'].map(qv=>q(b[qv],b.n)),q(b.win,b.win+b.loss),(b.points/b.n).toFixed(2));
}
