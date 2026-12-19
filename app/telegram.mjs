import {randomBytes,randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import fs from 'node:fs';
import {home,write} from './state.mjs';

const file=home+'/telegram.json';
const uid=n=>Number.isSafeInteger(n)&&n>0;
export function client(token,request=fetch){
  if(!/^\d+:[\w-]{20,}$/.test(token))throw Error('Invalid token');
  return async(method,data={},signal)=>{
    try{
      const res=await request('https://api.telegram.org/bot'+token+'/'+method,{
        method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
        signal:AbortSignal.any([AbortSignal.timeout(35000),...(signal?[signal]:[])])});
      const body=await res.json();
      if(res.ok&&body.ok)return body.result;
      throw Error();
    }catch{throw Error('Telegram request failed');}
  };
}
const updates=(offset,timeout)=>({offset,timeout,allowed_updates:['message','guest_message']});
export function peer(id,scope,nick=''){
  return {mode:'dm',tg:id,scope,nick,key:randomUUID(),enabled:true,both:true,note:'',greeting:''};
}
export function incoming(update,cfg){
  const guest=!!update.guest_message,m=update.guest_message||update.message;
  if(!m||m.chat?.type!=='private'||!uid(m.chat.id)||!uid(m.from?.id)||m.from.is_bot||
     m.via_bot||m.forward_origin||m.sender_chat||m.business_connection_id||!m.text||!uid(m.message_id))return;
  const owner=cfg.telegram.owner,from=m.from.id,chat=m.chat.id;
  if(guest){
    // No sharing of private bot history. Require a verifiable owner/contact pair.
    if(!m.guest_query_id||chat===from||(from!==owner&&chat!==owner))return;
  }else if(chat!==from||m.guest_query_id)return;
  const id=guest&&from===owner?chat:from,scope=guest?'shared':'direct';
  const tag=/^@([a-zA-Z0-9_]+)(?=$|[\s,:?!])/u.exec(m.text);
  if(!tag)return;
  let text=m.text;
  if(tag[1].toLowerCase()===cfg.telegram.username.toLowerCase())text='@'+cfg.name+text.slice(tag[0].length);
  else if(guest)return;
  const quote=m.reply_to_message?.text;
  return {key:{remoteJid:'tg:'+scope+':'+id,fromMe:from===owner,id:'tg:'+from+':'+m.message_id,
     telegram:{chat,from,guest:guest?m.guest_query_id:null,mid:m.message_id,bot:cfg.telegram.id}},
    messageTimestamp:m.date,message:{extendedTextMessage:{text,...(quote?{contextInfo:{quotedMessage:{conversation:quote}}}:{})}}};
}
export function match(msg,cfg){
  const k=msg?.key,t=k?.telegram,a=cfg.telegram;
  if(!t||!a||t.bot!==a.id||!uid(t.chat)||!uid(t.from)||k.fromMe!==(t.from===a.owner))return;
  if(t.guest?(t.from===t.chat||![t.from,t.chat].includes(a.owner)):t.chat!==t.from)return;
  const id=t.guest&&k.fromMe?t.chat:t.from,scope=t.guest?'shared':'direct';
  if(k.remoteJid!=='tg:'+scope+':'+id)return;
  return cfg.contacts.find(c=>c.enabled&&c.scope===scope&&c.tg===id);
}
export function socket(cfg,api){
  return {ev:new EventEmitter(),async sendMessage(chat,{text},{quoted}){
    if(!match(quoted,cfg)||quoted.key.remoteJid!==chat)throw Error('Changed Telegram chat');
    const t=quoted.key.telegram;
    const content={message_text:Array.from(text).slice(0,4050).join(''),link_preview_options:{is_disabled:true}};
    if(t.guest)return api('answerGuestQuery',{guest_query_id:t.guest,result:{type:'article',id:randomUUID(),title:cfg.name,input_message_content:content}});
    return api('sendMessage',{chat_id:t.chat,text:content.message_text,link_preview_options:content.link_preview_options,
      ...(cfg.quote===false?{}:{reply_parameters:{message_id:t.mid}})});
  }};
}
export async function connectTG(cfg,input,say,secret,persist,worker){
  let token=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)).token:'';
  if(!token&&!worker){
    say('Create a dedicated bot in @BotFather with /newbot. Enable Guest Mode for mentions in existing DMs. Token stored in local app data.');
    token=secret('BotFather token');
  }
  let api=client(token),me;
  try{me=await api('getMe');}
  catch{
    if(worker||!cfg.telegram)throw Error();
    say('Telegram connection failed. Check the network or enter a replacement token for the same bot.');
    token=secret('New token · Enter cancels');
    api=client(token);me=await api('getMe');
    if(cfg.telegram.id===me.id)write(file,{token});
  }
  if((await api('getWebhookInfo')).url){say('This bot uses a webhook. Choose a dedicated bot.');throw Error();}
  if(cfg.telegram&&me.id!==cfg.telegram.id)throw Error('Wrong bot');
  let offset=0,closed=false,loop;
  const sock=socket(cfg,api);
  async function pair(isOwner){
    const code=randomBytes(16).toString('hex');
    say(isOwner?'Open this private link yourself and tap Start. Never forward it.':'Send this one-use link to your friend. Ask them to tap Start.');
    say('https://t.me/'+me.username+'?start='+code);
    say('Waiting up to 2 minutes…');
    const until=Date.now()+120000;
    while(Date.now()<until){
      for(const u of await api('getUpdates',updates(offset,5))){
        offset=u.update_id+1;
        const m=u.message;
        if(m?.chat?.type!=='private'||m.from?.is_bot||!uid(m.from?.id)||m.from.id!==m.chat.id||m.forward_origin||m.text!=='/start '+code)continue;
        const name=[m.from.first_name,m.from.last_name,m.from.username?'@'+m.from.username:''].filter(Boolean).join(' ').replace(/[\p{Cc}\p{Cf}]/gu,' ');
        if((await input('Confirm '+name+' · ID '+m.from.id+' as '+(isOwner?'your account':'your friend')+' [y/N]')).toLowerCase()==='y')return m.from.id;
        return;
      }
    }
    say('Link timed out. Choose Add again.');
  }
  if(!cfg.telegram){
    if(worker)throw Error();
    const owner=await pair(true);
    if(!owner)throw Error();
    write(file,{token});
    cfg.telegram={id:me.id,owner,username:me.username};
    cfg.contacts.push(peer(owner,'direct'));persist();
  }else if(cfg.telegram.username!==me.username){
    if(worker)throw Error();
    cfg.telegram.username=me.username;persist();
  }
  say('Connected to @'+me.username+'. Start your message with @'+me.username+' in shared private chats.');
  return {sock,pair,ok:()=>!closed,async close(){closed=true;loop?.abort();},
    poll(){
      const control=new AbortController();loop=control;
      const signal=control.signal;
      void (async()=>{
        while(!signal.aborted){
          try{
            const batch=await api('getUpdates',updates(offset,20),signal);
            for(const u of batch){
              if(signal.aborted)return;
              const m=incoming(u,cfg);
              if(m)sock.ev.emit('messages.upsert',{type:'notify',messages:[m]});
              offset=u.update_id+1;
            }
            await wait(20);
          }catch{if(!signal.aborted){console.error('Telegram polling interrupted. Check token, network or another running copy. Retrying.');await wait(4000);}}
        }
      })();
      return ()=>control.abort();
    }};
}
