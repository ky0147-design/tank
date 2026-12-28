import {readFileSync} from 'node:fs';
const list=process.argv.slice(2),data=[];
for(const tag of list){
 const txt=readFileSync('练习录像/group'+tag+'.txt','utf8');
 const rec=txt.split('\n').filter(t=>t.includes('@')).map(t=>{
   const [key,e,old,at,res,steps,d,m,tgt,c1,c2,u,v,walls,nb,d2]=t.split(' ');
   const [kill,loss]=res.split('/').map(Number),[fired,opp,nearest]=steps.split('/').map(Number);
   const mapid=key.slice(key.indexOf('@')+1,key.lastIndexOf('-'));
   return {id:key+'~'+at,mapid,kill,loss,kd:kill-loss,trade:+(kill&&loss),d:+d,d2:+d2,near:nearest,walls:+walls,nb:+nb};
 });
 console.log(tag,rec.length);
 data.push(rec);
}
const groups={all:()=>true, narrow:q=>q.walls>=2, room:q=>q.walls<=1, dense:q=>q.nb>=6, light:q=>q.nb<6, near:q=>q.d<100, firstSet:q=>q.mapid.startsWith('CLIFF'), warm:q=>q.nb>=9};
const sum=(rows,k)=>rows.reduce((s,r)=>s+r[k],0);
for(const [key,f] of Object.entries(groups)){
 const metrics=data.map(x=>x.filter(f));
 if(!metrics.every(q=>q.length===metrics[0].length))console.log('unmatched counts',metrics.map(x=>x.length));
 console.log(key,metrics[0].length,...metrics.map((s,i)=>list[i]+':'+['kill','loss','trade','kd'].map(k=>sum(s,k)).join('/')));
}
for(let i=1;i<data.length;i++){
 const lookup=new Map(data[i].map(v=>[v.id,v]));
 const dif=new Map();
 for(const q of data[0]) {
  const o=lookup.get(q.id);if(!o)continue;
  const a=dif.get(q.mapid)||{count:0,total:0};
  a.count++;a.total+=o.kd-q.kd;dif.set(q.mapid,a);
 }
 const x=[...dif.values()];
 const n=x.reduce((a,v)=>a+v.count,0),net=x.reduce((a,v)=>a+v.total,0),mu=net/n;
 const half=1.96*Math.sqrt(x.reduce((s,v)=>s+(v.total-v.count*mu)**2,0)*x.length/Math.max(1,x.length-1));
 console.log('diff vs first',list[i],n,'scenes',x.length,'seed clusters',net,'+/-',half.toFixed(1),'kd');
}
