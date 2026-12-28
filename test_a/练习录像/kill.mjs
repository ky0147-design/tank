import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const n=Math.round, mag=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const deg=r=>n(Math.atan2(Math.sin(r),Math.cos(r))*180/Math.PI);
const desc=a=>''+a[3]+'/'+n(a[4]*100)+(a[5]?a[5]:'')+(a[6]?'S':'')+(a[7]?'K':'');
for(const name of process.argv.slice(2)) {
 const load=JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.summary.gz')));
 let stats={n:0,d:0,k:0,s:0,b:0,quick:0,empty:0,exposed:0,hit:0},types={};
 console.log(name+' seed shooter>victim @impact dist time bounce | at-fire dist angle shooter target | ammo/cd shooter target | shot flights');
 const summary=name.startsWith('-');
 for(const g of load){
  stats.n++;
  const id=g.me,z=g.gameEvents.filter(e=>e.type==='destroy');
  for(const e of z)if(e.id===id || e.owner===id){
   const birth=e.birth;
   const lose=e.id===id;
   let d=e.d,a=e.o,b=e.m,time=e.tick-1;
   if(birth){time=birth[0];a=birth[2];b=birth.slice(3).find(t=>t[0]===e.id)?.slice(1)??b;d=mag(a,b);}
   const bearing=Math.atan2(b[1]-a[1],b[0]-a[0]);
   const sv=deg(bearing-a[2]),tv=deg(bearing+Math.PI-b[2]);
   const res=(lose?'X':'+')+' '+g.ids[e.owner].slice(0,5)+'>'+g.ids[e.id].slice(0,5);
   const flights=g.gameEvents.filter(i=>i.type==='fire'&&i.id===e.id&&i.tick>=time-130 && i.tick<time+20).map(i=>n((time-i.tick)*100/120)+':'+(i.target?n(mag(i.pose,i.target)):0)).join(' ');
   if(!summary)console.log(g.seed,res,n(e.d),e.age,e.b??'?',e.kind,'|',n(d),sv,tv,'|',desc(a),desc(b),'|',flights);
   if(lose) {
     stats.d++;
     types[e.kind]=(types[e.kind]??0)+1;
     if(e.id===e.owner)stats.s++;if(e.b>0)stats.b++;
     if(e.age<.36)stats.quick++;
     if(!b[3])stats.empty++;
     if(Math.abs(tv)>80)stats.exposed++;
     if(b[4]>0)stats.hit++;
   } else stats.k++;
  }
 }
 console.log(stats,types);
}
