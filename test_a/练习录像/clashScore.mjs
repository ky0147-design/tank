import {readFileSync} from 'node:fs';
const [first,...rest]=process.argv.slice(2);
const aggregate={};
function read(name) {
 const rows=readFileSync('练习录像/'+name+'.txt','utf8').split('\n').filter(v=>v.includes('@'));
 const groups={},scores={};
 for(const line of rows){
  const [k,rival,type,lead,kd,race,...raw]=line.split(' ');
  const [kill,death,hit,enemy]=kd.split('/').map(Number);
  const [ours,theirs,near]=race.split('/').map(Number);
  const [d,a,b,u,v]=raw.slice(0,5).map(Number);
  const duel=d<85?'close':d<130?'middle':'long';
  const ready=(x,y)=>Math.max(x,Math.max(0,y-8)/1.86);
  const leadTime=ready(v,b)-ready(u,a);
  const relative=leadTime< -10?'behind':leadTime>10?'ahead':'level';
  const keys=['all',type,rival.startsWith('opus56')?'o56':'rest',duel,relative,'lead'+lead,a>60?'side':'front',b<20?'aimed':'safe'];
  for(const key of keys){
   const z=groups[key]??={n:0,k:0,d:0,hit:0,enemy:0,first:0};
   z.n++;z.k+=kill;z.d+=death;z.hit+=hit;z.enemy+=enemy;z.first+=+(ours>=0&&(ours<theirs||theirs<0));
  }
  scores[k]=(scores[k]||0)+kill-death;
 }
 console.log(name, 'n kill/death hit/enemy first');
 for(const [k,v] of Object.entries(groups))if(v.n>=8)console.log(k,v.n,v.k+'/'+v.d,v.hit+'/'+v.enemy,v.first);
 return scores;
}
const base=read(first);
for(const other of rest){
 const score=read(other);
 const d=Object.keys(base).filter(k=>score[k]!==undefined).map(k=>score[k]-base[k]);
 const sum=d.reduce((a,b)=>a+b),mean=sum/d.length;
 const range=1.96*Math.sqrt(d.reduce((a,v)=>a+(v-mean)**2,0)*d.length/(d.length-1));
 console.log('paired origins',d.length,'up/down',d.filter(x=>x>0).length,d.filter(x=>x<0).length,'net k-d difference',sum,'+/-',range.toFixed(2));
}
