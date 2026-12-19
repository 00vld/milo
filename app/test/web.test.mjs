import test from 'node:test';
import assert from 'node:assert/strict';
import {lookup,sources,createSearch} from '../web.mjs';
import {defaults,engine,profile,pn} from '../chat.mjs';
const sample=[{url:'https://news.example.com/post?utm_source=test',title:'<b>City news</b>',content:'A new train service starts on Thursday.'}];
test('Search is a single fixed POST with a plain query and no fetched pages',async()=>{
 let calls=0;
 const hits=await lookup('train & bus',async(url,opt)=>{
   calls++;assert.equal(url,'http://127.0.0.1:18781/search');assert.equal(opt.redirect,'error');
   assert.equal(opt.method,'POST');assert.deepEqual(Object.fromEntries(opt.body),{q:'train & bus',format:'json',categories:'general',safesearch:'1'});
   return Response.json({results:sample});
 });
 assert.equal(calls,1);assert.equal(hits[0].title,'City news');assert.equal(hits[0].url,'https://news.example.com/post');
});
test('Result links are unique public-looking HTTPS hostnames, at most three',()=>{
 const urls=['http://example.com','https://localhost','https://127.0.0.1','https://user:pass@example.com','https://x.local','file:///tmp/a','javascript:alert(1)','https://one.org/a','https://one.org/b','https://two.com','https://three.in','https://four.ai'];
 assert.deepEqual(sources(urls.map(url=>({url,title:'Article'}))).map(h=>h.host),['one.org','two.com','three.in']);
});
test('Disabled, invalid, missing and rate limited searches never reach the provider',async()=>{
 let enabled=false,n=0;
 const search=createSearch({enabled:()=>enabled,find:async()=>{n++;return [];}});
 assert.match(await search('test'),/off/);enabled=true;
 for(const q of ['','!bang','!!foo','a'.repeat(301)])await search(q);
 assert.equal(n,0);
 for(let i=0;i<6;i++)await search('test');assert.match(await search('test'),/limit/);assert.equal(n,6);
});
test('No hallucinated search answer or model-provided links when lookup or generation fails',async()=>{
 const enabled=()=>true;
 const search=createSearch({enabled,find:async()=>sources(sample)});
 for(const local of [async()=>{throw Error();},async()=> 'see https://invalid.site [9]']){
   const reply=await search('test',local);assert.match(reply,/news.example.com/);assert.doesNotMatch(reply,/invalid.site/);
 }
 const fail=createSearch({enabled,find:async()=>{throw Error();}});
 assert.match(await fail('test',()=>assert.fail()),/couldn’t reach/);
});
test('Only explicit commands, guest opt-in, no quotes, profiles, ordinary context or saved search memory',async()=>{
 const owner=pn('919000000001'),peer=pn('919000000002');
 const c=profile({mode:'dm',self:[owner],person:[peer],both:true,note:'secret note',jokePin:'secret joke',context:true});
 const requests=[],queries=[],sent=[];
 const web=createSearch({enabled:()=>true,find:async q=>{queries.push(q);return sources(sample);}});
 const sock={user:{id:owner},sendMessage:async(to,b)=>{assert.equal(to,peer);sent.push(b.text);return true;}};
 const e=engine({sock,web,live:true,config:{...defaults(),contacts:[c]},local:async p=>{requests.push(p);return 'Thursday [1]';}});
 let i=0;
 const msg=(text,fromMe=true,remoteJid=peer)=>({key:{id:String(++i),fromMe,remoteJid},messageTimestamp:Math.floor(Date.now()/1000),message:{extendedTextMessage:{text,contextInfo:{quotedMessage:{conversation:'private quote'}}}}});
 await e.receive(msg('I am searching'));await e.receive(msg('@Milo searching for fun'));
 assert.equal(queries.length,0);
 assert.equal(await e.receive(msg('@milo search trains',false)),'ignored');
 const cmd=msg('@Milo search train times');
 assert.equal(await e.receive(cmd),'sent');assert.equal(await e.receive(cmd),'ignored');
 assert.deepEqual(queries,['train times']);assert.doesNotMatch(JSON.stringify(requests.at(-1)),/secret|private quote|searching for fun|919000/);
 assert.match(sent.at(-1),/Thursday \[1\][\s\S]*https:\/\/news.example.com/);
 c.web=true;
 assert.equal(await e.receive(msg('@bot /search bus times',false)),'sent');
 assert.equal(await e.receive(msg('@bot search buses',true,'111@g.us')),'ignored');
 assert.deepEqual(queries,['train times','bus times']);
 await e.receive(msg('@bot remember this?'));
 assert.doesNotMatch(requests.at(-1).input,/train times|bus times|news.example/);
 e.close();
});
