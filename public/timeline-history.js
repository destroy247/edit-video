// A snapshot owns editable properties. Files stay shared, and DOM players never enter history.
export function copyClip({runtime,file,...fields}){
  const clip=structuredClone(fields);
  if(file)clip.file=file;
  return clip;
}

export class TimelineHistory {
  constructor(limit=60){
    this.limit=limit;
    this.files=new WeakMap();
    this.serial=0;
    this.reset();
  }
  reset(){
    this.entries=[];
    this.index=-1;
    this.group=null;
  }
  get current(){return this.entries[this.index]}
  canMove(delta){return !!this.entries[this.index+delta]}
  record(clips,settings,selected,time,group=null){
    const data=clips.map(copyClip);
    const signature=JSON.stringify([settings,data.map(({file,...fields})=>{
      if(file&&!this.files.has(file))this.files.set(file,++this.serial);
      return [this.files.get(file),fields];
    })]);
    const position={selection:clips.indexOf(selected),time};
    if(this.current?.signature===signature){
      Object.assign(this.current,position);
      if(!group)this.group=null;
      return;
    }
    const entry={data,settings,signature,...position};
    if(group&&group===this.group)this.entries[this.index]=entry;
    else{
      this.entries.splice(this.index+1,Infinity,entry);
      if(this.entries.length>this.limit+1)this.entries.shift();
      this.index=this.entries.length-1;
    }
    this.group=group;
  }
  async move(delta,live,prepare,release){
    if(!this.canMove(delta))return;
    const next=this.entries[this.index+delta];
    const pool=live.slice(),created=[],restored=[];
    try{
      for(const saved of next.data){
        const clip=copyClip(saved);
        if(clip.file){
          const i=pool.findIndex(c=>c.file===clip.file && c.kind===clip.kind);
          if(i>=0)clip.runtime=pool.splice(i,1)[0].runtime;
          else {await prepare(clip);created.push(clip)}
        }
        restored.push(clip);
      }
    }catch(error){
      created.forEach(release);
      throw error;
    }
    pool.forEach(release);
    this.index+=delta;
    this.group=null;
    return {clips:restored,selected:restored[next.selection],time:next.time,settings:next.settings};
  }
}
