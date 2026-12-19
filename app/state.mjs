import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline/promises';
import {randomUUID,createHash} from 'node:crypto';

export const home=path.join(os.homedir(),'.local','share',process.env.MILO_NATIVE==='1'?'milo':'botphone');
export const link=path.join(home,'link');
export const settings=path.join(home,'settings.json');
const grant=path.join(home,'background.json');
const keyFile=path.join(home,'server-key.json');

export async function input(label){
  const rl=createInterface({input:process.stdin,output:process.stdout,historySize:0});
  rl.once('SIGINT',()=>process.emit('SIGINT'));
  try{return (await rl.question(label+'  ')).trim();}finally{rl.close();}
}
export function write(file,object){
  const tmp=file+'.'+randomUUID();
  try{
    fs.writeFileSync(tmp,JSON.stringify(object,null,2),{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
  }finally{fs.rmSync(tmp,{force:true});}
}
function read(file){return JSON.parse(fs.readFileSync(file,'utf8'));}
export function disarm(){fs.rmSync(grant,{force:true});}
export function save(config){disarm();write(settings,config);}
export function forgetKey(){fs.rmSync(keyFile,{force:true});}
export function saveKey(url,key){if(key)write(keyFile,{url,key});else forgetKey();}
export function keyFor(url){
  if(!fs.existsSync(keyFile))return '';
  const record=read(keyFile);
  return record.url===url?record.key:'';
}
const digest=c=>createHash('sha256').update(JSON.stringify(c)).digest('hex');
export function approved(c){
  return Boolean(c.endpoint && c.contacts.some(v=>v.enabled) && fs.existsSync(grant) &&
    read(grant).digest===digest(c) && fs.existsSync(settings) && digest(read(settings))===digest(c));
}
export function arm(c){
  if(!c.endpoint || !c.contacts.some(v=>v.enabled) || digest(read(settings))!==digest(c))
    throw Error('No saved setup');
  write(grant,{digest:digest(c)});
}
