import {tanksOverlap} from '../src/geometry.ts';
import {touches} from '../src/bots/contestant.ts';
import {randomGenerator} from '../src/random.ts';
const random=randomGenerator('touch'),N=Number(process.argv[2])||10000;
let actual=0,fail=0,fake=0,run=0;
const values=[];
for(let i=0;i<N;i++){
 const ang=random()*Math.PI*2,range=random()*30+23;
 const a={x:0,y:0,angle:random()*6.283};
 const b={x:range*Math.cos(ang),y:range*Math.sin(ang),angle:random()*6.283,c:0,s:0};
 b.c=Math.cos(b.angle);b.s=Math.sin(b.angle);
 const r=tanksOverlap(a,b);
 if(r)actual++;
 const z=touches(a.x,a.y,Math.cos(a.angle),Math.sin(a.angle),b);
 if(r&&!z)fail++;if(z&&!r)fake++;
 if(z!==r&&fail+fake<3)console.log(a,b,r,z);
 values.push([a,b]);
}
const start=performance.now();
for(const [a,b] of values)run+=+touches(a.x,a.y,Math.cos(a.angle),Math.sin(a.angle),b);
console.log(N,actual,run,fail,fake,'custom ms',Math.round(performance.now()-start));
