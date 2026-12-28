import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const read=name=>JSON.parse(gunzipSync(readFileSync('练习录像/track'+name+'.summary.gz')));
const sets=process.argv.slice(2).map(v=>v.split(',').flatMap(read));
const sum=(x)=>x.reduce((a,b)=>a+b,0);
const ci=xs=>{const n=xs.length,d=sum(xs)/n,span=1.96*Math.sqrt(sum(xs.map(x=>(x-d)**2))*n/(n-1));return [sum(xs),+(sum(xs)-span).toFixed(1),+(sum(xs)+span).toFixed(1)]};
const first=new Map(sets[0].map(x=>[x.seed,x]));
for(const games of sets){
 const hist={};let invalid=0,unmatched=0;
 for(const g of games){
   const base=first.get(g.seed);
   if(!base)continue;
   if(JSON.stringify([g.me,g.ids,g.history[0]])!==JSON.stringify([base.me,base.ids,base.history[0]]))unmatched++;
   const m=g.me,v=g.rec[m],w=g.rec[1-m],shot=g.corridor.first;
   if(shot&&!Number.isFinite(shot.delta))invalid++;
   const a=g.history[0][1][m],b=g.history[0][1][1-m];
   const d=Math.hypot(a[0]-b[0],a[1]-b[1]);
   const lateral=Math.abs(b[1-(+g.corridor.vertical)]-g.corridor.station);
   const keys=['all',g.ids[1-m],d>=110?'far':'near',lateral<6?'inner':'outer'];
   for(const key of keys){
     const h=hist[key]??={n:0,k:0,d:0,w:0,l:0,self:0,axis:0,trigger:0,pts:0,op:0,diff:[],kd:[],lead:[]};
     h.n++;h.k+=v.k;h.d+=v.d;h.w+=v.w;h.l+=w.w;h.self+=v.self;
     if(shot){h.trigger++;if(Number.isFinite(shot.delta)&&Math.abs(shot.delta)<2)h.axis++;}
     h.pts+=g.points;h.op+=w.k+2*w.w;
     h.diff.push(g.points-base.points);h.kd.push(v.k-v.d-base.rec[m].k+base.rec[m].d);
     h.lead.push(g.points-w.k-2*w.w-base.points+base.rec[1-m].k+2*base.rec[1-m].w);
   }
 }
 console.log('start mismatches',unmatched,'invalid first angle',invalid,'group n k/d w/l pts/opp center/fired pts-delta (sum lo hi) kd-delta margin-delta');
 for(const [k,h] of Object.entries(hist))console.log(k,h.n,h.k+'/'+h.d,h.w+'/'+h.l,h.pts+'/'+h.op,h.axis+'/'+h.trigger,...[h.diff,h.kd,h.lead].map(x=>ci(x).join('/')));
}
