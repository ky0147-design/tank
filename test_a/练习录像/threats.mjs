import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const [sources,filter='.',lead='.6',flag='']=process.argv.slice(2);
const re=new RegExp(filter);
const n=(a,v=0)=>+a.toFixed(v);
const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const groups=new Map();
const head='count | near bullets enemies ally | speed walls pocket | ammo ready own covered';
for (const src of sources.split(',')){
 const data=JSON.parse(gunzipSync(readFileSync('练习录像/'+src+'.json.gz')));
 for(const w of data){
   if(!re.test(src+'@'+w.label))continue;
   const ids=w.config.players.map(t=>t.botId);
   const id=ids.indexOf('contestant');
   if(w.owner!==id && w.id!==id)continue;
   const t=w.frames.findLast(v=>v.tick<=w.tick-Number(lead)*120+6)??w.frames[0];
   const q=t.tanks[w.id];
   const d=w.id===id;
   if(!q.alive)continue;
   const near=t.bullets.filter(b=>gap(b,q)<125);
   const enemies=t.tanks.filter(v=>v.alive&&v.team!==q.team&&gap(v,q)<180);
   const friends=t.tanks.filter(v=>v.alive&&v.id!==w.id&&v.team===q.team&&gap(v,q)<180);
   const speed=Math.hypot(q.vx,q.vy);
   const cell=w.map.cells[Math.floor(q.y/64)*w.map.cols+Math.floor(q.x/64)];
   const walls=cell.walls.filter(Boolean).length;
   const tube=cell.walls[0]&&cell.walls[2]||cell.walls[1]&&cell.walls[3];
   const fired=w.moves.some(v=>v.id===w.id&&v.tick>=t.tick&&v.tick<=t.tick+40&&v.segments.some(s=>s.fire));
   const close=near.filter(b=>gap(b,q)<60).length;
   const ready=q.cooldown<=.03&&q.ammo>0&&!q.charging;
   const kind=w.kind!=='normal'?w.kind:w.age<.12?'point':w.age<.4?'short':w.bounces?'bounce':'direct';
   const category=d?'death':'kill';
   const side=w.owner===w.id?'own':w.config.teams[w.id]===w.config.teams[w.owner]?'friendly':'foe';
   const mode=ids.length===2?'duel':ids.length>4?'ffa':w.config.teams.filter(i=>i===w.config.teams[id]).length===2?'team':'trio';
   const line=[1,close,near.length,enemies.length,friends.length,speed,walls,+tube,q.ammo,+ready,near.filter(b=>b.owner===w.id).length,+(!!(q.shield||q.kit||q.magnet||q.aegis)),+fired];
   for(const k of [category,category+'-'+kind,category+':'+side,category+'@'+mode,category+'@'+mode+'/'+kind,category+'+'+(tube?'tube':'open'),category+'#'+Math.min(2,enemies.length), category+'#bullets-'+Math.min(5,near.length)]){
    const a=groups.get(k)??line.map(()=>0);
    for(let i=0;i<line.length;i++)a[i]+=line[i];
    groups.set(k,a);
   }
   if(flag==='rows'&&d)console.log(src+'@'+w.label,kind,n(w.age,2),ids[w.owner],line.slice(1).map(x=>n(x)).join(' '));
 }
}
console.log('type',head,'fires');
for(const k of [...groups.keys()].sort()){
 const v=groups.get(k);
 if(flag==='rows'||flag!=='all'&&k.includes('/'))continue;
 console.log(k,v[0],...v.slice(1).map(x=>n(x/v[0],2)));
}
