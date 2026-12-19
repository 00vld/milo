import {test} from 'node:test';
import assert from 'node:assert/strict';
import {incoming,peer,socket,client} from '../telegram.mjs';
import {engine,defaults,route,prompt,canned} from '../chat.mjs';
import {render} from '../appearance.mjs';

function fixture(){
 const cfg={...defaults(),myName:'V',platform:'telegram',telegram:{id:99,owner:11,username:'SampleBot'},
  contacts:[peer(11,'direct'),peer(22,'direct','Ana'),peer(22,'shared','Bee')]};
 const sent=[],asked=[];
 const sock=socket(cfg,async(...args)=>{sent.push(args);return true;});
 const bot=engine({config:cfg,sock,live:true,local:async p=>{asked.push(p);return 'Good to see you again! '+asked.length;}});
 let id=1;
 const msg=(from,chat,text='@SampleBot how are you',extra={})=>incoming({[from===chat?'message':'guest_message']:{
   chat:{id:chat,type:'private'},from:{id:from},message_id:id++,date:Math.floor(Date.now()/1000),text,
   ...(from===chat?{}:{guest_query_id:'xyz'}),...extra}},cfg);
 return {bot,cfg,sent,asked,msg};
}
test('Telegram owner and friend direct bot DMs and a shared chat have independent memories',async()=>{
 const {bot,sent,asked,msg}=fixture();
 for(const m of [msg(11,11),msg(22,22),msg(11,22),msg(22,11)])assert.equal(await bot.receive(m),'sent');
 assert.deepEqual(sent.map(x=>x[0]),['sendMessage','sendMessage','answerGuestQuery','answerGuestQuery']);
 assert.equal(sent[1][1].chat_id,22);assert.equal(sent[2][1].guest_query_id,'xyz');
 assert.deepEqual(asked.map(x=>x.focus.targetName),['V','Ana','V','Bee']);
 assert.deepEqual(asked.map(p=>JSON.parse(p.input).recent_tagged_turns.length),[0,0,0,1]);bot.close();
});
test('Telegram ignores groups, strangers, forwards, bots, unrelated and untagged DMs',async()=>{
 const {bot,sent,msg,cfg}=fixture();
 for(const m of [msg(22,11,'hi'),msg(22,11,'@Milo hi'),msg(22,33),msg(33,11),msg(33,33),msg(22,22,undefined,{forward_origin:{}}),msg(22,11,undefined,{chat:{type:'group',id:11}}),msg(22,22,undefined,{from:{id:22,is_bot:true}})])assert.equal(await bot.receive(m),'ignored');
 cfg.contacts[2].both=false;
 assert.equal(await bot.receive(msg(22,11)),'ignored');
 assert.equal(sent.length,0);bot.close();
});
test('Telegram quote context and preferred names follow addressee',()=>{
 const {cfg,msg,bot}=fixture();cfg.contacts[2].myName='Bro';
 const r=route(msg(22,11,'@SampleBot tell him hi',{reply_to_message:{text:'hello'}}),cfg,[]);
 assert.equal(r.quote,'hello');assert.equal(prompt(r,cfg,[]).focus.targetName,'Bro');
 cfg.greeting='Hi {name}';assert.equal(canned({...r,quote:'',question:'hi'},cfg),'Hi Bee');
 bot.close();
});
test('Telegram layout, owner and friend greeting, source and quote options',async()=>{
 const {cfg,bot,sent,msg}=fixture();cfg.greeting='Hey {name}';cfg.quote=false;cfg.layout='plain';
 assert.equal(await bot.receive(msg(11,11,'@Milo hi')),'sent');
 assert.equal(sent[0][1].text,'Hey V');assert.equal(sent[0][1].reply_parameters,undefined);
 cfg.contacts[1].layout='custom';cfg.contacts[1].template='{bot} → {name} ({source})';
 await bot.receive(msg(22,22,'@bot hey'));assert.equal(sent[1][1].text,'Milo → Ana (local AI)\nHey Ana');
 assert.equal(render({name:'Milo',layout:'compact'},{},'owner','hello','AI'),'Milo · hello');bot.close();
});
test('Telegram network errors never echo a token and requests disallow redirects',async()=>{
 const api=client('1234:abcdefghijklmnopqrstuv',async(url,opts)=>{assert.equal(opts.redirect,'error');throw Error(url);});
 await assert.rejects(api('getMe'),{message:'Telegram request failed'});
});
