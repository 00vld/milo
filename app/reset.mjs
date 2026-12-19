import fs from 'node:fs';
import path from 'node:path';
import {write} from './state.mjs';

// Called under the same exclusive lock as the worker. Never open a chat or model connection.
export function reset(root,kind){
  if(!['ai','telegram','whatsapp'].includes(kind))throw Error('Unknown reset');
  const file=name=>path.join(root,name);
  const remove=name=>fs.rmSync(file(name),{force:true,recursive:true});
  const read=name=>JSON.parse(fs.readFileSync(file(name),'utf8'));
  const saved=fs.existsSync(file('settings.json'));
  const cfg=saved?read('settings.json'):{contacts:[]};
  if(!Array.isArray(cfg.contacts))throw Error('Bad settings');
  remove('background.json');
  if(kind==='ai'){
    cfg.endpoint=null;
    delete cfg.reg;
    remove('server-key.json');
    // Queued questions include the previous URL. Do not replay them on a new server.
    remove('requests.json');remove('telegram-state/requests.json');
  }else{
    const tg=kind==='telegram';
    const active=(cfg.platform||'whatsapp')===kind;
    const bucket=kind+'Contacts';
    const ids=new Set([...(active?cfg.contacts:[]),...(cfg[bucket]||[])].map(x=>x.key));
    if(fs.existsSync(file('inbox')))for(const f of fs.readdirSync(file('inbox'))){
      if(/^[a-f0-9]{64}\.json$/.test(f)&&ids.has(read('inbox/'+f).key))remove('inbox/'+f);
    }
    if(active)cfg.contacts=[];
    delete cfg[bucket];
    if(tg){
      delete cfg.telegram;
      remove('telegram.json');remove('telegram-state');
    }else{
      remove('link');remove('contacts');remove('requests.json');
    }
  }
  for(const f of fs.readdirSync(root)){
    if(/^(settings|server-key|telegram|background|requests)\.json\.[0-9a-f-]{36}$/.test(f))remove(f);
  }
  if(saved)write(file('settings.json'),cfg);
}
