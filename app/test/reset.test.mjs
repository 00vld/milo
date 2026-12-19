import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {reset} from '../reset.mjs';
import {write} from '../state.mjs';
function fixture(t,active){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'milo-reset-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=n=>path.join(root,n);
 const cfg={name:'Milo',platform:active,endpoint:{url:'old'},reg:{id:'test'},telegram:{owner:11}};
 for(const s of ['telegram','whatsapp'])cfg[s===active?'contacts':s+'Contacts']=[{key:s}];
 write(file('settings.json'),cfg);
 for(const d of ['link','contacts','telegram-state','inbox'])fs.mkdirSync(file(d));
 for(const f of ['server-key','telegram','link/session','requests','telegram-state/requests','contacts/data','background'])write(file(f+'.json'),{test:1});
 for(const [i,key] of ['telegram','whatsapp'].entries())write(file('inbox/'+String(i).repeat(64)+'.json'),{key});
 return {root,exists:n=>fs.existsSync(file(n)),load:()=>JSON.parse(fs.readFileSync(file('settings.json'))),notes:()=>fs.readdirSync(file('inbox'))};
}
for(const active of ['telegram','whatsapp'])for(const kind of ['telegram','whatsapp']){
 test('Clear '+kind+' while using '+active,t=>{
  const {root,exists,load,notes}=fixture(t,active);
  reset(root,kind);reset(root,kind);
  const saved=load();
  assert.equal(saved.contacts.length,active===kind?0:1);
  assert.equal(saved[kind+'Contacts'],undefined);
  assert.equal(!!saved.telegram,kind!=='telegram');
  assert.equal(exists('telegram.json'),kind!=='telegram');
  assert.equal(exists('telegram-state'),kind!=='telegram');
  assert.equal(exists('link/session.json'),kind!=='whatsapp');
  assert.equal(exists('contacts'),kind!=='whatsapp');
  assert.equal(exists('server-key.json'),true);
  assert.equal(exists('background.json'),false);
  assert.deepEqual(notes(),[(kind==='telegram'?'1':'0').repeat(64)+'.json']);
 });
}
test('AI reset clears API and queues without changing logins',t=>{
 const {root,exists,load,notes}=fixture(t,'whatsapp');
 reset(root,'ai');
 for(const f of ['server-key.json','requests.json','telegram-state/requests.json','background.json'])assert(!exists(f));
 assert(!load().endpoint&&!load().reg);
 assert(exists('telegram.json')&&exists('link/session.json')&&exists('contacts/data.json'));
 assert.equal(notes().length,2);
});
test('An unused installation stays fresh',t=>{
 const {root,exists}=fixture(t,'telegram');
 fs.unlinkSync(path.join(root,'settings.json'));
 reset(root,'ai');assert(!exists('settings.json'));
});
