import {dashboard} from '../dashboard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults} from '../chat.mjs';
test('Dashboard is loopback only, protects settings, edits the name and adds two DMs',async()=>{
 const cfg=defaults(),log=console.log;let addr,ran=false;
 console.log=s=>{if(s.includes('/#'))addr=new URL(s.split('\n').pop());};
 try{
 await dashboard(cfg,{get:()=>({}),load:()=>({waiting:[]})},()=>{},async()=>({
 user:{id:'910000000000@s.whatsapp.net'},onWhatsApp:async jid=>[{jid,exists:true}]
 }),async()=>{
   assert.equal(addr.hostname,'127.0.0.1');
   const html=await (await fetch(addr.origin)).text();
   new Function(html.split('<script>')[1].split('</script>')[0]);
   const post=(x,key=addr.hash.slice(1))=>fetch(addr.origin+'/settings',{method:'POST',headers:{Origin:addr.origin,Authorization:key},body:JSON.stringify(x)});
   assert.equal((await post({op:'read'},'bad')).status,403);
   assert.equal((await post({op:'save',name:'@Grok',tone:1,timeout:300})).status,200);
   assert.equal(cfg.name,'Grok');
   assert.equal((await post({op:'add',numbers:'9000000002,9000000003'})).status,200);
   assert.equal(cfg.contacts.length,2);ran=true;
 });
 assert.ok(ran);
 }finally{console.log=log;}
});

test('Live control pauses editing and the away inbox stays separate',async()=>{
 const cfg={...defaults(),endpoint:{url:'http://127.0.0.1:8080/v1',model:'demo'},contacts:[{key:'test',enabled:true,person:['123@s.whatsapp.net']}]};
 const original=console.log;
 let addr,stopped=false,away=0;
 const mail={list:()=>[],until:()=>away,setAway:ms=>{away=ms}};
 console.log=s=>{if(s.includes('/#'))addr=new URL(s.split('\n').pop());};
 try{
  await dashboard(cfg,{get:()=>({}),load:()=>({waiting:[]})},()=>{},null,async()=>{
   const post=data=>fetch(addr.origin+'/settings',{method:'POST',headers:{Origin:addr.origin,Authorization:addr.hash.slice(1)},body:JSON.stringify(data)});
   assert.equal((await(await post({op:'live'})).json()).live,true);
   assert.equal((await post({op:'remove',key:'test'})).status,409);
   assert.equal((await(await post({op:'away',span:'2h'})).json()).away,7200000);
   assert.equal((await(await post({op:'pause'})).json()).live,false);
   assert.ok(stopped);
  },async()=>()=>{stopped=true},mail);
 }finally{console.log=original;}
});
