import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const {cos,sin,atan2,hypot,abs,sqrt,max,min}=Math;
const [pat='.',...names]=process.argv.slice(2);
const regex=new RegExp(pat);
const list={};
function record(group,n,a,b,m){
 const dt=n*.1,v=hypot(a.vx,a.vy),d=hypot(m.x-a.x,m.y-a.y);
 const dx=b.x-a.x,dy=b.y-a.y;
 if(v<65||d<1)return;
 const vx=a.vx*min(1,108/v),vy=a.vy*min(1,108/v);
 const dp=(vx*dx+vy*dy)/(vx*vx+vy*vy);
 const tail=dt<.18?dt:.18+.21*(dt-.18)/(.21+dt-.18);
 const lead=min(tail,.025+max(0,dt-.1)*.52);
 const err=t=>hypot(dx-t*vx,dy-t*vy);
 const u=(m.x-a.x)/d, w=(m.y-a.y)/d;
 const cross=t=>abs((dx-t*vx)*w-(dy-t*vy)*u);
 const turn=atan2(sin(b.angle-a.angle),cos(b.angle-a.angle));
 const k=group+' '+n, s=list[k]??={count:0,dot:0,aim:0,ds:0,bias:0,n:0,cd:0,err:0,stat:0,mov:0,mix:0,term:0,side:0,still:0,lead:0,cross:0,same:0,head:0,ang:0};
 s.count++;s.dot+=dp;s.n+=+(dp>=.5*dt);s.cd+=+(a.cooldown>.09);
 s.ds+=err(0);s.err+=err(tail);s.term+=err(lead);s.mix+=err(lead*.5);s.mov+=err(dt);
 s.still+=+(cross(0)<11);s.cross+=+(cross(tail)<11);s.lead+=+(cross(lead)<11);s.side+=+(cross(lead*.5)<11);
 s.ang+=abs(turn);s.same+=turn*a.steer;s.head+=a.steer*a.steer;
}
for(const name of names) {
 const data=JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.json.gz')));
 for(const w of data) {
  const ids=w.config.players.map(p=>p.botId);
  const me=ids.indexOf('contestant');
  for(let i=0;i<w.frames.length-1;i++){
   const f=w.frames[i],m=f.tanks[me];
   if(!m.alive)continue;
   for(const a of f.tanks)if(a.alive&&a.team!==m.team&&regex.test(ids[a.id])){
    const d=hypot(a.x-m.x,a.y-m.y);
    if(d>270)continue;
    const c=((a.x-m.x)*a.vx+(a.y-m.y)*a.vy)/d;
    const face=cos(a.angle-atan2(m.y-a.y,m.x-a.x));
    for(const n of [1,2,3,5,8]) {
     const b=w.frames[i+n]?.tanks[a.id]; if(!b?.alive)continue;
     record(d<85?'near':d<145?'mid':'far',n,a,b,m);
     if(d<145){
      record(c>55?'flee':c< -55?'closing':'side',n,a,b,m);
      if(face>.8)record('aiming',n,a,b,m);
     }
    }
   }
  }
 }
}
const f=n=>+n.toFixed(2);
console.log('group t n projected fraction cd | errors 0 tail aim half all | lateral hit 0 tail aim half | turn corr');
for(const key of Object.keys(list).sort()){
 const x=list[key],n=x.count;
 console.log(key,n,f(x.dot/n),f(x.n/n),f(x.cd/n),'|',...['ds','err','term','mix','mov'].map(z=>f(x[z]/n)),'|',...['still','cross','lead','side'].map(z=>f(x[z]/n)),'|',f(x.ang/n),f(x.same/x.head/3.9));
}
