// This module is used only after explicit opt-in on this device.
// Official endpoints only. No browser session imports. No tokens stored on disk.
import http from 'node:http';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';

import {setTimeout as sleep} from 'node:timers/promises';
import {createLocalJWKSet,jwtVerify} from 'jose';

const issuer='https://auth.openai.com',auth=issuer+'/api/accounts/',api='https://api.openai.com/v1';
const first='dynamic_agent_client',grant='chatgpt.tokens.use.direct';
const nonce=()=>randomBytes(36).toString('base64url');
const sha=x=>createHash('sha256').update(x).digest('base64url');
const form=x=>({method:'POST',body:new URLSearchParams(x)});
const bearer=token=>({Authorization:'Bearer '+token});
const allowed=s=>typeof s==='string'&&s.split(/\s+/).includes(grant);
const check=ok=>{if(!ok)throw Error('Cloud request not authorized or not completed');};
async function net(url,options={}){
  check([issuer,'https://api.openai.com'].includes(new URL(url).origin));
  check(process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0');
  const res=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(70000)});
  check(res.ok);return res;
}
export function readCallback(params,state,selected){
  check(params.get('state')===state&&!params.has('error')&&params.get('code'));
  check(!params.has('iss')||params.get('iss')===issuer);
  const client_id=params.get('client_id')||selected;
  check(client_id&&client_id!==first&&/^[A-Za-z0-9._-]{3,200}$/.test(client_id)&&(!selected||selected===client_id));
  return {client_id,code:params.get('code')};
}
async function browser(config,persist,say){
  if(!config.host){config.host='urn:uuid:'+randomUUID();persist();}
  const state=nonce(),challenge=nonce(),verifier=nonce();
  const srv=http.createServer();
  srv.listen(0,'127.0.0.1');
  await once(srv,'listening');
  const base='http://127.0.0.1:'+srv.address().port, redirect_uri=base+'/auth/callback';
  const params=new URLSearchParams({
    response_type:'code',client_id:config.client||first,ext_agent_host_id:config.host,
    ...(!config.client?{agent_name_hint:'Milo'}:{}),
    redirect_uri,scope:'openid profile email offline_access resource.invoke '+grant,
    resource:api,state,nonce:challenge,code_challenge_method:'S256',code_challenge:sha(verifier)
  });
  let timer;
  try{
    const msg=await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error('Sign-in expired')),180000);
      srv.on('request',(req,res)=>{
        res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
        res.setHeader('Content-Type','text/plain');res.setHeader('Content-Security-Policy',"default-src 'none'");
        if(req.method!=='GET'||req.headers.host!==new URL(base).host||!req.url.startsWith('/auth/callback?')){
          res.writeHead(404).end();return;
        }
        const p=new URL(req.url,base).searchParams;
        if(p.get('state')!==state){res.writeHead(400).end();return;}
        try{const v=readCallback(p,state,config.client);
          res.end('Return to the Milo terminal to finish connecting.');resolve(v);
        }catch(e){res.end('Sign-in cancelled. Return to the Milo terminal.');reject(e);}
      });
      say('Open this private sign-in link in a browser on the SAME PC. Do not share it.');
      say(auth+'authorize?'+params.toString());
    });
    config.client=msg.client_id;persist();
    const data=await (await net(auth+'oauth/token',form({...msg,grant_type:'authorization_code',code_verifier:verifier,redirect_uri,resource:api}))).json();
    try{
      const keys=createLocalJWKSet(await (await net(issuer+'/.well-known/jwks.json')).json());
      const {payload}=await jwtVerify(data.id_token,keys,{issuer,audience:msg.client_id,algorithms:['RS256'],requiredClaims:['exp','sub','nonce','iat']});
      check(payload.nonce===challenge&&payload.sub&&(!payload.azp||payload.azp===msg.client_id));
      const id=sha(payload.sub);
      check(!config.subject||id===config.subject);
      check(allowed(data.scope)&&data.access_token&&Number(data.expires_in)>0);
      config.subject=id;persist();
      return data;
    }catch(e){await revoke(data.refresh_token,msg.client_id,say);throw e;}
  } finally {clearTimeout(timer);srv.close();srv.closeAllConnections();}
}
async function revoke(refresh,client_id,say){
  if(!refresh)return;
  for(let i=0;i<2;i++){
    try{
      await net(auth+'oauth/revoke',{...form({client_id,token:refresh,token_type_hint:'refresh_token'}),signal:AbortSignal.timeout(3600)});
      return;
    }catch{if(!i)await sleep(350);}
  }
  say('Could not verify remote sign-out. Disconnect Milo in ChatGPT Settings.');
}

