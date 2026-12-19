import {connectTG,peer} from './telegram.mjs';
import {appearance,render} from './appearance.mjs';
import {mailbox} from './inbox.mjs';
import {webEnabled} from './web.mjs';
import {resolveChat} from "./chat.mjs";
import {store} from './storage.mjs';
import {dashboard} from './dashboard.mjs';
let disk;
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {defaults,engine,clean,own,valid,validName,phone,unique,group,tones,contact} from './chat.mjs';
import {home,input,link,settings,save,arm,approved,disarm,forgetKey,keyFor,saveKey} from './state.mjs';
import {connect} from './whatsapp.mjs';

import {chooseServer,EndpointError} from './endpoint.mjs';
import {apiAccess,planAccess} from './cloud.mjs';

process.umask(0o077);
const mode=process.argv[2]||'menu';
const native=process.env.MILO_NATIVE==='1';
const worker=mode==='serve';
const say=worker?()=>{}:console.log;
const ready=tmpdir()+'/botphone.ready';
const bundledUrl='http://127.0.0.1:11435/api';
let serverKey='',heartbeat;
let cfg,transport,backend,cloud,bot,exiting=false;
const persist=()=>save(cfg);
const load=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const number=c=>c.person.find(x=>x.endsWith('@s.whatsapp.net'))?.split('@')[0]||'';
const tg=()=>cfg.platform==='telegram';
const tag=()=>tg()?'@'+(cfg.telegram?.username||cfg.name):'@'+cfg.name+' or @bot';
const title=c=>c.tg?('Telegram · '+(c.tg===cfg.telegram.owner?'your bot DM':(c.nick||'…'+String(c.tg).slice(-4))+' · '+(c.scope==='shared'?'shared DM':'private bot DM'))+(c.both?'':' · owner only')):(c.nick?clean(c.nick)+' · ':'')+(c.mode==='group'?'group …'+c.chat.split('@')[0].slice(-5):'DM')+
  ' · …'+number(c).slice(-4)+' · '+(c.mode==='group'?1+c.guests.length+' caller(s)':c.both?'both can tag':'you only');
