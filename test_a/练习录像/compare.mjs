import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const [mode,...names]=process.argv.slice(2);
function rows(name){
 if(mode==='game')return JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.summary.gz'))).map(g=>({id:g.seed,tag:g.ids[g.me],score:g.points,k:g.rec[g.me].k,d:g.rec[g.me].d,self:g.rec[g.me].self,s:g.rec[g.me].shots,us:g.rec[g.me].w}));
 return readFileSync('练习录像/'+name+'.txt','utf8').trim().split('\n').filter(l=>l.includes('@')).map(l=>{
  const [id,vs,orig,t,r,dt,d,ma,ea,mc,ec,m,e]=l.split(' '),[k,loss,hit,enemy]=r.split('/').map(Number);
  const [f,fs,near]=dt.split('/').map(Number);
  return {id:id+'#'+t,tag:orig,score:k+2*(1-loss),k,d:loss,self:0,s:Math.max(0,f),us:hit*(1-loss),vs,range:+d,lead:+t,close:near,ma:+ma,ea:+ea,mc:+mc,ec:+ec,f,fs};
 });
}
const all=names.map(rows);
const keys=['score','k','d','us','self','s'];
const fmt=n=>Number(n.toFixed(2));
for(let i=1;i<all.length;i++){
 const a=all[0],b=all[i],map=new Map(b.map(t=>[t.id,t]));
 const pairs=a.map(x=>[x,map.get(x.id)]).filter(p=>p[1]);
 const sum=(data,k,j)=>data.reduce((s,p)=>s+p[j][k],0);
 const groups=mode==='game'?{all:pairs}:{all:pairs,near:pairs.filter(([x])=>x.range<80),head:pairs.filter(([x])=>x.ea<20),aim:pairs.filter(([x])=>x.ma<20),behind:pairs.filter(([x])=>x.mc>x.ec+3),ahead:pairs.filter(([x])=>x.mc+3<x.ec),vs:pairs.filter(([x])=>x.vs==='opus56')};
 for(const [group,set] of Object.entries(groups)){
  if(!set.length)continue;
  const delta=set.map(([a,b])=>b.score-a.score),n=delta.length,mu=delta.reduce((s,x)=>s+x,0)/n;
  const width=1.96*Math.sqrt(delta.reduce((s,x)=>s+(x-mu)**2,0)/n/Math.max(1,n-1));
  console.log(names[0]+'->'+names[i],group,n,'+/−',delta.filter(x=>x>0).length,delta.filter(x=>x<0).length,'avg',fmt(mu),'+/-',fmt(width),...keys.map(k=>k+':'+sum(set,k,0)+'/'+sum(set,k,1)));
 }
}
