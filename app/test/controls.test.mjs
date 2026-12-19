import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import http from 'node:http';
const root=fileURLToPath(new URL('../',import.meta.url));
const launcher=path.join(root,'entrypoint.sh');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bpd-'));
  const sub=path.join(dir,'.local/share/botphone');
  fs.mkdirSync(sub,{recursive:true});
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const env={...process.env,HOME:dir,TMPDIR:dir};
  function run(code){
    const r=spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:root,env,encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
    return r.stdout;
  }
  return {dir,sub,env,run};
}
test('A new volume cannot start, pair or approve itself unattended',t=>{
  const {dir,env}=fixture(t);
  const r=spawnSync('bash',[launcher,'serve'],{env,timeout:7000,encoding:'utf8'});
  assert.equal(r.status,1);assert.match(r.stderr,/Background replies are off/);
  assert.ok(!fs.existsSync(path.join(dir,'botphone.ready')));
});
test('LIVE approval covers exactly the selected chats, endpoint and preferences',t=>{
  const {run}=fixture(t);
  run(`
    import {save,arm,approved,disarm} from './state.mjs';
    import assert from 'node:assert/strict';
    const cfg={contacts:[{enabled:true}],endpoint:{url:'http://localhost:11434/api',model:'test'}};
    save(cfg);assert.ok(!approved(cfg));arm(cfg);assert.ok(approved(cfg));
    assert.ok(!approved({...cfg,contacts:[{enabled:true,both:true}]}));
    assert.ok(!approved({...cfg,endpoint:{url:'http://localhost:8080/v1'}}));
    save(cfg);assert.ok(!approved(cfg));arm(cfg);disarm();assert.ok(!approved(cfg));
    cfg.contacts[0].enabled=false;save(cfg);assert.throws(()=>arm(cfg));
  `);
});
test('Keys are separate from profiles, owner-only, bound to one URL and erasable',t=>{
  const {run,sub}=fixture(t);
  run(`
    import {save,saveKey,keyFor} from './state.mjs';
    import assert from 'node:assert/strict';
    save({name:'demo'});assert.equal(keyFor('a'),'');
    saveKey('a','fake-secret');assert.equal(keyFor('a'),'fake-secret');assert.equal(keyFor('b'),'');
  `);
  for(const f of ['settings.json','server-key.json'])assert.equal(fs.statSync(path.join(sub,f)).mode&0o777,0o600);
  assert.ok(!fs.readFileSync(path.join(sub,'settings.json'),'utf8').includes('fake-secret'));
  run("import {forgetKey} from './state.mjs';forgetKey()");
  assert.ok(!fs.existsSync(path.join(sub,'server-key.json')));
});
test('The launcher keeps its lock until exit, including abrupt termination',async t=>{
  const {dir,env}=fixture(t);
  const script=path.join(dir,'entrypoint.sh');
  fs.copyFileSync(launcher,script);
  fs.writeFileSync(path.join(dir,'main.mjs'),"console.log('ready');if(process.argv[2]==='hold')setInterval(()=>{},1000)");
  const first=spawn('bash',[script,'hold'],{env});
  try{
    const line=await once(first.stdout,'data');assert.match(String(line[0]),/ready/);
    assert.equal(spawnSync('bash',[script],{env}).status,73);
  }finally{const dead=once(first,'exit');first.kill('SIGKILL');await dead;}
  assert.equal(spawnSync('bash',[script],{env}).status,0);
});
test('A health check requires a recent connected worker heartbeat',t=>{
  const {dir,env}=fixture(t);
  const file=path.join(dir,'botphone.ready');
  const health=()=>spawnSync(process.execPath,['health.mjs'],{cwd:root,env}).status;
  assert.equal(health(),1);fs.writeFileSync(file,'ready');assert.equal(health(),0);
  fs.utimesSync(file,0,0);assert.equal(health(),1);
});
test('The background worker handles new tags, ignores ordinary messages, restarts and redacts output',{timeout:18000},async t=>{
  const {dir,env,run}=fixture(t);
  for(const file of fs.readdirSync(root).filter(f=>f.endsWith('.mjs')))fs.copyFileSync(path.join(root,file),path.join(dir,file));
  fs.copyFileSync(launcher,path.join(dir,'entrypoint.sh'));
  fs.symlinkSync(path.join(root,'node_modules'),path.join(dir,'node_modules'),'dir');
  let calls=0;
  const srv=http.createServer(async(req,res)=>{
    if(req.url==='/api/tags')return res.end(JSON.stringify({models:[{name:'demo'}]}));
    let text='';for await(const chunk of req)text+=chunk;
    assert.equal(req.url,'/api/chat');assert.match(text,/private-question/);assert.equal(req.headers.authorization,'Bearer fake-key');
    calls++;res.end(JSON.stringify({message:{content:'private-answer'}}));
  });
  srv.listen(0,'127.0.0.1');await once(srv,'listening');
  t.after(()=>srv.close());
  const url='http://127.0.0.1:'+srv.address().port+'/api';
  run(`
    import {save,saveKey,arm} from './state.mjs';
    import {defaults,profile,pn} from './chat.mjs';
    const c=defaults();c.endpoint={url:'${url}',model:'demo',needsKey:true};
    c.contacts=[profile({mode:'dm',self:[pn('10001')],person:[pn('10002')],both:true,nick:'private-nick'})];
    save(c);saveKey(c.endpoint.url,'fake-key');arm(c);
  `);
  fs.writeFileSync(path.join(dir,'whatsapp.mjs'),`
    import {EventEmitter} from 'node:events';
    import fs from 'node:fs';
    import assert from 'node:assert/strict';
    export async function connect(input,say,disconnected,allowPair){
      assert.equal(allowPair,false);
      const ev=new EventEmitter();
      const sock={ev,user:{id:'10001@s.whatsapp.net'},async sendMessage(target,body){
        assert.equal(target,'10002@s.whatsapp.net');assert.match(body.text,/private-answer/);
        fs.appendFileSync('posted','x');return {ok:true};
      }};
      setImmediate(()=>{
        const msg=(id,text)=>({key:{id:id+(fs.existsSync('posted')?'second':'first'),remoteJid:'10002@s.whatsapp.net',fromMe:false},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:text}});
        ev.emit('messages.upsert',{type:'notify',messages:[msg('1','ordinary'),msg('2','@bot private-question'),msg('2','@bot private-question')]});
      });
      return {sock,ok:()=>true,close:async()=>{}};
    }
  `);
  for(let n=1;n<=2;n++){
    const child=spawn('bash',['entrypoint.sh','serve'],{env,cwd:dir});
    const done=once(child,'exit');let log='';
    for(const io of [child.stderr,child.stdout])io.on('data',d=>log+=d);
    try{
      const posted=path.join(dir,'posted');
      for(let i=0;i<120&&child.exitCode===null&&(!fs.existsSync(posted)||fs.statSync(posted).size<n);i++)await delay(40);
      assert.equal(child.exitCode,null,log);
      assert.equal(fs.readFileSync(posted,'utf8'),'x'.repeat(n));
      assert.equal(calls,n);
      assert.ok(fs.existsSync(path.join(dir,'botphone.ready')));
      assert.doesNotMatch(log,/10002|private-|fake-key/);
    }finally{child.kill('SIGTERM');await done;}
    assert.equal(child.exitCode,0);
    assert.ok(!fs.existsSync(path.join(dir,'botphone.ready')));
  }
});
