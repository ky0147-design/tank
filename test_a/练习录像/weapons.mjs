import {readFileSync,writeFileSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
const [out,filter='.',kind='homing',...names]=process.argv.slice(2);
const match=new RegExp(filter),pat=new RegExp(kind);
const list=[];
for(const name of names){
 const data=JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.json.gz')));
 for(const w of data){
  const ray=w.frames.find(f=>f.tanks[w.owner]?.charging)?.tanks[w.owner].charging;
  const what=w.kind!=='?'?w.kind:ray?.weapon??'mine';
  if(!match.test(w.label)||!pat.test(what))continue;
  list.push({...w,label:name+'@'+w.label,kind:what});
 }
}
const histogram=(key)=>list.reduce((s,w)=>(s[key(w)]=(s[key(w)]||0)+1,s),{});
console.log(list.length,histogram(w=>w.kind),histogram(w=>w.label.split('-').pop()),histogram(w=>w.owner===w.id?'self':'other'));
if(out!=='-')writeFileSync('练习录像/'+out+'.json.gz',gzipSync(JSON.stringify(list)));