const numbers=s=>[...new Set(s.split(/[,;]+/).map(x=>phone(x)))];
async function quit(code=0){
  if(exiting)return;
  exiting=true;bot?.close();backend?.stop();clearInterval(heartbeat);
  if(worker)fs.rmSync(ready,{force:true});
  say('Stopping Milo…');
  const timer=setTimeout(()=>{console.error('Check any remaining connections in account settings.');process.exit(1);},11000);
  timer.unref();
  await Promise.allSettled([transport?.close(),cloud?.close()]);
  process.exit(code);
}
for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>void quit());
async function selectPlatform(){
  const prev=cfg.platform||'whatsapp';
  let a;
  do{a=await input('1 WhatsApp   2 Telegram   Enter keeps '+prev);}while(!['','1','2'].includes(a));
  const next=a?(a==='2'?'telegram':'whatsapp'):prev;
  if(prev!==next){
    await transport?.close();transport=undefined;
    cfg[prev+'Contacts']=cfg.contacts;
    cfg.contacts=cfg[next+'Contacts']||[];
    delete cfg[next+'Contacts'];
  }
  cfg.platform=next;persist();chooseDisk();
  say('Active · '+next+' · other platform paused. Each has separate chats and memory. Away status and inbox are shared.');
}
function chooseDisk(){
  if(!tg()){disk=store();return;}
  const dir=home+'/telegram-state';
  fs.mkdirSync(dir,{recursive:true,mode:0o700});disk=store(dir);
}
async function whatsapp(){
  if(tg()){
    if(!transport?.ok())transport=await connectTG(cfg,input,say,keyInput,persist,worker);
    return transport.sock;
  }
  if(!transport?.ok()){
    say('Connecting WhatsApp…');
    transport=await connect(input,say,()=>{
      console.error('WhatsApp disconnected. Check Linked devices if this persists.');
      void quit(1);
    },!worker);
    if(!transport)throw Error('Pair in the console first');
  }
  const ids=own(transport.sock);
  if(cfg.contacts.some(c=>!c.self.some(x=>ids.includes(x))))throw Error('Different linked account');
  return transport.sock;
}
async function change(current,label,max=300){
  const next=clean(await input(label+' · Enter keeps, - clears')).slice(0,max);
  return next==='-'?'':next||current;
}
async function personality(short=false){
  while(true){
    const name=clean(await input('Bot name · Grok or @Grok ['+cfg.name+']')).replace(/^@/,'');
    if(!name)break;
    if(validName(name)){cfg.name=name;break;}
    say('Use a single word starting with a letter, up to 20 characters.');
  }
  cfg.myName=await change(cfg.myName,'What should '+cfg.name+' call you? Shareable name or nickname',40);
  await appearance(cfg,null,input,say);
  if(!short){
    const tone=await input('1 Playful   2 Dry wit   3 Warm   4 Direct ['+(cfg.tone+1)+']');
    if(/^[1-4]$/.test(tone))cfg.tone=Number(tone)-1;
    cfg.style=await change(cfg.style,'Local style, e.g. short replies, no emojis',180);
    cfg.greeting=await change(cfg.greeting,'Default greeting · {bot} and {name} are optional',180);
  }
  persist();say('Use '+tag());
}
async function add(initial=''){
  const first=tg()&&!cfg.telegram;
  const sock=await whatsapp();
  if(tg()){
    const owner=cfg.telegram.owner;
    if(!cfg.contacts.some(c=>c.tg===owner)){
      cfg.contacts.push(peer(owner,'direct'));persist();
    }
    if(first&&(await input('Your own bot DM is ready. Add a friend now? [y/N]')).toLowerCase()!=='y')return;
    say('Shared lets you both tag the bot inside your DM. Direct lets your friend message the bot privately. Memory stays separate.');
    const mode=await input('1 Shared DM (enable Guest Mode in BotFather)   2 Direct   3 Both   Enter Back');
    if(!/^[123]$/.test(mode))return;
    const id=await transport.pair(false);
    if(!id||id===owner){say('No friend added.');return;}
    const nick=clean(await input('What should '+cfg.name+' call this friend?')).slice(0,40);
    for(const scope of mode==='3'?['direct','shared']:[mode==='1'?'shared':'direct']){
      if(cfg.contacts.some(c=>c.tg===id&&c.scope===scope)){say('Already saved · '+scope);continue;}
      const c=peer(id,scope,nick);
      if(scope==='shared')c.both=(await input('Can this friend also tag the bot in your DM? [Y/n]')).toLowerCase()!=='n';
      cfg.contacts.push(c);persist();say('Saved '+title(c));
    }
    return;
  }
  say('PRIVATE DMs ONLY · Groups are blocked. Existing DMs stay saved.');
  say('Enter the phone numbers of friends you want to chat with. Separate multiple numbers with commas.');
  say('Use +country code outside India. Press Enter to go back.');
  while(true){
    const raw=initial||await input('Friends’ WhatsApp numbers');
    initial='';
    if(!raw)return;
    let list;
    try{list=numbers(raw);}catch{say('Invalid number. Use 10 Indian digits or +country code. Try again.');continue;}
    const items=[];
    for(const n of list){
      try{
        const c=await contact(sock,n);
        if(unique([...cfg.contacts,...items],c))items.push(c);
        else say('Already saved · …'+n.slice(-4));
      }catch{say('Could not verify …'+n.slice(-4)+'. Use your friend’s WhatsApp number.');}
    }
    if(!items.length)continue;
    let answer;
    do{answer=(await input('Can these '+items.length+' friends also use @'+cfg.name+'? [y/N]')).toLowerCase();}
    while(!['','y','yes','n','no'].includes(answer));
    for(const c of items){c.both=answer.startsWith('y');c.nick=clean(await input('Nickname for …'+number(c).slice(-4)+' · optional')).slice(0,40);cfg.contacts.push(c);say('Saved '+title(c));}
    persist();return;
  }
}
async function people(){
  while(true){
    cfg.contacts.forEach((c,i)=>say((i+1)+' '+(c.enabled?'● ':'○ ')+title(c)));
    const answer=await input('A Add chats   number Edit   Enter Back');
    if(!answer)return;
    if(answer.toLowerCase()==='a'){await add();continue;}
    const i=Number(answer)-1,c=cfg.contacts[i];if(!c)continue;
    say('Settings for '+title(c));
    say('Nicknames, notes and greetings can appear in this chat. Use only facts safe to share.');
    const choice=await input('1 Personalize   2 Who can tag   3 Pause/resume   4 Delete   5 Recent messages   6 Reset memory   Enter Back');
    if(choice==='1'){
      say('Current note · '+(c.note||'none')+'\nGreeting · '+(c.greeting||'automatic'));
      if(!tg()||c.tg!==cfg.telegram.owner)c.nick=await change(c.nick,'What should the bot call them?',40);
      c.myName=await change(c.myName,'What should it call you here? Default '+(cfg.myName||'no nickname'),40);
      await appearance(cfg,c,input,say);
      c.note=await change(c.note,'Chat context, e.g. we are friends who argue about cricket',350);
      c.greeting=await change(c.greeting,'Greeting when tagged · try Hey {name}, {bot} here!',180);
    }else if(choice==='2'){
      if(c.scope==='direct'){say('Use Pause/resume to control a direct bot chat.');continue;}
      c.both=(await input('Let your friend tag the bot? [y/N]')).toLowerCase()==='y';
      if(!c.both)c.web=false;
    }else if(choice==='5'){
      if(tg()){say('Telegram uses tagged messages and quotes only.');continue;}
      say('While live, keep the last 5 ordinary texts locally for this DM. They go to your AI server with a tag.');
      if(c.context){
        if(await input('Type OFF to disable and remove this context')==='OFF'){
          c.context=false;disk.clearRecent(c.key);
        }
      }else c.context=await input('If both people agree, type AGREE to enable')==='AGREE';
    }else if(choice==='6'){
      if(await input('Type RESET to clear this DM’s memory and pending questions')==='RESET')disk.clear(c.key);
    }else if(choice==='3')c.enabled=!c.enabled;
    else if(choice==='4'&&await input('Type DELETE to forget these settings')==='DELETE'){mailbox().clear(c.key);disk.clear(c.key);cfg.contacts.splice(i,1);}
    persist();
  }
}
function keyInput(label='API key (hidden, Enter for none)'){
  if(!process.stdin.isTTY)throw new EndpointError('Enter keys only from your own terminal.');
  const r=spawnSync('bash',['-c','IFS= read -rs -p "$1  " key && printf "%s" "$key"','bash',label],{stdio:['inherit','pipe','inherit']});
  say('');
  try{if(r.status!==0)throw new EndpointError('Cancelled.');return r.stdout.toString().trim();}
  finally{r.stdout?.fill(0);}
}

