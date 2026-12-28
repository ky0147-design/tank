import {readFileSync} from 'node:fs';
const sets={};
for(const file of process.argv.slice(2)) {
 const s=readFileSync('练习录像/'+file+'.txt','utf8').trim().split('\n');
 const t=sets[file]=new Map();
 const r=s.pop().match(/survive (\d+) \/ (\d+).*?avg ([\d.]+)/);
 for(const row of s){
  const parts=row.trim().split(/\s+/);
  const id=parts[0];
  const score=(row.match(/\bok/g)||[]).length;
  const possible=(row.match(/[!~]/g)||[]).length;
  t.set(id,{score,possible});
 }
 const count=[...t.values()].reduce((s,b)=>s+b.score,0);
 if(count!==+r[1])throw Error('duplicate row '+file);
 console.log(file,r[1]+'/'+r[2],t.size,'clips',r[3]+'ms','later hit after predicted escape',[...t.values()].reduce((s,b)=>s+b.possible,0));
}
const [base,...names]=Object.keys(sets);
for(const z of names){
 const dif=[];
 const infl=[];
 const byType={};
 for(const [k,t] of sets[base]){
  const after=sets[z].get(k);
  if(!after)continue;
  const d=after.score-t.score; dif.push(d);
  if(d)infl.push({k,d});
  const group=k.split('@')[0];
  byType[group]=(byType[group]||0)+d;
 }
 const n=dif.length,delta=dif.reduce((a,b)=>a+b,0),avg=delta/n;
 const ci=1.96*Math.sqrt(dif.reduce((s,t)=>s+(t-avg)**2,0)*n/(n-1));
 console.log(z,'changed',dif.filter(v=>v>0).length,dif.filter(v=>v<0).length,'net',delta,'+/-',ci.toFixed(1),JSON.stringify(byType));
 console.log('largest',infl.sort((a,b)=>Math.abs(b.d)-Math.abs(a.d)).slice(0,6).map(t=>t.k.replace('-contestant','')+'='+t.d).join(' '));
}
