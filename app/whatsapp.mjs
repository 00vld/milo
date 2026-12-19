import {makeWASocket,useMultiFileAuthState,DisconnectReason} from 'baileys';
import pino from 'pino';
import {setTimeout as sleep} from 'node:timers/promises';
import {phone,own,pn} from './chat.mjs';
import {link} from './state.mjs';
const logger=pino({level:'silent'});

export async function connect(ask,say,disconnected,allowPair=true){
  const session=await useMultiFileAuthState(link);
  let pair,stopped=false,active=false,saves=Promise.resolve(),sock;
  if(!session.state.creds.account){
    if(!allowPair)return null;
    say('WhatsApp linking is unofficial. This account could be restricted. The linked client can receive other chats too.');
    say('Link your own account. In the next step you will choose private chats.');
    pair=phone(await ask('Your WhatsApp number (10 digits = India, or +country code)'));
    if(await ask('Link +'+pair+'? Type LINK to continue')!=='LINK')throw Error('Cancelled');
  }
  for(let round=0;round<3;round++){
    let finished=false,requested=false;
    sock=makeWASocket({auth:session.state,logger,markOnlineOnConnect:false,syncFullHistory:false,
      shouldSyncHistoryMessage:()=>false,emitOwnEvents:false,generateHighQualityLinkPreview:false,connectTimeoutMs:35000});
    const current=sock;
    current.ev.on('creds.update',()=>{
      if(stopped)return;
      saves=saves.then(()=>session.saveCreds()).catch(()=>{void current.end(undefined);});
    });
    const status=await new Promise(resolve=>{
      const end=state=>{if(!finished){finished=true;clearTimeout(timer);resolve(state);}};
      const timer=setTimeout(()=>end('failed'),pair?150000:45000);
      current.ev.on('connection.update',update=>{
        if(stopped||current!==sock)return;
        if(update.qr&&!requested&&!finished){
          requested=true;
          if(!pair)return end('failed');
          current.requestPairingCode(pair).then(code=>{
            if(finished||stopped)return;
            say('Keep this code private. Open WhatsApp → Linked devices → Link a device → Link with phone number instead.');
            say(code.slice(0,4)+'-'+code.slice(4));
          }).catch(()=>end('failed'));
        }
        if(update.connection==='open'){active=true;end('open');}
        if(update.connection==='close'){
          if(active){active=false;disconnected();return;}
          end(update.lastDisconnect?.error?.output?.statusCode===DisconnectReason.restartRequired?'retry':'failed');
        }
      });
    });
    await saves;
    if(status==='open'&&active&&(!pair||own(sock).includes(pn(pair))))return {
      sock,ok:()=>active&&!stopped,
      async close(logout=false){
        stopped=true;active=false;
        let confirmed=false;
        if(logout)try{
          await Promise.race([sock.logout(),sleep(6000,0,{ref:false}).then(()=>{throw Error('Timeout');})]);
          confirmed=true;
        }catch{}
        try{await sock.end(undefined);}catch{}
        await saves;return confirmed;
      }
    };
    try{await current.end(undefined);}catch{}
    if(status!=='retry')break;
    await sleep(600);
  }
  stopped=true;throw Error('WhatsApp connection failed');
}
