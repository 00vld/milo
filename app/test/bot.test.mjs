import test from 'node:test';
import assert from 'node:assert/strict';
import {proto} from 'baileys';
import {engine,route,profile,defaults,contact,unique,phone,validName,tidy,own,pn} from '../chat.mjs';
const num='919000000001',me=pn(num),a=pn('919000000002'),b=pn('919000000003'),other=pn('919000000004'),group='12000002@g.us';
function fixture(){
  let time=1800000000000,serial=0;
  const sent=[],local=[],remote=[],display=[];
  const sock={user:{id:num+':3@s.whatsapp.net',lid:'501:3@lid'},sendMessage:async(...args)=>{sent.push(args);return true;},
    onWhatsApp:async n=>[{jid:n,exists:true}],signalRepository:{lidMapping:{getLIDForPN:async()=> '502@lid'}}};
  const common={mode:'dm',self:own(sock)};
  const A=profile({...common,person:[a,'502@lid'],nick:'Alex',note:'Cricket fan',both:true});
  const B=profile({...common,person:[b],nick:'Kim',note:'Chess player'});
  const G=profile({...common,mode:'group',chat:group,person:[a],guests:[[b]]});
  const config={...defaults(),contacts:[A,B,G]};
  const opt={config,sock,live:true,local:async x=>{local.push(x);return 'reply '+local.length;},cloud:{label:'API',ask:async x=>{remote.push(x);return 'remote answer';}},
    now:()=>time,report:x=>display.push(x)};
  const msg=(to=a,s='@Milo question',fromMe=true,participant=undefined,ctx={})=>proto.WebMessageInfo.decode(proto.WebMessageInfo.encode({
    key:{id:'m'+ ++serial,remoteJid:to,fromMe,participant},messageTimestamp:time/1000,
    message:{extendedTextMessage:{text:s,contextInfo:ctx}}}).finish());
  const wrap=opts=>engine({...opt,...opts});
  return {A,B,G,config,sock,opt,sent,local,remote,display,msg,wrap,advance:ms=>time+=ms};
}
test('Indian and international formats, common missing country code, valid aliases',()=>{
  assert.equal(phone('90000 00001'),num);assert.equal(phone('+91 90000 00001'),num);
  assert.equal(phone('+44 7700 900123'),'447700900123');assert.throws(()=>phone('123'));assert.throws(()=>phone('+91 12345'));
  assert.ok(validName('Milo'));assert.ok(validName('यार'));assert.ok(!validName('bob *'));
});
test('WhatsApp validates contacts and prevents overlapping identity routes',async()=>{
  const {sock,config}=fixture();const newA=await contact(sock,'919000000002');
  assert.equal(unique(config.contacts,newA),false);
  await assert.rejects(contact(sock,num));
});
test('No replies for ordinary messages, unapproved DMs, forward, media, wrong guests or disabled chat',async()=>{
  const {wrap,msg,A,local,sent}=fixture();const e=wrap();
  for(const m of [msg(a,'hey'),msg(a,'hey @bot'),msg(a,'@botany test'),msg(other),msg(b,'@bot hey',false),
    msg(a,'@bot x',true,null,{isForwarded:true}),{...msg(),message:{imageMessage:{caption:'@bot hi'}}},
    msg(group,'@bot hello',false,other),msg(group,'@bot hi',true),msg(a,'@bot x',true,null,{forwardingScore:1})])
    assert.equal(await e.receive(m),'ignored');
  A.enabled=false;assert.equal(await e.receive(msg()),'ignored');assert.equal(sent.length+local.length,0);e.close();
});
test('Multi-DM traffic is queued and responses go to the correct destinations',async()=>{
  const {wrap,msg,sent,local}=fixture();const e=wrap();
  const one=msg(a,'@bot pineapple?'),two=msg(b,'@milo watermelon?');
  assert.deepEqual(await Promise.all([e.receive(one),e.receive(two)]),['sent','sent']);
  assert.equal(sent[0][0],a);assert.equal(sent[1][0],b);assert.equal(sent[1][2].quoted,two);
  assert.equal(sent[0][1].linkPreview,null);assert.match(local[0].input,/Cricket fan/);
  assert.doesNotMatch(local[1].input,/pineapple|Cricket|Alex/);assert.equal(await e.receive(one),'ignored');e.close();
});
test('An enabled friend can ask locally, never call cloud, never send admin commands',async()=>{
  const {wrap,msg,sent,local,remote}=fixture();const e=wrap();
  assert.equal(await e.receive(msg('502@lid','@bot hi',false)),'sent');
  assert.equal(await e.receive(msg(a,'@bot explain gravity',false)),'sent');
  assert.equal(await e.receive(msg(a,'@bot /cloud what time?',false)),'ignored');
  assert.equal(await e.receive(msg(a,sent[0][1].text)),'ignored');
  assert.equal(remote.length,0);assert.equal(local.length,2);assert.equal(JSON.parse(local[0].input).speaker,'guest');e.close();
});
test('Groups stay blocked even with an old saved group',async()=>{
  const {wrap,msg,sent}=fixture();const e=wrap();
  const tag={mentionedJid:['501@lid']};
  assert.equal(await e.receive(msg(group,'@501 why',false,b,tag)),'ignored');
  assert.equal(await e.receive(msg(group,'@501 why',false,other,tag)),'ignored');
  assert.equal(await e.receive(msg(group,'@501 why',false,b)),'ignored');
  assert.equal(await e.receive(msg(group,'@bot /cloud test',false,a)),'ignored');
  assert.equal(sent.length,0);e.close();
});
test('Three local turns per chat, explicit reset and ten-minute idle expiry',async()=>{
  const {wrap,msg,advance,local}=fixture();const e=wrap();
  for(let i=1;i<=5;i++)await e.receive(msg(a,'@bot ask '+i));
  assert.equal(JSON.parse(local[4].input).recent_tagged_turns.length,3);
  assert.doesNotMatch(JSON.stringify(JSON.parse(local[4].input).recent_tagged_turns),/ask 1/);await e.receive(msg(a,'@bot /reset'));
  await e.receive(msg());assert.equal(JSON.parse(local[5].input).recent_tagged_turns.length,0);
  advance(601000);await e.receive(msg());assert.equal(JSON.parse(local[6].input).recent_tagged_turns.length,0);e.close();
});
test('Explicit DMs to cloud carry just the question, one quote and standard instructions',async()=>{
  const {wrap,msg,config,remote,local}=fixture();const e=wrap();
  config.style='secret preference';await e.receive(msg(a,'@bot secret prior turn'));
  const quote={quotedMessage:{conversation:'is this true?'},stanzaId:'123'};
  await e.receive(msg(a,'@bot /cloud explain this',true,null,quote));
  assert.deepEqual(JSON.parse(remote[0].input),{question:'explain this',quoted_text:'is this true?'});
  assert.doesNotMatch(JSON.stringify(remote),/secret|Alex|Cricket|whatsapp.net|Milo/);
  assert.equal(local.length,1);e.close();
});
test('Cloud off or failing never triggers a fallback or outbound error',async()=>{
  const {wrap,msg,local,sent}=fixture();
  const e=wrap({cloud:null});assert.equal(await e.receive(msg(a,'@bot /cloud test')),'cloud-off');e.close();
  const broken=wrap({cloud:{ask:async()=>{throw Error('blocked');}}});
  await assert.rejects(broken.receive(msg(a,'@bot /cloud test')));assert.equal(local.length+sent.length,0);broken.close();
});
test('The two example prompts now stay on topic with custom names and greetings',async()=>{
  const {A,config,wrap,msg,local,sent}=fixture();config.name='Rio';A.greeting='Hey {name}, {bot} here';
  const e=wrap();await e.receive(msg(a,'@Rio',false));assert.match(sent[0][1].text,/Hey Alex, Rio here/);
  await e.receive(msg(a,'@bot is she righ'));assert.match(local[0].input,/is she righ/);
  await e.receive(msg(a,'@Rio fku'));assert.match(local[1].input,/fku/);assert.equal(local.length,2);
  await e.receive(msg(a,'@Rio is she right?',true,null,{quotedMessage:{conversation:'1+1=2'}}));
  assert.equal(JSON.parse(local[2].input).quoted_text,'1+1=2');
  assert.equal(tidy("I don't understand.",{}),"I don't understand.");e.close();
});
test('Old messages, missing or cross-chat quotes, preview and switched accounts are safe',async()=>{
  const {wrap,msg,sock,advance,sent,display}=fixture();const e=wrap({live:false});
  const old=msg();advance(95000);assert.equal(await e.receive(old),'ignored');
  for(const ctx of [{stanzaId:'lost'},{quotedMessage:{conversation:'xxx'},remoteJid:b}])
    assert.equal(await e.receive(msg(a,'@bot yes',true,null,ctx)),'ignored');
  assert.equal(await e.receive(msg()),'preview');assert.equal(display.length,1);assert.equal(sent.length,0);
  sock.user={id:other};assert.equal(await e.receive(msg()),'ignored');e.close();
});
test('In-flight reply is dropped on pause, and one noisy caller cannot block another permanently',async()=>{
  const {wrap,msg,sent}=fixture();let finish;
  const e=wrap({local:()=>new Promise(r=>{finish=r;})});
  const done=e.receive(msg());await Promise.resolve();e.close();finish('late');assert.equal(await done,'expired');assert.equal(sent.length,0);
  const next=wrap();
  for(let i=0;i<8;i++)await next.receive(msg(a,'@bot hey',false));
  assert.equal(await next.receive(msg(a,'@bot hey',false)),'sent');assert.equal(await next.receive(msg(b)),'sent');next.close();
});
import {store} from '../storage.mjs';
import fs from 'node:fs';
import os from 'node:os';
function temp(t){
  const dir=fs.mkdtempSync(os.tmpdir()+'/dm-');
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  return store(dir);
}
test('A second caller waits more than 150 seconds and gets a reply in the correct DM',async t=>{
 const {wrap,msg,advance,sent}=fixture();let resolve;
 const e=wrap({disk:temp(t),local:({input})=>input.includes('question 1')?new Promise(r=>resolve=r):Promise.resolve('second')});
 const p=e.receive(msg(a,'@bot question 1')),q=e.receive(msg(b,'@bot question 2'));
 advance(360000);resolve('first');
 assert.deepEqual(await Promise.all([p,q]),['sent','sent']);assert.deepEqual(sent.map(x=>x[0]),[a,b]);e.close();
});
test('FIFO resumes interrupted generation and ignores replayed requests across restarts',async t=>{
 const disk=temp(t),{wrap,msg,sent,advance}=fixture();
 const first=msg(a),second=msg(b),e=wrap({disk,local:()=>new Promise(()=>{})});
 e.receive(first);e.receive(second);assert.equal(disk.load().waiting.length,2);e.close();advance(600000);
 const next=wrap({disk});
 await new Promise(r=>setTimeout(r,30));assert.deepEqual(sent.map(x=>x[0]),[a,b]);
 first.messageTimestamp=1800000600;assert.equal(await next.receive(first),'ignored');next.close();
});
test('Ordinary messages are opt-in, capped at five, frozen at tag and isolated by DM',async t=>{
 const {wrap,msg,A,B,local}=fixture(),disk=temp(t),e=wrap({disk});
 await e.receive(msg(a,'private before permission'));assert.equal(disk.get(A.key).recent.length,0);
 A.context=true;
 for(let i=0;i<7;i++)await e.receive(msg(a,'line '+i,false));
 const p=e.receive(msg(a,'@bot is she right?'));await e.receive(msg(a,'later'));await p;
 assert.deepEqual(JSON.parse(local[0].input).prior_messages.map(x=>x.text),['line 2','line 3','line 4','line 5','line 6']);
 await e.receive(msg(b));assert.doesNotMatch(local[1].input,/line |later|Alex/);
 assert.equal(disk.get(B.key).recent.length,0);
 await e.receive(msg(a,'@bot /reset'));assert.deepEqual(disk.get(A.key).recent,[]);e.close();
});
test('Alternate WhatsApp DM identity works, ambiguous matches and groups fail closed',async()=>{
 const {wrap,A,B,msg,sent}=fixture(),e=wrap();
 const m=msg('998@lid');m.key.remoteJidAlt=a;assert.equal(await e.receive(m),'sent');
 B.person.push('998@lid');m.key.id='d';assert.equal(await e.receive(m),'ignored');
 const g=msg(group);g.key.remoteJidAlt=a;assert.equal(await e.receive(g),'ignored');e.close();
});
test('English prompt is shared and the model decides what to say without canned rewrites',async()=>{
 const {wrap,msg,sent}=fixture();let n=0;
 const e=wrap({local:async p=>{assert.match(p.instructions,/English by default/);return ++n===1?'I cannot determine the truth of this statement.':'Yo, did the plan work?';}});
 await e.receive(msg(a,'@bot explain gravity'));assert.equal(n,1);
 assert.match(sent[0][1].text,/I cannot determine/);await e.receive(msg(a,'@bot hello'));
 assert.match(sent[1][1].text,/Yo, did the plan work/);e.close();
});
test('Unknown send outcome never causes a second WhatsApp send',async t=>{
 const {wrap,msg,sock}=fixture(),disk=temp(t);let sends=0;
 sock.sendMessage=async()=>{sends++;throw Error('unknown');};
 const e=wrap({disk}),m=msg(a);await assert.rejects(e.receive(m));e.close();
 const next=wrap({disk});assert.equal(await next.receive(m),'ignored');assert.equal(sends,1);next.close();
});
test('A phone identity learned after pairing routes a new LID without a stored alias',async()=>{
 const {resolveChat}=await import('../chat.mjs');
 const {wrap,sock,msg,sent}=fixture();
 sock.signalRepository.lidMapping.getPNForLID=async()=>b;
 const e=wrap();assert.equal(await e.receive(await resolveChat(sock,msg('667@lid'))),'sent');
 assert.equal(sent[0][0],'667@lid');e.close();
});
test('One transient inference failure retries without duplicating delivery',async()=>{
 const {wrap,msg,sent}=fixture();let count=0;
 const e=wrap({local:async()=>{if(++count===1)throw Object.assign(Error('timeout'),{retryable:true});return 'Recovered';}});
 assert.equal(await e.receive(msg()),'sent');assert.equal(count,2);assert.equal(sent.length,1);e.close();
});
test('Idle compaction retains two turns, isolates DMs and reset forgets the note',async t=>{
 const {wrap,msg,A,B}=fixture(),disk=temp(t),calls=[];
 const e=wrap({disk,local:async p=>{
   calls.push(p);
   if(p.summary){assert.equal(JSON.parse(p.input).exchanges.length,4);return 'Owner likes badminton';}
   return 'okay';
 }});
 for(let i=0;i<6;i++)await e.receive(msg(a,'@bot match '+i));
 await new Promise(r=>setTimeout(r,20));
 assert.equal(disk.get(A.key).summary,'Owner likes badminton');
 assert.equal(disk.get(A.key).turns.length,2);
 await e.receive(msg(b));assert.doesNotMatch(calls.at(-1).input,/badminton/);
 await e.receive(msg(a));assert.match(calls.at(-1).input,/badminton/);
 await e.receive(msg(a,'@bot /reset'));assert.ok(!disk.get(A.key).summary);e.close();
});
test('Memory rewrite yields to new tags and never sends its private note',async t=>{
 const {wrap,msg,A,sent}=fixture(),disk=temp(t);
 let started;const ready=new Promise(r=>started=r);
 let tries=0;
 const e=wrap({disk,local:async p=>{
   if(!p.summary)return 'public answer';
   if(++tries>1)return 'private note';
   started();return new Promise((resolve,reject)=>p.signal.addEventListener('abort',()=>reject(Error('cancelled'))));
 }});
 for(let i=0;i<6;i++)await e.receive(msg(a,'@bot tag '+i));
 await ready;
 assert.equal(await e.receive(msg(b)),'sent');
 await new Promise(r=>setTimeout(r,20));
 assert.equal(tries,2);assert.equal(sent.length,7);assert.doesNotMatch(JSON.stringify(sent),/private note/);
 assert.equal(disk.get(A.key).summary,'private note');e.close();
});
test('Editing character.md changes the next read without restarting',async t=>{
 const {character}=await import('../personality.mjs');
 const d=fs.mkdtempSync(os.tmpdir()+'/voice-');t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 const path=d+'/character.md';fs.writeFileSync(path,'First style');assert.equal(character(path),'First style');
 fs.writeFileSync(path,'Second style');assert.equal(character(path),'Second style');
});
test('Relevant older exchanges and joke pins stay in their original DM, outside cloud',async t=>{
 const {wrap,A,B,msg,local,remote}=fixture(),disk=temp(t);
 A.jokePin='The bot is pretending to be a retired dentist';
 A.ownerPin='likes tennis';A.guestPin='likes chess';
 const old={caller:'guest',question:'Where was our raccoon hiding?',answer:'inside a violin case'};
 disk.put(A.key,{turns:[],recent:[],topics:[],snippets:[old,{...old,question:'museum trip',answer:'other'}]});
 const e=wrap({disk});await e.receive(msg(a,'@bot remember that raccoon?'));
 const p=JSON.parse(local[0].input);assert.deepEqual(p.related_older_exchanges,[old]);
 assert.equal(p.pinned.inside_jokes,A.jokePin);assert.equal(p.pinned.guest,'likes chess');
 await e.receive(msg(b,'@bot raccoon?'));assert.doesNotMatch(local[1].input,/violin|dentist|likes tennis/);
 await e.receive(msg(a,'@bot /cloud raccoon?'));assert.doesNotMatch(remote[0].input,/violin|dentist|likes tennis/);
 await e.receive(msg(a,'@bot /reset'));assert.ok(!disk.get(A.key).snippets);assert.ok(A.jokePin);e.close();
});
test('Long term recall is bounded and keeps the latest two turns out of the archive',async()=>{
 const {applySummary}=await import('../personality.mjs');
 const m={turns:[]};
 for(let i=0;i<90;i++){
   m.turns.push({caller:'owner',question:'joke '+i,answer:'another one'});
   if(m.turns.length===6)applySummary(m,'Inside jokes: fictional bakery');
 }
 assert.equal(m.snippets.length,32);assert.equal(m.turns.length,2);
 assert.equal(m.snippets.at(-1).question,'joke 87');assert.equal(m.turns[1].question,'joke 89');
});
import {mailbox,duration} from '../inbox.mjs';
import {ollama} from '../local.mjs';
function mailboxFixture(t){
 const dir=fs.mkdtempSync(os.tmpdir()+'/mail-');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return {box:mailbox(dir),dir};
}
test('Qwen sees the speaker, recipient, prior turns and current request separately',async()=>{
 const {wrap,msg,local}=fixture(),e=wrap();
 await e.receive(msg(a,'@Milo she stole the last slice'));
 await e.receive(msg(a,'@Milo say something to her'));
 await e.receive(msg(a,'@Milo type it out'));
 await e.receive(msg(a,'@Milo tease him',false));
 const turn=ollama('qwen3',local[1]).messages;
 assert.deepEqual(turn.map(t=>t.role),['system','user','assistant','user']);
 assert.equal(JSON.parse(turn[1].content).from,'owner');
 assert.equal(JSON.parse(turn.at(-1).content).reply_plan.to,'guest');
 assert.equal(local[2].focus.to,'guest');assert.equal(local[3].focus.to,'owner');e.close();
});
test('Recall tells reported details apart from assistant guesses and jokes',async()=>{
 const {wrap,msg,local,A}=fixture();A.jokePin='imaginary bakery';A.guestPin='likes cycling';
 const e=wrap();await e.receive(msg(a,'@bot hello'));await e.receive(msg(a,'@bot what you know about her'));
 const p=local[1],wire=ollama('qwen3',p).messages;
 assert.equal(p.focus.intent,'recall');assert.equal(p.focus.subject,'guest');assert.equal(wire.length,2);
 assert.match(wire[1].content,/likes cycling/);assert.doesNotMatch(wire[1].content,/imaginary bakery|reply 1/);e.close();
});
test('Wrong addressee or empty acknowledgement gets one rewrite before sending',async()=>{
 const {wrap,msg,sent}=fixture();let i=0;
 const e=wrap({local:async()=>['Milo, why are you doing this?','Leave some pizza for the rest of us.','Right. Noted.','So we’re calling it a draw?'][i++]});
 await e.receive(msg(a,'@bot be mad at her'));await e.receive(msg(a,'@bot no'));
 assert.equal(i,4);assert.equal(sent.length,2);assert.match(sent[0][1].text,/pizza/);assert.match(sent[1][1].text,/draw/);e.close();
});
test('Guest notes persist once and never enter AI requests, replies or context',async t=>{
 const {box,dir}=mailboxFixture(t),{wrap,msg,A,local,sent}=fixture(),disk=temp(t);
 A.context=true;
 const e=wrap({disk,box});
 const m=msg(a,'@milo leave a message Call at noon',false);
 assert.equal(await e.receive(m),'sent');assert.equal(await e.receive(m),'ignored');
 assert.equal(mailbox(dir).list()[0].message,'Call at noon');assert.equal(box.list().length,1);
 assert.equal(local.length,0);assert.doesNotMatch(sent[0][1].text,/noon/);
 await e.receive(msg(a,'@milo /inbox',false));await e.receive(msg(a,'@milo what do you remember?'));
 assert.doesNotMatch(JSON.stringify(local),/noon/);assert.doesNotMatch(JSON.stringify(disk.get(A.key)),/noon/);
 box.clear(A.key);assert.deepEqual(box.list(),[]);e.close();
});
test('Away expires, requires an owner, ignores untagged messages and stays DM only',async t=>{
 const {box}=mailboxFixture(t),{wrap,msg,advance,local}=fixture();const e=wrap({box});
 await e.receive(msg(a,'@milo /away 1h',false));assert.equal(box.until(),0);
 await e.receive(msg(a,'@milo /away 30m'));assert.ok(box.until()>0);
 assert.equal(await e.receive(msg(a,'hey',false)),'ignored');
 assert.equal(await e.receive(msg(b,'@bot /note not approved',false)),'ignored');
 assert.equal(await e.receive(msg(group,'@bot /note not approved',false,a)),'ignored');
 await e.receive(msg(a,'@milo hello',false));await e.receive(msg(a,'@milo tell him bring snacks',false));
 assert.equal(box.list().length,1);assert.equal(local.length,0);
 advance(1900000);await e.receive(msg(a,'@milo hello',false));assert.equal(local.length,1);
 await e.receive(msg(a,'@bot /back'));assert.equal(box.until(),0);assert.equal(duration('25h'),0);e.close();
});
test('Preview does not save notes or change away state',async t=>{
 const {box}=mailboxFixture(t),{wrap,msg}=fixture();const e=wrap({box,live:false});
 await e.receive(msg(a,'@Milo /away 2h'));await e.receive(msg(a,'@Milo /note hi',false));
 assert.equal(box.until(),0);assert.equal(box.list().length,0);e.close();
});