export function payload(model,{instructions,input},plan){
  const req={model,store:false,stream:plan,instructions,input:[{role:'user',content:input}]};
  if(!plan)req.max_output_tokens=800;
  return req;
}
export function parseResult(stream){
  let result,delta='',complete=false;
  for(const block of stream.split(/\r?\n\r?\n/)){
    const data=block.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart()).join('\n');
    if(!data||data==='[DONE]')continue;
    const evt=JSON.parse(data);
    check(!['error','response.failed','response.incomplete'].includes(evt.type));
    if(evt.type==='response.output_text.delta')delta+=evt.delta;
    if(evt.type==='response.completed'){complete=true;result=evt.response;}
  }
  check(complete);return output(result)||delta;
}
function output(r){
  return r?.output?.flatMap(item=>item.content||[]).filter(x=>x.type==='output_text'||x.type==='refusal').map(x=>x.text||x.refusal).join('')||'';
}
async function generate(model,p,key,plan){
  const res=await net(api+'/responses',{method:'POST',headers:{...bearer(key),'Content-Type':'application/json'},
    body:JSON.stringify(payload(model,p,plan))});
  if(!plan){const data=await res.json();check(data.status==='completed');return output(data);}
  let bytes=0,buf='';const dec=new TextDecoder();
  for await(const chunk of res.body){bytes+=chunk.length;check(bytes<3000000);buf+=dec.decode(chunk,{stream:true});}
  return parseResult(buf+dec.decode());
}

export async function planAccess(reg,persist,say,ask){
  let credentials=await browser(reg,persist,say);
  const client=reg.client;
  let expiry=Date.now()+credentials.expires_in*1000;
  const close=async()=>{const record=credentials;credentials=null;await revoke(record?.refresh_token,client,say);};
  try{
    const catalog=await (await net(api+'/models',{headers:bearer(credentials.access_token)})).json();
    const models=catalog.models?.filter(m=>m.visibility==='list'&&m.slug);
    check(models?.length);
    say('Using ChatGPT plan · registration …'+client.slice(-6)+' · manage usage in ChatGPT Settings → Usage.');
    models.forEach((m,i)=>say((i+1)+'  '+String(m.display_name||m.slug).replace(/[\p{Cc}\p{Cf}]/gu,'')));
    const model=models[Number((await ask('Model number [1]'))||1)-1]?.slug;check(model);
    return {label:'ChatGPT plan',close,ask:async p=>{
      check(credentials);
      if(Date.now()+90000>expiry){
        check(credentials.refresh_token);
        const data=await (await net(auth+'oauth/token',form({grant_type:'refresh_token',refresh_token:credentials.refresh_token,client_id:client,resource:api}))).json();
        check(credentials&&data.access_token&&Number(data.expires_in)>0&&(!data.scope||allowed(data.scope)));
        credentials={...credentials,...data};expiry=Date.now()+data.expires_in*1000;
      }
      return generate(model,p,credentials.access_token,true);
    }};
  }catch(e){await close();throw e;}
}
export function apiAccess(key,model){
  check(/^sk-[A-Za-z0-9_.-]{16,}$/.test(key)&&/^[A-Za-z0-9_.-]{2,90}$/.test(model));
  return {label:'OpenAI API',ask:p=>{check(key);return generate(model,p,key,false);},close:async()=>{key=null;}};
}
