import test from 'node:test';
import assert from 'node:assert/strict';
import {apiAccess,payload,parseResult,readCallback} from '../cloud.mjs';

test('Personal plan requests are streamed, stateless and omit unsupported fields',()=>{
 const r=payload('model',{instructions:'a',input:'b'},true);
 assert.deepEqual(r,{model:'model',store:false,stream:true,instructions:'a',input:[{role:'user',content:'b'}]});
 assert.equal(payload('m',{},false).store,false);assert.throws(()=>apiAccess('invalid','test'));
});
test('Sign-in checks state, issued ID, issuer and consent',()=>{
 const good={state:'x',code:'demo',client_id:'demo_client'};
 assert.equal(readCallback(new URLSearchParams(good),'x').client_id,'demo_client');
 for(const diff of [{error:'access_denied'},{code:''},{client_id:'dynamic_agent_client'},{state:'wrong'},{iss:'wrong'}])
   assert.throws(()=>readCallback(new URLSearchParams({...good,...diff}),'x'));
 assert.throws(()=>readCallback(new URLSearchParams(good),'x','other_client'));
});
test('Incomplete streamed answers never get posted',()=>{
 const part='data: {"type":"response.output_text.delta","delta":"hey"}\n\n';
 assert.throws(()=>parseResult(part));assert.throws(()=>parseResult(part+'data: {"type":"response.failed"}\n\n'));
 assert.equal(parseResult(part+'data: {"type":"response.completed","response":{}}\n\n'),'hey');
});
test('API key stays out of prompts, redirects disabled, disconnect disables later calls',async()=>{
 const original=globalThis.fetch;
 const example='sk-'+ 'demo'.repeat(8);
 let count=0;
 try{
   globalThis.fetch=async (url,opts)=>{
     count++;assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(opts.redirect,'error');
     assert.equal(opts.headers.Authorization,'Bearer '+example);
     assert.equal(opts.body.includes(example),false);
     assert.equal(JSON.parse(opts.body).store,false);
     return Response.json({status:'completed',output:[{content:[{type:'output_text',text:'done'}]}]});
   };
   const session=apiAccess(example,'model');
   assert.equal(await session.ask({input:'hello',instructions:'brief'}),'done');
   await session.close();assert.throws(()=>session.ask({input:'hi'}));assert.equal(count,1);
 }finally{globalThis.fetch=original;}
});
