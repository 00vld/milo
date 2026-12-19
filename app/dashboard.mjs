import {readFileSync} from 'node:fs';
import {duration} from './inbox.mjs';
import {webEnabled} from './web.mjs';
import {mailbox} from './inbox.mjs';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {clean,phone,validName,contact,unique} from './chat.mjs';

export async function dashboard(cfg,disk,persist,whatsapp,input,start,box=mailbox()){
  let stop;
  const page=readFileSync(new URL('./dashboard.html',import.meta.url),'utf8');
  const token=randomBytes(32).toString('hex');
  let origin,busy=false;
  const snapshot=()=>({platform:cfg.platform||'whatsapp',live:!!stop,search:webEnabled(),away:box.until(),
    inbox:box.list().reverse(),myName:cfg.myName||'',layout:cfg.layout||'full',template:cfg.template||'',quote:cfg.quote!==false,
    name:cfg.name,timeout:cfg.timeout||240,tone:cfg.tone,style:cfg.style,model:cfg.endpoint?.model,
    people:cfg.contacts.map(c=>({key:c.key,scope:c.scope,nick:c.nick,note:c.note,ownerPin:c.ownerPin,guestPin:c.guestPin,jokePin:c.jokePin,style:c.style,greeting:c.greeting,both:c.both,web:!!c.web,enabled:c.enabled,
      context:!!c.context,last:c.tg?String(c.tg).slice(-4):c.person[0].split('@')[0].slice(-4),memory:disk.get(c.key),
      waiting:disk.load().waiting.filter(j=>j.id===c.key).length}))});
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    if('http://'+req.headers.host!==origin)return res.writeHead(403).end();
    if(req.method==='GET'&&req.url==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page);
    if(req.method!=='POST'||req.url!=='/settings'||req.headers.origin!==origin||req.headers.authorization!==token)return res.writeHead(403).end();
    if(busy)return res.writeHead(409).end('Please wait.');
    busy=true;
    try{
      req.setEncoding('utf8');let raw='';for await(const b of req){raw+=b;if(raw.length>16384)throw Error();}
      const x=JSON.parse(raw),c=cfg.contacts.find(v=>v.key===x.key);
      if(stop&&!['read','pause','away'].includes(x.op))return res.writeHead(409).end('Pause replies before editing.');
      if(x.op==='live'){
        if(!start||!cfg.contacts.some(c=>c.enabled)||!cfg.endpoint)return res.writeHead(400).end('Complete setup and enable at least one DM first.');
        stop=await start();
      }else if(x.op==='pause'){
        stop?.();stop=null;
      }else if(x.op==='away'){
        if(x.span!=='off'&&!duration(x.span))throw Error();
        box.setAway(x.span==='off'?0:duration(x.span));
      }else if(x.op==='save'){
        const name=clean(x.name).replace(/^@/,'');
        if(!validName(name)||!Number.isInteger(x.timeout)||x.timeout<30||x.timeout>900||![0,1,2,3].includes(x.tone))
          return res.writeHead(400).end('Use a one-word name and a timeout of 30–900 seconds.');
        if(['full','compact','custom','plain'].includes(x.layout)){
          Object.assign(cfg,{layout:x.layout,template:clean(x.template).slice(0,90),quote:x.quote!==false,myName:clean(x.myName).slice(0,40)});
        }
        Object.assign(cfg,{name,tone:x.tone,timeout:x.timeout,style:clean(x.style).slice(0,300)});
      }else if(x.op==='add'&&cfg.platform!=='telegram'){
        const numbers=[...new Set(x.numbers.split(/[,;\n]/).filter(n=>n.trim()).map(phone))];
        const list=[],sock=await whatsapp();
        for(const n of numbers){
          const v=await contact(sock,n);
          if(unique([...cfg.contacts,...list],v))list.push(v);
        }
        if(!list.length)return res.writeHead(400).end('No new contacts. Check for duplicates.');
        cfg.contacts.push(...list);
      }else if(c&&x.op==='person'){
        if(c.context&&!x.context){disk.clearRecent(c.key);}
        Object.assign(c,{enabled:!!x.enabled,both:!!x.both,web:!!x.both&&!!x.web,context:!!x.context,nick:clean(x.nick).slice(0,40),
          ownerPin:clean(x.ownerPin).slice(0,240),guestPin:clean(x.guestPin).slice(0,240),jokePin:clean(x.jokePin).slice(0,350),
          note:clean(x.note).slice(0,350),style:clean(x.style).slice(0,200),greeting:clean(x.greeting).slice(0,180)});
      }else if(c&&['reset','remove'].includes(x.op)){
        disk.clear(c.key);
        if(x.op==='remove'){box.clear(c.key);cfg.contacts=cfg.contacts.filter(v=>v!==c);}
      }else if(x.op!=='read')throw Error();
      if(['save','person','reset','remove','add'].includes(x.op))persist();
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(snapshot()));
    }catch{res.writeHead(400).end('Check the entry and your connections in the terminal.');}
    finally{busy=false;}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  console.log('Open this private link on this PC. Keep the link private.\n'+origin+'/#'+token);
  try{await input('Press Enter to close Milo and stop foreground replies.');}
  finally{stop?.();server.close();server.closeAllConnections();}
}
