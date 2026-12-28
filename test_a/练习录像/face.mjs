import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const [names]=process.argv.slice(2);
const tables={};
const gh=(t,key)=>t[key]??=( {n:0,k:0,c:0,p:0,loss:0,w:0,ret:0,ammo:0,hit:0,ready:0,aim:0,close:0,ma:0,ea:0,them:0,us:0,late:0} );
const gap=t=>Math.abs(Math.atan2(Math.sin(t),Math.cos(t)))*180/Math.PI;
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const fmt=(n,d=1)=> +(n/Math.max(1,d)).toFixed(2);
for(const src of names.split(',')){
 for(const g of JSON.parse(gunzipSync(readFileSync('练习录像/'+src+'.summary.gz')))){
  if(g.ids.length!==2)continue;
  const fires=g.gameEvents.filter(e=>e.type==='fire'&&e.target);
  const kills=g.gameEvents.filter(e=>e.type==='destroy');
  for(const [j,f] of fires.entries()){
   const m=f.pose,o=f.target;
   const d=dist(m,o),phi=Math.atan2(o[1]-m[1],o[0]-m[0]);
   const e=gap(m[2]-phi),opp=gap(o[2]-phi-Math.PI);
   const other=1-f.id;
   const hit=kills.find(k=>k.owner===f.id&&k.id!==f.id&&(k.birth?k.birth[0]===f.tick:k.tick-f.tick===1));
   const lost=kills.find(k=>k.owner===other&&k.id===f.id&&k.tick>=f.tick&&k.tick-f.tick<82);
   const after=fires.find(k=>k.id===other&&k.tick>f.tick),before=fires.findLast(k=>k.id===other&&k.tick<=f.tick);
   const trade=after&&after.tick-f.tick<=10||before&&before.tick-f.tick>=-10;
   const shot=(o[4]>0.1?'cold':'ready');
   const prev=g.history.findLast(z=>z[0]<=f.tick-10),next=g.history.find(z=>z[0]>=f.tick+12);
   const ov=prev?.[1][other],sv=prev?.[1][f.id],fn=next?.[1][f.id];
   const closing=(a,b)=>((a[0]-b[0])*Math.cos(phi)+(a[1]-b[1])*Math.sin(phi))*120;
   const him=ov?closing(ov,o)/(f.tick-prev[0]):0;
   const us=sv?closing(m,sv)/(f.tick-prev[0]):0;
   const dir=him>48?'approach':him< -48?'flee':'level';
   const moved=fn?closing(fn,m)/(next[0]-f.tick):0;
   const t=tables[g.ids[f.id]]??={};
   const keys=[d<55?'A':d<65?'B':d<75?'C':d<90?'D':d<115?'E':d<150?'F':'far'];
   if(d<87)keys.push('near',dir,shot,us>50?'adv':us< -50?'back':'stop',trade?'trade':'solo',opp<12?'head':opp<45?'half':'flank',e<5?'aim':e<12?'side':'off',opp<16&&o[4]<.05?'both':'free');
   for(const r of keys) {
    const v=gh(t,r);v.n++;v.k+=+!!hit;v.hit+=+(hit?.age<.4);v.loss+=+!!lost;v.aim+=+(e<8);v.p+=+(us>30);v.ret+=+(moved< -30);v.them+=him;v.us+=us;v.ma+=Math.min(e,45);v.ea+=Math.min(opp,120);v.c+=+(o[4]>.1);v.ready+=+(opp<12&&o[4]<.04);v.w+=+(o[3]===0);v.ammo+=m[3];v.close+=d;v.late+=+(f.tick>70*120);
   }
  }
 }
}
for(const [who,t] of Object.entries(tables)){
 console.log(who,'key n k/d hit% push/ret/cd/both/aim angle their oursSpeed theirSpeed d ammo');
 for(const key of Object.keys(t).sort()){
  const v=t[key],n=v.n;
  console.log(key,n,v.k+'/'+v.loss,fmt(v.k*100,n),...['p','ret','c','ready','aim'].map(z=>Math.round(100*v[z]/n)),...['ma','ea','us','them','close'].map(z=>Math.round(v[z]/n)),fmt(v.ammo,n));
 }
}