async function direct(reconnect=false,bundled=false,urlInput=''){
  try{
    let nextKey='';
    const result=await chooseServer({
      saved:cfg.endpoint,reconnect,say,unattended:worker,
      input:async label=>{
        if(worker)throw Error('Interactive setup needed');
        if(label.startsWith('API URL')){
          if(bundled)return bundledUrl;
          if(urlInput)return urlInput;
        }
        if(!cfg.endpoint && label.startsWith('API URL'))
          return (await input('Server URL [http://127.0.0.1:11434]'))||'http://127.0.0.1:11434';
        return input(label);
      },
      secret:url=>{
        if(bundled||(reconnect&&!cfg.endpoint.needsKey))return '';
        if(reconnect)nextKey=keyFor(url);
        if(!worker&&!nextKey)nextKey=keyInput();
        if(reconnect&&cfg.endpoint.needsKey&&!nextKey)throw new EndpointError('Server key missing. Choose AI server to change settings.');
        return nextKey;
      }
    });
    backend?.stop();backend=result.backend;serverKey=nextKey;
    if(!reconnect){
      forgetKey();
      cfg.endpoint={...result.saved,needsKey:Boolean(nextKey)};persist();
    }
    return true;
  }catch(e){
    if(worker)console.error('AI connection failed. Check the model, URL and key in the setup console.');
    else say(e instanceof EndpointError?e.message:'Unable to connect. Check the server URL and model.');
    return false;
  }
}
const pastedURL=s=>/^https?:[/][/]/i.test(s);
async function localMenu(initial=''){
  if(cfg.endpoint)say('Selected · '+cfg.endpoint.url+' · '+cfg.endpoint.model);
  say('Paste your server URL here, e.g. http://127.0.0.1:8080/v1 for llama.cpp');
  say('1  Enter a URL · Ollama or llama.cpp');
  if(!native)say('2  Docker runs Ollama with Qwen3 4B · roughly 6 GB to download the first time');
  say('3  Forget the saved server key');
  while(true){
    const choice=initial||await input('URL or option [1] · 0 to go back');
    initial='';
    if(choice==='0')return false;
    if(choice==='2'&&native){say('For bundled Ollama run bash milo.sh docker.');continue;}
    if(choice==='2'){await quit(43);return false;}
    if(choice==='3'){
      forgetKey();backend?.stop();backend=null;serverKey='';
      say('Saved server key removed.');return false;
    }
    if(choice!==''&&choice!=='1'&&!pastedURL(choice)){
      say('Paste a URL beginning with http:// or https:// or select 1, 2, 3 or 0.');
      continue;
    }
    if(await direct(false,false,pastedURL(choice)?choice:''))return true;
    say('No new server saved. Check that the model is running and the port matches. Paste a corrected URL below or enter 0.');
  }
}
async function ensureServer(){
  if(backend)return true;
  if(cfg.endpoint&&await direct(true))return true;
  return localMenu();
}
async function configureServer(url=''){
  if(await localMenu(url)&&!cfg.contacts.length){
    say('Server ready. Next, add your first private chat.');
    await setup();
  }
}
async function cloudMenu(){
  say('Cloud is optional. Only your own DM commands like @'+cfg.name+' /cloud question use it.');
  say('OpenAI receives the question and any quoted text. No stored notes or chat memory. Use shared content only with permission.');
  say('1 Sign in with ChatGPT · eligible plans use allowance or credits');
  say('2 OpenAI API key · billed separately\n3 Disconnect   4 Forget sign-in registration locally   Enter Back');
  const choice=await input('Choose');
  if(!['1','2','3','4'].includes(choice))return;
  if(cloud){await cloud.close();cloud=null;}
  if(choice==='4'){
    delete cfg.reg;persist();say('Local registration forgotten. Review connected apps in ChatGPT settings.');return;
  }
  if(choice==='3')return;
  if(await input('Type CLOUD to enable for this run only')!=='CLOUD')return;
  try{
    if(choice==='1'){
      cfg.reg??={};
      cloud=await planAccess(cfg.reg,persist,say,input);
      say('Using ChatGPT plan. Manage usage at https://chatgpt.com/settings/usage');
    }else{
      const model=(await input('OpenAI Responses model [gpt-5-mini]'))||'gpt-5-mini';
      if(!process.stdin.isTTY)throw Error('Terminal required');
      const result=spawnSync('bash',['-c','IFS= read -rs -p "API key (hidden, this run only)  " secret && printf "%s" "$secret"'],{stdio:['inherit','pipe','inherit']});
      say('');
      try{if(result.status!==0)throw Error('Cancelled');cloud=apiAccess(result.stdout.toString().trim(),model);}
      finally{result.stdout?.fill(0);}
    }
    say('Enabled '+cloud.label+' · only via /cloud in your own DM prompts.');
  }catch{say('Cloud stayed off. Check access, browser sign-in or model settings. No local request was sent.');}
}
// Only this process can arm a saved configuration. A WhatsApp message cannot.
async function enableBackground(){
  const enabled=cfg.contacts.filter(c=>c.enabled);
  if(!enabled.length||!cfg.endpoint||!backend||!transport?.ok())return;
  if(serverKey && keyFor(cfg.endpoint.url)!==serverKey){
    say('Background operation needs your server key after restarts.');
    say('SAVE keeps the key in an unencrypted owner-only file in the Docker volume.');
    if(await input('Type SAVE to agree or Enter to cancel')!=='SAVE'){say('Cancelled. Use HERE for a temporary session.');return;}
    saveKey(cfg.endpoint.url,serverKey);
  }
  if(!transport.ok())throw Error('Account disconnected');
  arm(cfg);
  await quit(42);
}
function listen(sock,live){
  bot?.close();
  bot=engine({sock,disk:live?disk:null,status:(stage,id)=>console.log('Request '+id+' · '+stage),config:cfg,local:backend.ask,cloud,live,report:say,active:()=>!exiting&&transport.ok()});
  const instance=bot;
  let intake=Promise.resolve();
  const handle=event=>{
    if(!['notify','append'].includes(event.type))return;
    for(const msg of event.messages){
      intake=intake.then(async()=>{
        const resolved=tg()?msg:await resolveChat(sock,msg);
        instance.receive(resolved).then(code=>{
        if(code==='sent')say('Sent one reply.');
        if(code==='cloud-off')say('Cloud is off.');
        if(code==='busy')say('Rate limit reached. Try later.');
      }).catch(e=>{
        if(worker)console.error(e instanceof EndpointError?e.message:'Reply failed. Check the model and chat connections.');
        else say(e instanceof EndpointError?e.message:'Reply unconfirmed. No automatic resend.');
      });
      }).catch(()=>console.error('Message processing failed.'));
    }
  };
  sock.ev.on('messages.upsert',handle);
  const halt=transport.poll?.();
  return ()=>{halt?.();sock.ev.off('messages.upsert',handle);instance.close();bot=null;};
}
async function run(preview){
  const enabled=cfg.contacts.filter(c=>c.enabled);
  if(!enabled.length){
    if(!cfg.contacts.length){
      say('No DMs yet. Let’s finish setup. You can preview replies before going live.');
      return setup();
    }
    say('All DMs are paused. Pick a contact and choose 3 to resume it, or A to add a chat.');
    await people();
    if(!cfg.contacts.some(c=>c.enabled))return;
    return run(true);
  }
  if(!await ensureServer())return;
  const sock=await whatsapp();
  say('Using '+cfg.endpoint.url+' · '+cfg.endpoint.model);
  say('PRIVATE DMs ONLY · '+enabled.length+' enabled · Groups blocked · '+tag());
  enabled.forEach(c=>say('  '+title(c)));
  let stop;
  if(preview){
    say('PREVIEW · your question is visible in your chat. Only this terminal shows the answer.');
    say('Send '+(tg()?tag():'@'+cfg.name)+' split ₹750 between three people in an enabled chat.');
    stop=listen(sock,false);
  }
  try{
    say('LIVE replies only to new tags in the private DMs above. No groups.');
    if(!native)say('The background bot only uses your selected AI server. HERE keeps this terminal connected.');
    let answer;do{answer=(await input(native?'ADD more DMs · LIVE in this terminal · Enter for menu':'ADD more DMs · LIVE for background · HERE for foreground · Enter for menu')).toUpperCase();}while(!['ADD','LIVE','HERE',''].includes(answer));
    stop?.();stop=null;
    if(answer==='ADD'){await add();return run(true);}
    if(native&&answer==='LIVE')answer='HERE';
    if(answer==='LIVE')await enableBackground();
    if(answer==='HERE'){
      say('LIVE in this terminal · '+(cloud?'owner DM /cloud is enabled':'cloud off'));
      stop=listen(sock,true);
      await input('Press Enter to pause and return to the menu');
    }
  }finally{stop?.();}
}
async function serve(){
  fs.rmSync(ready,{force:true});
  if(!approved(cfg)){
    console.error('Background replies are off. Run bash bot.sh and confirm LIVE.');
    return quit(1);
  }
  if(!await direct(true))return quit(1);
  const sock=await whatsapp();
  if(exiting||!transport.ok())return;
  listen(sock,true);
  const beat=()=>{if(!exiting&&transport.ok())fs.writeFileSync(ready,'ready\n',{mode:0o600});};
  beat();heartbeat=setInterval(beat,10000);
  console.log('Milo connected. Listening for new tags in approved chats.');
}
async function uninstall(){
  say('Revoke any Telegram bot token separately in BotFather.');
  if(native)say('Remove native logins, chats, preferences and the custom character. Keep source code and Docker data.');
  else say('This requests WhatsApp logout and deletes BOTH Milo Docker volumes.');
  if(!native)say('It erases the Docker login, settings, any saved AI key and bundled models. External model files are untouched.');
  if(await input('Type REMOVE to proceed')!=='REMOVE')return;
  if(tg()){await transport?.close();transport=undefined;}
  if(transport?.ok()||fs.existsSync(link)){
    let confirmed=false;
    try{
      const t=transport?.ok()?transport:await connect(input,say,()=>{},false);
      if(t)confirmed=await t.close(true);
    }catch{}
    transport=undefined;
    say(confirmed?'Logout requested. Check WhatsApp → Linked devices.':'Verify logout manually in WhatsApp → Linked devices.');
  }
  if(cfg.reg)say('Check connected apps in ChatGPT settings.');
  await quit(44);
}
async function setup(){
  const fresh=!cfg.contacts.length;
  if(!await ensureServer())return;
  if(fresh)await personality(true);
  await add();
  if(cfg.contacts.some(c=>c.enabled))await run(true);
}
async function openApp(){
  await dashboard(cfg,disk,persist,whatsapp,input,async()=>{
    if(!backend&&!await direct(true))throw Error('Connect a model in setup.');
    return listen(await whatsapp(),true);
  });
  process.env.BOT_TIMEOUT_MS=String(1000*(cfg.timeout||240));
}
async function main(){
  if(mode.startsWith("reset-")){
    try{const {reset}=await import("./reset.mjs");reset(home,mode.slice(6));}
    catch{console.error("Reset incomplete. Use the Fresh start option if settings are damaged.");return quit(1);}
    return quit();
  }
  if(!worker&&!process.stdin.isTTY)throw Error('TTY required');
  if(!worker)disarm();
  if(mode==='remove'){try{cfg=load(settings);}catch{cfg={};}return uninstall();}
  cfg=fs.existsSync(settings)?load(settings):defaults();
  cfg.contacts=cfg.contacts.filter(c=>c.mode==='dm');
  process.env.BOT_TIMEOUT_MS=String(1000*Math.max(30,Math.min(900,Number(cfg.timeout)||240)));
  chooseDisk();
  if(!cfg.contacts.every(c=>(tg()?Number.isSafeInteger(c.tg)&&['shared','direct'].includes(c.scope):valid(c))&&typeof c.key==='string'&&c.key.length>0)||new Set(cfg.contacts.map(c=>c.key)).size!==cfg.contacts.length||!validName(cfg.name))throw Error('Invalid profile file');
  if(worker)return serve();
  say('MILO 4.0 · Private DMs only · Groups blocked');
  say(native?'For optional web search use bash milo.sh docker search-on and launch the Docker edition.':webEnabled()?'Web search enabled · @'+cfg.name+' search keywords':'Web search off · enable with bash bot.sh search-on');
  say(native?'Native data · '+home+' · bash milo.sh reset': 'Saved data · Docker volume botphone_state · R resets logins or AI · bash bot.sh reset works before setup.');
  say('WhatsApp linking is unofficial and could lead to account restrictions.');
  if(['app','menu'].includes(mode)&&!cfg.platform)await selectPlatform();
  if(tg()&&cfg.telegram)say('Shared DMs · use @'+cfg.telegram.username+' · direct bot chats also accept @'+cfg.name);
  if(!fs.existsSync(settings))persist();
  const mail=mailbox();
  say('Inbox · '+mail.list().length+' saved · '+(mail.until()>Date.now()?'away':'available')+(native?' · bash milo.sh inbox':' · bash milo.sh docker inbox'));
  if(mode==='app'){
    if(!cfg.contacts.length||!cfg.endpoint){
      say('First launch · finish pairing here. Press Enter after preview to open the local app.');
      await setup();
    }
    if(cfg.contacts.length&&cfg.endpoint)return openApp();
  }
  if(mode==='start')return run(false);
  if(mode==='bundled'){
    if(await direct(false,true)&&!cfg.contacts.length)await setup();
  }else if(!cfg.contacts.length&&mode==='menu'){
    try{await setup();}catch{say('Setup interrupted. Choose 1 to continue.');}
  }
  while(!exiting){
    say('\n@'+cfg.name+' · '+tones[cfg.tone]+' · '+(cfg.endpoint?.model||'no AI server')+' · '+(cloud?cloud.label+' in foreground':'cloud off'));
    say((cfg.platform||'whatsapp')+' · '+cfg.contacts.filter(c=>c.enabled).length+' private DMs · groups blocked');
    if(!cfg.contacts.length)say(cfg.endpoint?'Next · 1 to add your first DM':'Next · paste your AI server URL here or choose 1 for setup');
    say('1  '+(cfg.contacts.length?'Add DMs':'Quick setup')+'      2  Preview → Live\n3  Go live         4  People & context\n5  Name & style    6  AI server / API URL\n7  Optional cloud  8  Sample replies\nR  Reset saved data\nP  Switch platform · WhatsApp / Telegram\nD  Dashboard       9  Uninstall     0  Quit');
    const choice=await input('Choose');
    try{
      if(choice.toLowerCase()==='r')return quit(45);
      else if(choice.toLowerCase()==='p'){await selectPlatform();if(!cfg.contacts.length)await setup();}
      else if(choice==='1')await setup();
      else if(choice==='2'||choice==='3')await run(choice==='2');
      else if(choice==='4')await people();
      else if(choice==='5')await personality();
      else if(choice==='6'||pastedURL(choice))await configureServer(choice==='6'?'':choice);
      else if(choice==='7')await cloudMenu();
      else if(choice==='8'){
        if(!backend&&(!cfg.endpoint||!await direct(true))){say('Choose 6 to set up the AI server first.');continue;}
        const {prompt,tidy}=await import('./chat.mjs');
        const req={question:'I opened the fridge three times hoping new food would appear',caller:'owner',c:{mode:'dm'}};
        say('Sample only · '+req.question);
        say(render(cfg,req.c,'owner',tidy(await backend.ask(prompt(req,cfg,[])),req),'server AI'));
      }else if(choice.toLowerCase()==='d'){await openApp();}
      else if(/^\+?\d[\d ()-]{6,}/.test(choice))await add(choice);
      else if(choice==='9')await uninstall();
      else if(choice==='0')await quit();else if(choice)say('Choose a menu number or paste your AI server URL.');
    }catch{say(tg()?'Check BotFather token, any webhook, network and pairing. Choose 1 to retry.':'Could not finish. Check the selected number, linked account and connection.');}
  }
}
main().then(()=>{if(!worker&&!exiting)void quit();}).catch(()=>{
  console.error(worker?'Unable to start. Check the saved setup, link and network with bash bot.sh.':'Unable to continue. Check the terminal, link and settings.');
  void quit(1);
});
