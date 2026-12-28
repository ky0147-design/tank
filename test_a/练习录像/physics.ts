import { Game } from '../src/engine.ts';
import { firstWall } from '../src/queries.ts';
import { tankWall } from '../src/geometry.ts';
import { Arena } from '../src/bots/contestant.ts';
import { randomGenerator } from '../src/random.ts';
import { CONTEST_PROFILE } from '../src/rules.ts';
const rng=randomGenerator('verify');
const game=new Game({size:'wide',players:[{kind:'human'},{kind:'bot',botId:'hard'}],contest:true},'quick');
const a=new Arena(game.map);
let total=0,diff=0,contacts=0,diffcontact=0;
const count=Number(process.argv[2])||10000;
for(let i=0;i<count;i++){
 let x=rng()*1280,y=rng()*640,ang=rng()*Math.PI*2,c=Math.cos(ang),s=Math.sin(ang),d=rng()*600;
 if(game.map.walls.some(w=>(x-Math.max(w.x1,Math.min(w.x2,x)))**2+(y-Math.max(w.y1,Math.min(w.y2,y)))**2<5.70001**2))continue
 const obs=firstWall(game.map,x,y,c*d,s*d);
 const predicted=a.ray(x,y,c,s,d);
 const err=obs ? Math.abs(obs.t*d-predicted)+Math.abs(obs.nx-a.nx)+Math.abs(obs.ny-a.ny):Math.abs(1e6-predicted);
 if (err>.001){
   if (++diff<4)console.log('ray error', {x,y,ang,d},obs,predicted,a.nx,a.ny);
 }
 total++;
 const actual=game.map.walls.some(w=>tankWall({x,y,angle:ang},w)),sim=!!a.contact(x,y,c,s);
 if(actual)contacts++;
 if(actual!==sim && !game.map.walls.some(w=>(x-Math.max(w.x1,Math.min(w.x2,x)))**2+(y-Math.max(w.y1,Math.min(w.y2,y)))**2<16**2)){
   if(++diffcontact<3)console.log('contact error',{x,y,ang,actual,sim});
 }
}
console.log('rays',total,'different',diff,'contacts',contacts,'different',diffcontact)
const t=game.tanks[0]; game.tanks[1].alive=false;
game.playerReady(0,CONTEST_PROFILE);
let dists:number[][] = [[],[],[],[]],angerr:number[][] = [[],[],[],[]];
for(let i=0;i<(Number(process.argv[3])||1000);i++){
 const cell=game.map.cells[Math.floor(rng()*200)];
 const sx=(cell.x+.5)*64,sy=(cell.y+.5)*64;
 do{t.x=sx+(rng()-.5)*72; t.y=sy+(rng()-.5)*72; t.angle=rng()*Math.PI*2;}while(!game.canPlaceTank(t))
 const p={x:t.x,y:t.y,c:Math.cos(t.angle),s:Math.sin(t.angle),angle:t.angle};
 let l=0,gas=0,steer=0;
 for(let n=0;n<24;n++){
   if(n%4===0){gas=rng()<.5?-1:1; steer=Math.floor(3*rng())-1;}
   for(let j=0;j<4;j++){
     game.turnTank(t,steer*3.9/120);
     game.moveTank(t,gas*.9*Math.cos(t.angle),gas*.9*Math.sin(t.angle));
   }
   a.advance(p,steer,gas);
   if(n===0||n===3||n===11||n===23){
    dists[l].push(Math.hypot(t.x-p.x,t.y-p.y));
    angerr[l].push(Math.abs(t.angle-p.angle));l++;
   }
 }
}
function stats(arr:number[]){
 arr.sort((a,b)=>a-b);
 return [arr.reduce((a,b)=>a+b,0)/arr.length,...[.5,.8,.9,.95,.99,.999].map(q=>arr[Math.floor(q*arr.length)])].map(x=>+x.toFixed(3));
}
console.log('error distance, angle at 4/16/48/96 ticks, mean + percentiles 50 80 90 95 99 99.9')
for(let i=0;i<4;i++)console.log(stats(dists[i]).join(' '),' / ',stats(angerr[i]).join(' '));
