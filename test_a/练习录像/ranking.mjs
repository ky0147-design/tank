import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const totals=new Map();
for(const source of process.argv.slice(2)){
 const games=JSON.parse(gunzipSync(readFileSync('练习录像/'+source+'.summary.gz')));
 for(const g of games){
  const teams=new Map();
  for(const t of g.rec){
    const group=teams.get(t.team)||{names:[],k:0,d:0,w:t.w,dt:0,shots:0,self:0,still:0,close:0,items:0,dist:0,empty:0};
    group.names.push(t.name);
    for(const field of ['k','d','dt','shots','self','still','close','dist','empty'])group[field]+=t[field];
    group.items+=t.items.length;teams.set(t.team,group);
  }
  for(const t of teams.values()){
    const name=t.names.sort().join('+');
    const z=totals.get(name)??{name,n:0,sq:0,pts:0};
    z.n++;z.pts+=t.k+t.w*2;z.sq+=(t.k+t.w*2)**2;
    for(const [k,v] of Object.entries(t))if(typeof v==='number')z[k]=(z[k]??0)+v;
    totals.set(name,z);
  }
 }
}
const fmt=n=>Number(n.toFixed(2));
for(const t of [...totals.values()].sort((a,b)=>b.pts/b.n-a.pts/a.n)){
 const p=t.pts/t.n,v=Math.max(0,t.sq/t.n-p*p)/Math.max(1,t.n-1);
 console.log(t.name.padEnd(14),t.n,t.pts,'avg',fmt(p),'+/-',fmt(1.96*Math.sqrt(v)),'k/d/w/self',[t.k,t.d,t.w,t.self].join('/'),'t',fmt(t.dt/t.n*.1),'dist',fmt(t.dist/t.dt),'10s shots',fmt(t.shots*100/t.dt),'%idle/close/empty',[t.still,t.close,t.empty].map(v=>fmt(v*100/t.dt)).join('/'),'items',t.items);
}
