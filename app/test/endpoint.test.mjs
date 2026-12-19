import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {parseEndpoint,resolveEndpoint,chooseServer,listModels,serverRequest,classify} from '../endpoint.mjs';
import {engine,defaults,profile,pn} from '../chat.mjs';

async function fake(fn){
  const seen=[];
  const srv=http.createServer(async (req,res)=>{
    let text='';for await(const buf of req)text+=buf;
    seen.push({route:req.url,authorization:req.headers.authorization,body:text&&JSON.parse(text)});
    res.setHeader('content-type','application/json');
    const reply=data=>res.end(JSON.stringify(data));
    switch(req.url){
      case '/api/tags':return reply({models:[{name:'qwen3:4b'},{name:'remote',remote_host:'example'},{name:'m:cloud'}]});
      case '/api/chat':return reply({message:{role:'assistant',content:'Ollama OK'}});
      case '/v1/models':return reply({data:[{id:'llama-demo.gguf'},{id:'alternate'}]});
      case '/v1/chat/completions':return reply({choices:[{message:{role:'assistant',content:'llama OK'}}]});
      case '/private/v1/models':res.writeHead(401);return reply({});
      case '/redirect/api/tags':res.writeHead(302,{Location:'/api/tags'});return res.end();
      case '/other/v1/chat/completions':return reply({choices:[{message:{content:'manual'}}]});
      default:res.writeHead(404);return res.end();
    }
  });
  srv.listen(0,'127.0.0.1');await once(srv,'listening');
  try{await fn('http://127.0.0.1:'+srv.address().port,seen);}finally{srv.close();}
}
test('Accept roots, pasted chat URLs and reverse proxy prefixes',()=>{
 for(const [a,b] of [
   ['http://localhost:11434','http://localhost:11434/api'],
   ['http://192.168.1.99:8080','http://192.168.1.99:8080/v1'],
   ['https://computer.home/llm/v1/chat/completions','https://computer.home/llm/v1'],
   ['http://127.0.0.1:3322/api/chat/','http://127.0.0.1:3322/api']
 ])assert.equal(parseEndpoint(a).url.href,b);
});
test('Reject credential-bearing URLs, mixed or public DNS answers and keys sent over HTTP LAN',async()=>{
 for(const u of ['file:///api','http://foo:bar@localhost','http://localhost?token=test','https://laptop/#abc','http://invalid/path'])
   assert.throws(()=>parseEndpoint(u));
 for(const ip of ['169.254.169.254','203.0.113.1','0.0.0.0','2001:db8::1','::ffff:203.0.113.1'])assert.equal(classify(ip),'blocked');
 await assert.rejects(resolveEndpoint('https://pc.lan',async()=>[{address:'192.168.2.2',family:4},{address:'203.0.113.3',family:4}]));
 const a=await resolveEndpoint('http://192.168.1.8:8080/v1');
 assert.throws(()=>serverRequest(a,'example','list'),/HTTPS/);
 assert.equal((await resolveEndpoint('https://192.168.4.2:8888/')).keyAllowed,true);
 assert.equal((await resolveEndpoint('http://[::1]:8080/v1')).loop,true);
});
test('Native Ollama lists local models and returns a normal WhatsApp answer with no API key',async()=>{
 await fake(async (url,seen)=>{
  const raw=[url+'/api/chat',''];const c=await chooseServer({input:async()=>raw.shift(),secret:()=>'',say:()=>{}});
  assert.deepEqual(c.saved,{url:url+'/api',model:'qwen3:4b'});
  assert.ok(!JSON.stringify(seen).includes('Cricket'));
  const config=defaults();config.endpoint=c.saved;
  const bot=pn('10000000001'),peer=pn('10000000002');
  config.contacts=[profile({mode:'dm',self:[bot],person:[peer],note:'Cricket'})];
  let sent;
  const sock={user:{id:bot},sendMessage:async(j,body)=>{sent={j,body};return true;}};
  const e=engine({sock,config,local:c.backend.ask,live:true});
  assert.equal(await e.receive({key:{fromMe:true,remoteJid:peer,id:'sample'},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:'@bot what is 27 divided by 3?'}}),'sent');
  assert.equal(sent.j,peer);assert.match(sent.body.text,/server AI.*\nOllama OK/);
  assert.deepEqual(seen.map(s=>s.route),['/api/tags','/api/chat','/api/chat']);
  assert.ok(seen.every(s=>!s.authorization));assert.match(seen[2].body.messages[1].content,/Cricket/);
  e.close();c.backend.stop();
 });
});
test('llama.cpp-compatible server gets Bearer header, selected model, no Ollama options and no saved key',async()=>{
 await fake(async(url,seen)=>{
   const raw=[url+'/v1/chat/completions','2'];const token='synthetic-test';
   const options={input:async()=>raw.shift(),secret:()=>token,say:()=>{}};
   const r=await chooseServer(options);
   assert.equal(JSON.stringify(r.saved).includes(token),false);
   assert.equal(await r.backend.ask({instructions:'brief',input:'question'}),'llama OK');
   assert.equal(seen[0].route,'/v1/models');assert.equal(seen[1].route,'/v1/chat/completions');
   assert.ok(seen.every(s=>s.authorization==='Bearer '+token));
   assert.equal(seen[1].body.model,'alternate');assert.equal(seen[1].body.options,undefined);
   assert.equal(seen[1].body.stream,false);r.backend.stop();await assert.rejects(r.backend.ask({}));
   const restored=await chooseServer({...options,reconnect:true,saved:r.saved});
   assert.equal(restored.saved.model,'alternate');restored.backend.stop();
 });
});
test('Do not follow redirects or retry failed authentication. Allow manual model when list is absent',async()=>{
 await fake(async(url,seen)=>{
   await assert.rejects(listModels(await resolveEndpoint(url+'/redirect/api'),'dummy'),/Redirect/);
   await assert.rejects(listModels(await resolveEndpoint(url+'/private/v1'),''),/rejected/);
   assert.equal(seen.length,2);
   const raw=[url+'/other/v1','my-model'];
   const r=await chooseServer({input:async()=>raw.shift(),secret:()=>'',say:()=>{}});
   assert.equal(r.saved.model,'my-model');r.backend.stop();
 });
});
test('Final content parser supports arrays and ignores reasoning and tool calls',async()=>{
 const {finalText}=await import('../endpoint.mjs');
 assert.equal(finalText({choices:[{message:{content:[{type:'reasoning',text:'secret'},{type:'text',text:'Real answer'}]}}]}),'Real answer');
 assert.throws(()=>finalText({choices:[{message:{reasoning_content:'secret'},finish_reason:'length'}]}),/reasoning only.*length/);
 assert.throws(()=>finalText({message:{content:'<think>secret</think>'}},true),/reasoning only/);
 assert.throws(()=>finalText({choices:[{message:{tool_calls:[{}]}}]}),e=>!e.empty);
 assert.equal(finalText({choices:[{message:{refusal:'My answer is no.'}}]}),'My answer is no.');
});
test('Blank final text gets one smaller-context retry, never a third call',async t=>{
 const {serverBackend}=await import('../endpoint.mjs');
 const calls=[];
 const srv=http.createServer(async(req,res)=>{
   let b='';for await(const x of req)b+=x;calls.push(JSON.parse(b));
   const data=calls.length===2?{content:'Hello!'}:{reasoning_content:'not for WhatsApp',content:''};
   res.end(JSON.stringify({choices:[{message:data,finish_reason:'length'}]}));
 });
 srv.listen(0,'127.0.0.1');await once(srv,'listening');t.after(()=>srv.close());
 const addr=await resolveEndpoint('http://127.0.0.1:'+srv.address().port+'/v1');
 const backend=serverBackend(addr,'qwen38-27b-iq3s','');
 const p={instructions:'test',input:JSON.stringify({question:'Hi',recent_tagged_turns:['one','two','three']})};
 assert.equal(await backend.ask(p),'Hello!');
 assert.equal(calls[0].chat_template_kwargs.enable_thinking,false);
 assert.ok(calls[1].max_tokens>calls[0].max_tokens);
 assert.deepEqual(JSON.parse(calls[1].messages[1].content).recent_tagged_turns,['three']);
 await assert.rejects(backend.ask(p),/reasoning only/);assert.equal(calls.length,4);
});
