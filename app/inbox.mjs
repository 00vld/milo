import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {home,write} from './state.mjs';
import {hash} from './storage.mjs';

export function duration(value='8h'){
  const m=/^(\d{1,4})(m|h)$/i.exec(value.trim());
  if(!m)return 0;
  const minutes=Number(m[1])*(m[2].toLowerCase()==='h'?60:1);
  return minutes>=1&&minutes<=1440?minutes*60000:0;
}
export function mailbox(root=home){
  const dir=path.join(root,'inbox'),flag=path.join(root,'away.json');
  function until(){
    try{return JSON.parse(fs.readFileSync(flag,'utf8')).until||0;}catch{return 0;}
  }
  function setAway(ms,at=Date.now()){
    if(!ms)fs.rmSync(flag,{force:true});else write(flag,{until:at+ms});
  }
  const files=()=>fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>/^[a-f0-9]{64}\.json$/.test(f)):[];
  function list(){
    return files().map(f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'))).sort((a,b)=>a.at-b.at);
  }
  function clear(key){
    for(const f of files()){
      const file=path.join(dir,f);
      if(!key||JSON.parse(fs.readFileSync(file,'utf8')).key===key)fs.rmSync(file,{force:true});
    }
  }
  function record(c,token,message,at){
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const dest=path.join(dir,hash(token)+'.json');
    if(fs.existsSync(dest))return true;
    if(files().length>=500)return false;
    const last=c.tg?'TG '+String(c.tg).slice(-4):c.person.find(x=>x.endsWith('@s.whatsapp.net'))?.split('@')[0].slice(-4)||'';
    write(dest,{at,key:c.key,from:(c.nick||'DM')+' …'+last,message});
    return true;
  }
  return {until,setAway,record,list,clear};
}
export function command(q,caller,away){
  const direct=/^\/?(away|back|inbox)(?:\s+(.*))?$/i.exec(q);
  if(direct&&q.startsWith('/'))return {type:caller==='owner'?direct[1].toLowerCase():'restricted',value:direct[2]||''};
  if(caller!=='guest')return;
  const m=/^(?:\/note|leave (?:a )?message|take (?:a )?message)(?:[\s,:]+(.*))?$/is.exec(q)
    ||(away&&/^tell (?:him|her|them)[\s,:]+(.+)$/is.exec(q));
  if(m)return {type:'note',value:(m[1]||'').trim()};
  if(away&&/^(?:hi+|hey+|hello|yo|(?:is |where is |where's )(?:he|she|the owner)(?: there| around| available| free| online)?|are (?:you|they) there)?[?!. ]*$/i.test(q))return {type:'guide'};
}
export function handleMail(action,box,c,token,name,at,live){
  const example='@'+name+' leave a message Call me when you’re free';
  if(action.type==='restricted'||action.type==='inbox')return 'The inbox is private and can only be read on the PC.';
  if(action.type==='guide')return 'They’re away. I can take a note. Try “'+example+'”.';
  if(action.type==='note'&&!action.value)return 'Put the whole note in one message, like “'+example+'”.';
  if(!live)return 'Preview only. No note saved or away status changed.';
  if(action.type==='back'){box.setAway(0);return 'Away mode is off.';}
  if(action.type==='away'){
    const span=duration(action.value||'8h');
    if(!span)return 'Try @'+name+' /away 2h or /away 30m. Maximum 24 hours.';
    box.setAway(span,at);
    return 'Away mode is on for '+(action.value||'8h')+' across enabled DMs. I can take notes when tagged.';
  }
  try{
    return box.record(c,token,action.value,at)?'Got it. I saved your message in their inbox.':'The inbox is full. I couldn’t save that message.';
  }catch{return 'I couldn’t save that note. Please send it to them directly.';}
}
const printable=s=>String(s).replace(/[\p{Cc}\p{Cf}]/gu,' ');
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  process.umask(0o077);
  const [cmd,arg]=process.argv.slice(2),box=mailbox();
  if(cmd==='away'){
    const ms=duration(arg);
    if(!ms){console.error('Use 30m or 2h, up to 24h.');process.exit(2);}
    box.setAway(ms);
  }else if(cmd==='back')box.setAway(0);
  else if(cmd==='clear-inbox'){
    if(arg!=='CLEAR'){console.error('To delete all saved messages, use clear-inbox CLEAR.');process.exit(2);}
    box.clear();
  }else if(cmd!=='inbox')process.exit(2);
  const entries=box.list();
  console.log(box.until()>Date.now()?'Away until '+new Date(box.until()).toISOString():'Away mode off');
  console.log(entries.length+' saved messages. The bot must be LIVE to receive new ones.');
  if(cmd==='inbox')for(const n of entries)console.log(new Date(n.at).toISOString()+' · '+printable(n.from)+'\n  '+printable(n.message));
}
