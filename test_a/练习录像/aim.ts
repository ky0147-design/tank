import { sweepTank } from '../src/geometry.ts';
const {sin,cos,PI,min,max,round,abs}=Math;
const angles=[0,30,60,90,135,180];
const steps=32,step=1/60;
for(const speed of [-1,0,1]){
 console.log('prior throttle',speed,'range / number of evasions out of 54, best lateral aim offset');
 console.log('distance',angles.join(' | '));
 for(const d of [50,54,57,60,63,66,70,74,78,85,90,100,120]){
   const row=[];
   for(const phi of angles){
    const all=[];
    for(const gas of [-1,1]) for(const steer of [-1,0,1])for(const next of [-1,0,1])for(const turn of [-1,0,1]){
     let s={x:d,y:0,angle:phi*PI/180}; const path=[];
     for(let i=0;i<steps;i++){
      const a=i===0?0:i<8?steer:turn;
      const v=i===0?speed:i<8?gas:next;
      s.angle+=a*3.9*step;s.x+=cos(s.angle)*v*108*step;s.y+=sin(s.angle)*v*108*step;
      path.push({...s});
     }
     all.push(path);
    }
    let best=1e6,off=0;
    for(const o of [0,-2,2,-4,4,-7,7,-10,10]){
      let miss=0;
      const a=o/d,c=cos(a),s=sin(a);
      for(const path of all){
       let hit=false;
       for(let i=0;i<path.length;i++){
         const px=c*(27.75+i*140*step),py=s*(27.75+i*140*step),p=path[i];
         if((px-p.x)**2+(py-p.y)**2>32*32)continue;
         if(sweepTank(px,py,140*c*step,140*s*step,p)!==null){hit=true;break;}
       }
       if(!hit)miss++;
      }
      if(miss<best){best=miss;off=o;}
      if(best===0)break;
    }
    row.push((best+'@'+off).padStart(6));
   }
   console.log(d,row.join(' '));
 }
}
