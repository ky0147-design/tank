import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
// 从练习录像中只留下死亡前后的短窗口、现存弹道和其他车的操作。
// 每个窗口保留 2 秒历史，之后可以把不同版本的驾驶程序放回同样的险境。
const [name,...dirs]=process.argv.slice(2);
const windows=[];
for(const dir of dirs){
 const list=fs.readdirSync(dir).filter(f=>f.endsWith('.ttr.json'));
 for(const file of list){
  const f=JSON.parse(fs.readFileSync(dir+'/'+file));
  const {decisions}=JSON.parse(fs.readFileSync(dir+'/'+file.replace('.ttr.','.decisions.')));
  for(const {event:e,tick} of f.events.filter(x=>x.event.type==='destroy')) {
   const t=f.frames.findLast(fr=>fr.tick<tick);
   const m=t.tanks[e.id]; 
   const seq=f.frames.filter(fr=>fr.state==='playing'&&fr.tick>=tick-245 && fr.tick<tick);
   const frames=seq.filter((fr,i)=>i===0||i%6===0||i===seq.length-1).map(fr=>({
    tick:fr.tick,tanks:fr.tanks,bullets:fr.bullets.map(b=>({...b,trail:[]})),mines:fr.mines,powerups:fr.powerups,kills:fr.kills
   }));
   if(!frames.length)continue;
   const incoming=t.bullets.filter(b=>b.owner===e.owner).sort((p,q)=>Math.hypot(p.x-m.x,p.y-m.y)-Math.hypot(q.x-m.x,q.y-m.y))[0];
   const d=incoming? Math.hypot(incoming.x-m.x,incoming.y-m.y):1e3;
   const age=d<40?incoming.age:0, bounces=d<40?incoming.bounces:0;
   const kind=d<40?incoming.kind||'bullet':'unknown';
   const moves=decisions.filter(s=>s.tick>=frames[0].tick-90&&s.tick<=tick+60);
   const label=f.map.seed+'-'+m.controller.botId;
   windows.push({label,config:f.config,map:f.map,id:e.id,owner:e.owner,tick,frames,moves,age,bounces,kind});
  }
 }
}
fs.writeFileSync('练习录像/'+name+'.json.gz',gzipSync(JSON.stringify(windows)));
console.log(name,windows.length,'ages',windows.map(w=>[w.label,w.age.toFixed(2),w.bounces].join(' ')).join(', '));
