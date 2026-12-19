export function address(cfg,c,who){
  const name=who==='owner'?c.myName||cfg.myName:c.nick;
  return name&&name.toLowerCase()!==cfg.name.toLowerCase()?name:'';
}
export function render(cfg,c,who,answer,label){
  const tg=cfg.platform==='telegram';
  const style=c.layout||cfg.layout||'full';
  const header='🤖 '+cfg.name+' · '+label;
  if(style==='plain'&&tg)return answer;
  if(style==='compact'||style==='plain')return cfg.name+' · '+answer;
  if(style==='custom'){
    const line=(c.template||cfg.template||'{bot}').replace(/\{(bot|name|source)\}/g,(_,key)=>({bot:cfg.name,name:address(cfg,c,who)||'there',source:label})[key]);
    return (tg||line.includes(cfg.name)?'':cfg.name+' · ')+line+'\n'+answer;
  }
  return (tg?header:'*'+header+'*')+'\n'+answer;
}
export async function appearance(cfg,c,input,say){
  const target=c||cfg,tg=cfg.platform==='telegram';
  say('Reply layout · 1 Detailed   2 Compact   3 Custom header'+(tg?'   4 Text only':'')+(c?'   0 Inherit':''));
  const sample='I’ll give you that one 😄';
  for(const layout of ['full','compact','custom',...(tg?['plain']:[])]){
    say(render(cfg,{...c,layout,nick:c?.nick||'Sam'},'guest',sample,'server AI'));
  }
  const choice=await input('Layout · Enter keeps current');
  if(choice==='0'&&c){delete c.layout;delete c.template;}
  else if((tg?/^[1234]$/:/^[123]$/).test(choice)){
    target.layout=['','full','compact','custom','plain'][+choice];
    if(choice==='3')target.template=(await input('Header · try ✦ {bot} → {name} · optional {source}')).replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,90)||'✦ {bot} → {name}';
  }
  if(!c){
    const quote=await input('Quote the original in replies? y/n · Enter keeps current'+(tg?' · direct bot chats only':''));
    if(/^[yn]$/i.test(quote))cfg.quote=quote.toLowerCase()==='y';
  }
  for(const who of c?['owner','guest']:['owner']){
    say('Preview · '+(address(cfg,c||{},who)||who)+'\n'+render(cfg,c||{},who,sample,'server AI'));
  }
}
