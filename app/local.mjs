import {dialogue} from './dialogue.mjs';
export function ollama(model,{instructions,input,dialogue:chat}){
  return {model,stream:false,...(/^qwen3/i.test(model)?{think:false}:{}),keep_alive:'1m',
    options:{num_ctx:4096,num_predict:190,temperature:0.72,repeat_penalty:1.1},
    messages:[{role:'system',content:instructions},...(chat?dialogue(input):[{role:'user',content:input}])]};
}
