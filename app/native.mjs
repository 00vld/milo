// An exclusive local socket also works on systems where flock is unavailable.
import {createServer} from 'node:net';
import {mkdirSync,rmSync,copyFileSync} from 'node:fs';
import {home,input} from './state.mjs';
import {reset} from './reset.mjs';

process.umask(0o077);
const lock=createServer(socket=>socket.destroy());
lock.once('error',()=>{
  console.error('Milo needs local port 18782 for its single-instance lock. Close the other copy and retry.');
  process.exit(73);
});
lock.listen(18782,'127.0.0.1',async()=>{
  mkdirSync(home,{recursive:true,mode:0o700});
  const action=process.argv[2];
  if(!['reset','erase'].includes(action)){
    await import('./main.mjs');
    return;
  }
  try{
    let kind='all';
    if(action==='reset'){
      console.log('Native data only · Docker is separate. Platform resets also remove its contacts, notes and history.');
      const selection=await input('1 Fresh start   2 AI server and queues   3 WhatsApp   4 Telegram   Enter cancel');
      kind=({1:'all',2:'ai',3:'whatsapp',4:'telegram'})[selection];
      if(!kind||await input('Type RESET to delete '+kind+' data')!=='RESET')return;
    }
    if(kind==='all'){
      rmSync(home,{recursive:true,force:true});
      copyFileSync(new URL('../default-character.md',import.meta.url),new URL('../persona/character.md',import.meta.url));
    }else reset(home,kind);
    console.log('Local reset complete. Check linked devices and revoke any old provider tokens separately.');
  }finally{lock.close();}
});
