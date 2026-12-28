import {gzipSync,gunzipSync} from 'node:zlib';
import {readFileSync,writeFileSync} from 'node:fs';
const [out,minAge,n,...names]=process.argv.slice(2);
let groups=names.map(name=>JSON.parse(gunzipSync(readFileSync('练习录像/'+name+'.json.gz'))).filter(w=>w.age>=+minAge && w.frames[0].tick<w.tick-152));
const rows=[];
for(let i=0;i<1500&&rows.length<+n;i++)for(const g of groups) if(g[i]&&rows.length<+n)rows.push(g[i]);
console.log(groups.map(g=>g.length),rows.length);
writeFileSync('练习录像/'+out+'.json.gz',gzipSync(JSON.stringify(rows)));
