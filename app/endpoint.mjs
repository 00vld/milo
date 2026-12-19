// An owner-selected local HTTP API. A chat message can never choose a
// URL, credential, path, or model. Don't follow redirects or system proxies.
import http from 'node:http';
import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP,BlockList} from 'node:net';
import {ollama} from './local.mjs';

export class EndpointError extends Error {}
function fail(text){throw new EndpointError(text);}
const priv=new BlockList();
for(const [ip,bits] of [['10.0.0.0',8],['172.16.0.0',12],['192.168.0.0',16],['100.64.0.0',10]])
  priv.addSubnet(ip,bits,'ipv4');
priv.addSubnet('fc00::',7,'ipv6');
export function classify(ip){
  const family=isIP(ip);
  if(!family)return 'blocked';
  if(ip==='127.0.0.1'||ip==='::1')return 'loopback';
  return priv.check(ip,family===4?'ipv4':'ipv6')?'private':'blocked';
}
export function parseEndpoint(text){
  const raw=text?.trim();
  if(!raw||raw.length>500||/[\s\\#?@%]/.test(raw)||raw.includes('..'))fail('Paste the URL alone. No passwords, API keys, query strings or fragments.');
  let url;
  try{url=new URL(raw);}catch{fail('Include http:// or https:// and the server port.');}
  if(!/^https?:$/.test(url.protocol)||!url.hostname||url.username||url.password||
     !/^\/[A-Za-z0-9_./~-]*$/.test(url.pathname))fail('Use a plain HTTP or HTTPS server URL.');
  let path=url.pathname.replace(/\/+$/,'');
  let kind;
  const native=path.match(/\/api(?:\/(?:tags|chat|generate))?$/i);
  const compatible=path.match(/\/v1(?:\/(?:models|chat\/completions))?$/i);
  if(native){kind='ollama';path=path.slice(0,native.index)+'/api';}
  else if(compatible){kind='openai';path=path.slice(0,compatible.index)+'/v1';}
  else if(!path){
    kind=url.port==='11434'?'ollama':'openai';
    path=kind==='ollama'?'/api':'/v1';
  }else fail('Use a server root, /api, /api/chat, /v1 or /v1/chat/completions.');
  url.pathname=path;
  return {url,kind};
}
export async function resolveEndpoint(text,resolver=lookup){
  const {url,kind}=parseEndpoint(text);
  const host=url.hostname.replace(/^\[|\]$/g,'');
  let addresses;
  if(host==='localhost')addresses=[{address:'127.0.0.1',family:4}];
  else if(isIP(host))addresses=[{address:host,family:isIP(host)}];
  else {
    try{addresses=await resolver(host,{all:true});}
    catch{fail('Server name did not resolve. Check its address or try a private IP.');}
  }
  if(!addresses.length||addresses.some(a=>classify(a.address)==='blocked'))
    fail('Use your own loopback, private LAN or private VPN address. Public endpoints are disabled here.');
  const pin=addresses.find(a=>a.family===4)||addresses[0];
  const loop=classify(pin.address)==='loopback';
  return {url,kind,host,pin,loop,encrypted:url.protocol==='https:',keyAllowed:url.protocol==='https:'||loop};
}
const modelOk=m=>typeof m==='string'&&m.length>0&&m.length<=250&&!/[\p{Cc}\p{Cf}]/u.test(m)&&!/(?:^|[-_:])cloud(?:$|[-_:])/i.test(m);
export function serverRequest(addr,key,mode,payload,signal){
  if(!['list','chat'].includes(mode))fail('Unknown operation.');
  if(key&&!addr.keyAllowed)fail('Keys require HTTPS or loopback. Use HTTPS or a local SSH forward.');
  if(key&&!/^[!-~]{1,4096}$/.test(key))fail('Use the bare key without spaces.');
  const native=addr.kind==='ollama';
  const suffix=mode==='list'?(native?'/tags':'/models'):(native?'/chat':'/chat/completions');
  const post=mode==='chat';
  return new Promise((resolve,reject)=>{
    const transport=addr.encrypted?https:http;
    const {pin}=addr;
    const req=transport.request({
      hostname:addr.host,port:addr.url.port||undefined,path:addr.url.pathname+suffix,agent:false,
      lookup:(_name,opt,cb)=>opt.all?cb(null,[pin]):cb(null,pin.address,pin.family),
      family:pin.family,autoSelectFamily:false,rejectUnauthorized:true,method:post?'POST':'GET',
      signal:AbortSignal.any([AbortSignal.timeout(post?Number(process.env.BOT_TIMEOUT_MS||240000):9000),...(signal?[signal]:[])]),
      headers:{Accept:'application/json',...(post?{'Content-Type':'application/json'}:{}),
        ...(key?{Authorization:'Bearer '+key}:{})}
    },res=>{
      const status=res.statusCode;
      if(status!==200){
        res.resume();
        const reason=status===401||status===403?'The server rejected the key. Check its API key settings.':
          status>=300&&status<400?'Redirect refused. Enter the final server URL.':
          status===404?'Route missing. Check /api for Ollama or /v1 for llama.cpp.':
          'Server returned HTTP '+status+'. Check the model and server.';
        const err=new EndpointError(reason);err.retryable=[408,429,500,502,503,504].includes(status);err.status=status;reject(err);return;
      }
      let size=0,buf=[];
      res.on('error',()=>reject(new EndpointError('Server connection interrupted.')));
      res.on('data',p=>{size+=p.length;if(size>2000000)res.destroy(Error('Too large'));else buf.push(p);});
      res.on('end',()=>{
        try{resolve(JSON.parse(Buffer.concat(buf).toString()));}
        catch{reject(new EndpointError('Expected JSON. Check the API path.'));}
      });
    });
    req.on('error',err=>reject(Object.assign(new EndpointError(['ENOTFOUND','ECONNREFUSED','EHOSTUNREACH','ETIMEDOUT','ABORT_ERR'].includes(err.code)?
      'Cannot reach server. Check the address, port and network. Check the model service on this PC.':
      'Connection failed. Check networking and, for HTTPS, the trusted certificate.'),{retryable:true})));
    req.end(post?JSON.stringify(payload):undefined);
  });
}
export async function listModels(addr,key){
  let list;
  try{list=await serverRequest(addr,key,'list');}
  catch(e){if(addr.kind==='openai'&&[404,405].includes(e.status))return [];throw e;}
  const ids=addr.kind==='ollama'?
    list.models?.filter(m=>!m.remote_host&&!m.remote_model).map(m=>m.name||m.model):
    list.data?.map(m=>m.id);
  if(!Array.isArray(ids))fail('Model list did not match the API. Verify /api or /v1.');
  const valid=[...new Set(ids.filter(modelOk))].slice(0,150);
  if(addr.kind==='ollama'&&!valid.length)fail('No downloaded Ollama model was found. Install a local model on the server.');
  if(addr.kind==='openai'&&ids.length&&!valid.length)fail('No usable local models advertised.');
  return valid;
}
// Parse final text only. Never use reasoning or tool arguments as the reply.
export function finalText(result,native=false){
  const choice=result?.choices?.[0];
  const msg=native?result?.message:choice?.message;
  const raw=msg?.content;
  let value=Array.isArray(raw)?raw.filter(v=>['text','output_text'].includes(v?.type)&&typeof v.text==='string').map(v=>v.text).join('\n'):raw;
  if(!native&&!value&&typeof choice?.text==='string')value=choice.text;
  if(typeof value!=='string')value='';
  value=value.replace(/<think>[\s\S]*?<\/think>/gi,'').trim();
  const thought=Boolean(msg?.reasoning_content||msg?.reasoning||msg?.thinking||/<\/?think>/i.test(String(raw)));
  if(/<\/?think>/i.test(value))value='';
  if(value)return value;
  if(typeof msg?.refusal==='string'&&msg.refusal.trim())return msg.refusal;
  const reason=native?result?.done_reason:choice?.finish_reason;
  const finish=['stop','length','content_filter','tool_calls','error'].includes(reason)?reason:'unknown';
  const count=native?result?.eval_count:result?.usage?.completion_tokens;
  const kind=msg?.tool_calls?.length?'tool call':thought?'reasoning only':result?.error?'server error':'empty final text';
  const e=new EndpointError('Model returned '+kind+' (finish='+finish+', generated tokens='+(Number.isInteger(count)?count:'unknown')+').');
  e.empty=!msg?.tool_calls?.length&&!['content_filter','tool_calls','error'].includes(finish)&&!result?.error;
  throw e;
}
function smaller(input){
  try{
    const data=JSON.parse(input);
    if(!data||typeof data.question!=='string')return input;
    data.recent_tagged_turns=data.recent_tagged_turns?.slice(-1);
    data.prior_messages=data.prior_messages?.slice(-2);
    delete data.previous_topics;delete data.related_older_exchanges;
    return JSON.stringify(data);
  }catch{return input;}
}
export function serverBackend(addr,model,secret){
  if(!modelOk(model))fail('Invalid model ID.');
  let stopped=false;
  const native=addr.kind==='ollama';
  let template=!native&&/qwen[-_. ]?3/i.test(model);
  return {stop(){secret='';stopped=true;},async ask(p){
    for(let attempt=0;attempt<2;attempt++){
      if(stopped)fail('Disconnected.');
      const spec=ollama(model,attempt?{...p,input:smaller(p.input),instructions:p.instructions+' Give the final reply directly.'}:p);
      const limit=p.summary?320:attempt?1024:512;
      spec.options.num_predict=limit;
      spec.options.temperature=p.summary?0.15:p.focus?.intent==='recall'?0.25:0.8;
      const payload=native?spec:{model,messages:spec.messages,stream:false,temperature:spec.options.temperature,max_tokens:limit,
        ...(template?{chat_template_kwargs:{enable_thinking:false}}:{})};
      try{
        const result=await serverRequest(addr,secret,'chat',payload,p.signal);
        return finalText(result,native);
      }catch(e){
        if(attempt||p.signal?.aborted||stopped)throw e;
        if(template&&[400,422].includes(e.status)){
          template=false;console.warn('Server rejected the request. Retrying without the Qwen template option.');continue;
        }
        if(!e.empty||p.summary)throw e;
        console.warn(e.message+' Retrying once with less history and a larger output budget.');
      }
    }
  }};
}
export async function chooseServer({saved,input,secret,say,reconnect=false,unattended=false}){
  const text=reconnect?saved.url:((await input('API URL'+(saved?' ['+saved.url+']':'')))||saved?.url);
  const addr=await resolveEndpoint(text);
  say((addr.kind==='ollama'?'Ollama':'llama.cpp / OpenAI-compatible')+' · '+addr.url.href+' · '+addr.pin.address);
  say('This server receives tagged prompts, quotes, local notes and short chat memory. Use your own trusted inference server.');
  if(!addr.loop&&!unattended){
    if(!addr.encrypted)say('Plain HTTP is unencrypted. Use only on a trusted private network. For keys use HTTPS or a local tunnel.');
    if((await input('Use this server for this run? [y/N]')).toLowerCase()!=='y')fail('Cancelled.');
  }
  const key=addr.keyAllowed?secret(addr.url.href):'';
  const models=await listModels(addr,key);
  const previous=saved?.url===addr.url.href?saved.model:'';
  let model;
  if(reconnect){
    if(!previous||(models.length&&!models.includes(previous)))fail('Saved model unavailable. Choose a new server or model in menu 6.');
    model=previous;
  }else{
    models.forEach((m,i)=>say((i+1)+'  '+m));
    const def=models.includes(previous)?previous:models[0]||'';
    const str=await input(models.length?'Model number or ID ['+def+']':'Server has no model list. Enter the model ID');
    model=!str?def:(/^\d+$/.test(str)&&models.length?models[Number(str)-1]:str);
    if(models.length&&!models.includes(model))fail('Pick a listed model.');
  }
  const backend=serverBackend(addr,model,key);
  if(!reconnect){
    say('Testing the model with a short sample, without WhatsApp data…');
    const result=await backend.ask({instructions:'Answer in one word.',input:'Reply OK.'});
    if(!result.trim())fail('Model check failed.');
  }
  say('Connected · '+model);
  return {backend,saved:{url:addr.url.href,model}};
}
