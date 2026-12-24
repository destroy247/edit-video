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
    const text=cue.text.split(/\r?\n/).map(line=>wrapCaption(line,wide?48:30)).join('\n');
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

export function decodeSrt(buffer){
  const b=new Uint8Array(buffer);
  const encoding=b[0]===255&&b[1]===254?'utf-16le':b[0]===254&&b[1]===255?'utf-16be':'utf-8';
  try{return new TextDecoder(encoding,{fatal:true}).decode(b)}
  catch{throw Error('Không đọc được tiếng Việt. Hãy lưu SRT dạng UTF-8 hoặc UTF-16 có BOM.')}
}

export function parseSrt(raw){
  const lines=raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n+/);
  function seconds(value){
    const m=/^(\d{1,3}):([0-5]\d):([0-5]\d)[,.](\d{1,3})$/.exec(value);
    return m?Number(m[1])*3600+Number(m[2])*60+Number(m[3])+Number(m[4].padEnd(3,'0'))/1000:NaN;
  }
  if(!raw.trim())throw Error('Tệp SRT trống.');
  return lines.map((block,i)=>{
    const rows=block.trim().split('\n');
    if(/^\d+$/.test(rows[0].trim()))rows.shift();
    const match=/^(\S+)\s*-->\s*(\S+)(?:\s+.*)?$/.exec(rows.shift()?.trim()||'');
    const start=seconds(match?.[1]),end=seconds(match?.[2]);
    const text=rows.join('\n').replace(/<\/?(?:i|b|u|font)(?:\s[^>]*)?>/gi,'')
      .replace(/\{\\an[1-9]\}/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').trim();
    if(!(end>start)||!text||text.includes('-->'))throw Error('SRT lỗi ở mục '+(i+1)+'. Kiểm tra thời gian, nội dung và dòng trống giữa các mục.');
    return {start,end,text};
  }).sort((a,b)=>a.start-b.start);
}

