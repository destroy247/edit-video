export function wrapCaption(text,limit=33){
  const lines=[];
  for(const word of text.trim().split(/\s+/)){
    if(!lines.length||lines.at(-1).length+word.length+1>limit)lines.push(word);
    else lines[lines.length-1]+=' '+word;
  }
  return lines.join('\n');
}
export function cueClips(cues,anchor,duration,wide){
  const result=[];
  for(const cue of cues){
    const start=Math.max(0,cue.start),end=Math.min(duration,cue.end);
    if(!cue.text.trim()||!(end>start))continue;
    const text=wrapCaption(cue.text,wide?48:30);
    result.push({text,start:anchor+start,length:end-start,size:wide?3.5:5.3,y:wide?82:83,subtitle:true});
  }
  return result;
}
export function toSrt(clips){
  const stamp=t=>{
    const ms=Math.round(t*1000);
    const two=n=>String(n).padStart(2,'0');
    return two(Math.floor(ms/3600000))+':'+two(Math.floor(ms/60000)%60)+':'+two(Math.floor(ms/1000)%60)+','+String(ms%1000).padStart(3,'0');
  };
  return clips.filter(c=>c.subtitle&&c.text.trim()).sort((a,b)=>a.start-b.start)
    .map((c,i)=>(i+1)+'\r\n'+stamp(c.start)+' --> '+stamp(c.start+c.length)+'\r\n'+c.text.trim().replace(/\r?\n/g,'\r\n')+'\r\n').join('\r\n');
}
