import {beamHits} from '../src/bots/contestant.ts';
import {sweepTank} from '../src/geometry.ts';
import {randomGenerator} from '../src/random.ts';
const rng=randomGenerator('beamcheck');
const m=+process.argv[2]||90000;
let trueHit=0,fake=0,fail=0;
const cases=[];
for(let i=0;i<m;i++) {
 const angle=rng()*Math.PI*2;
 const a=rng()*Math.PI*2,r=[2.7,10.8,4.4,12.5,0][i%5];
 const ux=Math.cos(a),uy=Math.sin(a);
 const l=i%79===0?0:rng()**2*1000, along=l*rng()+rng()*100-50, side=100*rng()-50;
 const x=-along*ux+side*uy,y=-along*uy-side*ux;
 const args=[x,y,l*ux,l*uy,{x:0,y:0,angle},r];
 cases.push(args);
 const real=sweepTank(...args)!==null;
 const approx=beamHits(...args);
 if(real)trueHit++;
 if(real&&!approx)fail++;
 if(!real&&approx)fake++;
 if(real!==approx&&fail+fake<4)console.log(args,real,approx);
}
console.log('segments/hits/fn/fp',m,trueHit,fail,fake)
for(const fn of [beamHits,sweepTank]){
 const t=performance.now();let count=0;
 for(const a of cases) if(fn===sweepTank?fn(...a)!==null:fn(...a))count++;
 console.log(fn.name,count,(performance.now()-t).toFixed(1),'ms');
}
