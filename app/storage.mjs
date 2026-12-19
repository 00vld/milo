import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {home,write} from './state.mjs';
export const hash=x=>createHash('sha256').update(x).digest('hex');
export function store(root=home){
  const path=id=>root+'/contacts/'+hash(id)+'/memory.json';
  const read=(p,d)=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):d;
  const queue=root+'/requests.json';
  return {
    load:()=>read(queue,{waiting:[],done:[]}),
    flush:q=>write(queue,q),
    get:id=>read(path(id),{turns:[],recent:[],topics:[]}),
    put(id,m){
      fs.mkdirSync(root+'/contacts/'+hash(id),{recursive:true,mode:0o700});
      write(path(id),m);
    },
    clearRecent(id){
      const m=this.get(id);m.recent=[];this.put(id,m);
      const q=this.load();for(const x of q.waiting)if(x.id===id)x.recent=[];this.flush(q);
    },
    clear(id){
      fs.rmSync(path(id),{force:true});
      const q=this.load();q.waiting=q.waiting.filter(x=>x.id!==id);this.flush(q);
    }
  };
}
