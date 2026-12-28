import {gunzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
for(const tag of process.argv.slice(2)){
 const games=JSON.parse(gunzipSync(readFileSync('练习录像/track'+tag+'.summary.gz')));
 let leave=0, retreat=0, advance=0, imm=0,move=0,leaveEarly=0,shotkill=0;
 for(const g of games){
   const k=1-g.me,s=g.corridor,ax=s.vertical?1:0,dir=Math.round(s.vertical?Math.sin(s.phi):Math.cos(s.phi));
   const a=g.history.filter(q=>q[1][k]).map(q=>q[1][k][ax]),dx=a.map(x=>(x-s.launch)*dir);
   const cell=x=>Math.floor(x/64);
   const step=a.findIndex(x=>cell(x)!==cell(s.launch));
   if(step>=0){
     leave++;if(step<=4)leaveEarly++;
     if(dx[step]>0)retreat++;else advance++;
   }else imm++;
   if(Math.max(...dx)>31.5)move++;
   if(g.gameEvents.some(e=>e.type==='destroy'&&e.owner===g.me&&e.id===k&&e.tick-480<120))shotkill++;
 }
 console.log(tag,{n:games.length,leave,retreat,advance,imm,move,leaveEarly,shotkill});
}
