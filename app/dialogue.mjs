import {address as preferred} from './appearance.mjs';
// The bot is a third voice. Its own name is never the other person in a DM.
const other=who=>who==='owner'?'guest':'owner';
const recall=/\b(?:what(?:'s| is| do| can| else| all)?(?: you)? (?:know|remember|recall)|what (?:did|have) (?:he|she|they|i|you) (?:say|tell|said|told)|tell me (?:more |everything )?about|describe (?:her|him|me|them)|who (?:is|am) (?:she|he|i))\b/i;
const address=/\b(?:say .*?\bto|talk to|reply to|respond to|be (?:mad|angry|annoyed) (?:at|with)|get mad at|tell|scold|tease|roast|ask|defend|support|warn|call out|yell at|shout at|apologi[sz]e to|explain .*?to)\s+(?:her|him|them|the other person)\b/i;
const follow=/^(?:no[,.! ]+)?(?:actually |just )?(?:do it|go on|say it|type it(?: out)?|try again|again|do better|make it .+|write it(?: out)?|be (?:angrier|meaner|nicer|funnier)|you (?:have|need) to (?:type|write|say) it.*)[!.? ]*$/i;
const selfStart=(text,name)=>new RegExp('^\\s*[“"*_\\s]*@?'+name+'(?:\\s*[.,!:—]|\\s+(?:you|do you|why|please)\\b)','iu').test(text);
const empty=/^(?:(?:right|noted|fair enough|ok(?:ay)?|got it|understood|i see|duly noted)[\s.!,:]*)+$/i;
export const weak=(text,name)=>selfStart(text,name)||empty.test(text)||/\b(?:make you pay|you(?:'ll| will) pay for (?:this|that)|you(?:'ll| will) regret (?:this|that))\b/i.test(text);

export function plan(req,config,history){
  const {caller,question,c}=req;
  const peer=other(caller);
  const known=recall.test(question)&&/\b(her|him|them|me|i|she|he|they|us|we)\b/i.test(question);
  const prev=history.at(-1);
  const directed=c.scope!=='direct'&&!known&&(address.test(question)||
    (follow.test(question)&&prev?.caller===caller&&(prev.to===peer||address.test(prev.question||''))));
  const target=directed?peer:caller;
  const guestName=c.nick?.toLowerCase()===config.name.toLowerCase()?'':c.nick;
  return {
    bot:config.name,from:caller,to:target,
    subject:known?(/\b(?:about me|am i|did i|have i)\b/i.test(question)?caller:peer):undefined,
    targetName:preferred(config,c,target)||undefined,
    ownerName:preferred(config,c,'owner')||undefined,friendName:guestName||undefined,
    privateBotChat:c.scope==='direct'||undefined,
    intent:known?'recall':directed?'address-other':'chat'
  };
}
export function direction(p){
  const identity=p.privateBotChat?'You are '+p.bot+', an AI in a private one-on-one chat with the '+p.from+'. Only this person sees your reply. Do not claim anyone else is here.':'You are '+p.bot+', the AI. '+p.bot+' is YOUR name. There are exactly two humans in this DM. The latest sender is '+p.from+'. Write only your own next message to '+p.to+'. Never call a human '+p.bot+' or label people owner or guest.';
  if(p.intent==='recall')return identity+' Answer the factual memory question about the '+p.subject+' first. Use only supplied details. Distinguish what they said from what someone else reported. A joke is not a personality trait. If you know little, say exactly that. No callbacks, teasing, speculation or invented facts. Do not quote private notes verbatim.';
  if(p.intent==='address-other')return identity+' Address the OTHER person directly as “you”. Both people can see this. Give the actual line, without narration, quotation marks, role labels or an explanation. For mock anger use one dry, playful line about the specific behavior. No threats or dramatic escalation.';
  return identity+' React to the latest message, even when it is just “no”. Use the preceding exchange to understand it. Change tack when corrected. Avoid stock acknowledgments like “Noted”, repeating a punchline, or forcing a question.';
}
export function revise(text,p,history){
  if(weak(text,p.bot))return true;
  if(p.intent==='recall'||text.trim().length<18)return false;
  const norm=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  return history.some(t=>norm(t.answer)===norm(text));
}

// Convert stored JSON to alternating Qwen chat turns. Retain the latest request last.
export function dialogue(input){
  const data=JSON.parse(input);
  const {recent_tagged_turns:turns=[],question,reply_plan:plan,...context}=data;
  const prior=[];
  if(plan.intent!=='recall')for(const t of turns){
    if(!t.answer||weak(t.answer,plan.bot))continue;
    prior.push({role:'user',content:JSON.stringify({from:t.caller,quote:t.quote||undefined,message:t.question})},
               {role:'assistant',content:t.answer});
  }
  if(plan.intent==='recall'){
    const evidence=[...(context.related_older_exchanges||[]),...turns];
    context.human_messages=evidence.map(t=>({from:t.caller,message:t.question,quote:t.quote||undefined}));
    delete context.related_older_exchanges;
    delete context.previous_topics;
  }
  return [...prior,{role:'user',content:JSON.stringify({...context,reply_plan:plan,latest_message:question})}];
}
