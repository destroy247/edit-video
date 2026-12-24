import {cueClips,toSrt,parseSrt,decodeSrt} from './subtitles.js';
import {colorPanel,colorFilter} from './timeline-color.js';
import {TimelineHistory} from './timeline-history.js';
const root = document.querySelector('#timelineStudioView');
root.innerHTML = `
<div class="tlbar">
<button id="tlBack" title="Trở về tab trước, giữ nguyên dự án">← Quay lại</button>
<button id="tlUndo" title="Hoàn tác (Ctrl+Z)" disabled>↶ Hoàn tác</button>
<button id="tlRedo" title="Làm lại (Ctrl+Y hoặc Ctrl+Shift+Z)" disabled>↷ Làm lại</button>
<input id="title" value="Dự án mới" maxlength="72" aria-label="Tên dự án">
<button id="save">Lưu dự án</button><select id="projects" aria-label="Dự án đã lưu"></select><button id="open">Mở</button>
<button id="fresh">Tạo mới</button>
<select id="aspect"><option>9:16</option><option>16:9</option><option>1:1</option></select>
<select id="quality"><option value="720">720p</option><option value="1080" selected>1080p</option><option value="2160">4K · 2160p</option></select>
<select id="fps"><option value="24">24 fps</option><option value="30" selected>30 fps</option><option value="60">60 fps</option></select>
<select id="engine" aria-label="Bộ mã hóa"><option value="auto">Tự động · GPU</option><option value="cpu">CPU</option><option value="compat">Tương thích · Canvas CPU</option></select>
<button id="export" class="hot">Xuất MP4 ↗</button></div>
<div class="tlbody">
<aside>
<h3>Nguồn & lớp</h3>
<label class="muteImport"><input type="checkbox" id="muteImport" checked> Tắt tiếng video khi thêm</label>
<button id="add" class="hot">＋ Ghép video / ảnh</button>
<button id="layer">▣ Lớp phủ / GIF</button>
<button id="music">♫ Nhạc nền</button>
<input hidden multiple type="file" id="pick">
<button id="speechOpen">🎙 Giọng đọc & SRT</button>
<button id="caption">T　Thêm chữ</button>
<h3>Sticker</h3><div id="stickers"></div>
<h3>Làm nét khi xuất</h3><input id="sharp" type="range" min="0" max="100" value="0"><output id="amount">0%</output>
<p>Lưu dự án kèm tệp gốc trong trình duyệt này. Mở lại bằng cùng địa chỉ và hồ sơ trình duyệt.</p>
</aside>
<div class="tlcenter">
<div class="tlstage"><canvas id="preview"></canvas><span id="hint">Kéo thả video, ảnh hoặc nhạc vào đây</span></div>
<div class="tlbar"><button id="play">▶ Phát</button><span id="clock"></span><input id="seek" type="range" min="0" step="0.001" value="0"></div>
</div>
<aside id="props"></aside>
</div>
<div class="tlbar"><b>Timeline</b><button id="split">✂ Chia đoạn</button><button id="clone">Nhân đôi</button><button id="remove">Xóa đoạn</button>
<label>Thu phóng <input id="zoom" type="range" min="12" max="170" value="60"></label>
<span id="note" role="status">Kéo đoạn để đổi thời điểm. Kéo hình trong khung để di chuyển.</span>
<a id="result" hidden target="_blank">Mở MP4 ↗</a></div>
<div id="dropNotice" hidden></div>
<div id="scroll"><div id="tracks"></div></div>
<dialog id="speechBox" aria-labelledby="speechTitle">
  <div class="speechHead"><strong id="speechTitle">Giọng đọc & phụ đề</strong><button id="speechClose">Đóng</button></div>
    <section class="subSettings">
    <label>Nguồn phụ đề<select id="subSource"><option value="file">Tệp SRT</option><option value="timeline">Phụ đề trên timeline</option></select></label>
    <label>Ngôn ngữ gốc<select id="subFrom"></select></label>
    <label>Dịch phụ đề sang<select id="subTo"><option value="">Giữ nguyên</option></select></label>
    <label><input id="bilingual" type="checkbox" disabled> Song ngữ</label>
  </section>
  <section class="subImport">
    <div id="fileControls">
      <input type="file" id="subFile" accept=".srt,application/x-subrip" hidden>
      <button id="chooseSrt">＋ Chọn tệp .SRT</button>
      <select id="subAnchor" aria-label="Mốc đặt SRT"><option value="start">Tính từ đầu dự án</option><option value="cursor">Tính từ con trỏ</option></select>
    </div>
    <div id="subInfo">Chọn hoặc thả tệp SRT vào đây. Có thể nhập phụ đề mà không cần cài AI.</div>
    <div class="subActions">
      <label><input type="checkbox" id="makeVoice"> Tạo giọng Việt theo thời gian SRT</label>
      <button class="hot" id="insertSrt">Chèn phụ đề</button>
    </div>
    <small>Giọng đọc dùng lựa chọn VieNeu bên dưới. Câu dài được tăng tốc để vừa mốc. Khi hai mục chồng nhau, lời đọc kết thúc trước câu tiếp theo.</small>
  </section>

  <div class="speechCols">
    <section><h3>VieNeu-TTS v3 Turbo</h3>
      <label>Giọng đọc <select id="voice"></select></label>
      <textarea id="script" maxlength="5000" rows="6" aria-label="Kịch bản" placeholder="Nhập lời đọc tiếng Việt. Dùng dấu phẩy để ngắt nhẹ, dấu chấm hoặc xuống dòng để nghỉ giữa các câu."></textarea>
      <div class="speechHead"><small id="voiceAt"></small><small id="characters">0 / 5000</small></div>
      <label>Khoảng nghỉ thêm giữa câu <output id="gapValue">0.35 giây</output><input id="gap" type="range" value="0.35" min="0" max="2" step="0.05"></label>
      <label><input type="checkbox" id="withSubs" checked> Tạo phụ đề theo lời đọc</label>
      <button class="hot" id="speak">Tạo giọng và chèn vào timeline</button>
    </section>
    <section><h3>Phụ đề từ video hoặc âm thanh</h3>
      <p id="sourceName"></p>
      <label>Ngôn ngữ <select id="language"><option value="vi">Tiếng Việt</option><option value="auto">Tự nhận diện</option></select></label>
      <button id="recognize">Nhận dạng lời nói</button>
      <p>Dùng âm thanh gốc kể cả khi bạn đã tắt tiếng video. Chọn từng dòng trên timeline để sửa nội dung và thời gian.</p>
      <button id="srt">Tải phụ đề .SRT</button>
      <p>Phụ đề hiển thị trong video MP4 khi xuất. Lời đọc và nhận dạng đều chạy trên máy.</p>
    </section>
  </div>
  <div class="speechHead"><span id="speechMessage" role="status"></span><button id="stopSpeech" hidden>Hủy</button></div>
</dialog>

<dialog id="busy"><h3 id="progress"></h3><progress id="bar" max="1"></progress><button id="cancel">Hủy</button></dialog>`;
const $ = id=>root.querySelector('#'+id);
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const canvas=$('preview');
let faceTarget,compareColor;
let clips=[], selected, time=0, playing=false, baseline, drawing=false, mode, dirty=false;
const end=c=>c.start+c.length;
const duration=()=>Math.max(0,...clips.map(end));
const note=t=>$('note').textContent=t;
const settings=['title','aspect','quality','fps','sharp'];
const lanes=['Hình chính','Lớp phủ','Chữ / Sub','Nhạc / Lời'];
const safe=fn=>async(...args)=>{try{await fn(...args)}catch(e){note(e.message || String(e));console.error(e)}};
function wait(el,event) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(fail,20000);
    function finish(){clearTimeout(timer);el.removeEventListener(event,done);el.removeEventListener('error',fail)}
    function done(){finish();resolve()}
    function fail(){finish();reject(Error('Không đọc được nguồn. Hãy thử video MP4 H.264 hoặc ảnh PNG.'))}
    el.addEventListener(event,done);
    el.addEventListener('error',fail);
  });
}
async function prepare(c) {
  if (!c.file) return c;
  if(c.kind==='gif'){
    if (!window.ImageDecoder) throw Error('Mở bằng Chrome hoặc Edge để dùng GIF động.');
    const decoder=new ImageDecoder({data:await c.file.arrayBuffer(),type:'image/gif'});
    await decoder.tracks.ready;
    const frames=[];
    let total=0;
    for(let i=0;i<decoder.tracks.selectedTrack.frameCount;i++){
      const {image}=await decoder.decode({frameIndex:i});
      total+=(image.duration||100000)/1e6;
      frames.push({image,until:total});
      if (frames.length*image.displayWidth*image.displayHeight>80000000) {
        frames.forEach(f=>f.image.close());decoder.close();throw Error('GIF quá lớn. Hãy giảm kích thước hoặc dùng MP4.');
      }
    }
    decoder.close();
    c.runtime={frames,total};
  } else {
    const el=document.createElement(c.kind==='image'?'img':c.kind);
    const url=URL.createObjectURL(c.file);
    c.runtime={el,url};
    el.preload='auto'; el.playsInline=true;
    const ready=wait(el,c.kind==='image'?'load':'loadeddata');
    el.src=url;
    try {await ready} catch(e){release(c);throw e}
    if(c.kind!=='image'){
      if(!Number.isFinite(el.duration)){release(c);throw Error('Không đọc được thời lượng '+c.file.name)}
      c.limit=el.duration;
      c.length??=el.duration;
    }
  }
  return c;
}
function release(c){
  c.runtime?.el?.pause?.();
  if(c.runtime?.url) URL.revokeObjectURL(c.runtime.url);
  c.runtime?.frames?.forEach(f=>f.image.close());
}
function base(lane,kind){
  return {lane,kind,start:lane===0?Math.max(0,...clips.filter(c=>!c.lane).map(end)):time,
    offset:0,length:['audio','video'].includes(kind)?null:3,x:50,y:50,size:lane===1?42:100,
    volume:lane===3?0.35:1,opacity:1,transition:'none',fade:0.45,keys:[],
    beauty:0,bx:50,by:40,radius:20,color:'#ffffff',font:'Segoe UI'};
}
function insert(c){
  clips.push(c);selected=c;time=c.start;dirty=true;refresh();
}
for(const [id,lane] of [['add',0],['layer',1],['music',3]]){
  $(id).onclick=()=>{mode=lane;$('pick').accept=lane===3?'audio/*':'video/*,image/*';$('pick').click()};
}
let importing=false,restoring=false,savedEntry;
const historyLog=new TimelineHistory();
function remember(group=null){
  if(restoring)return;
  const values=Object.fromEntries(settings.map(k=>[k,$(k).value]));
  historyLog.record(clips,values,selected,time,group);
  $('tlUndo').disabled=!historyLog.canMove(-1);
  $('tlRedo').disabled=!historyLog.canMove(1);
  if(savedEntry)dirty=historyLog.current!==savedEntry;
}
const navigateHistory=safe(async delta=>{
  if($('speechBox').open||restoring||importing||$('busy').open||!historyLog.canMove(delta))return;
  pause();restoring=true;root.inert=true;
  try{
    const state=await historyLog.move(delta,clips,prepare,release);
    clips=state.clips;selected=state.selected;time=state.time;faceTarget=null;
    for(const k of settings)$(k).value=state.settings[k];
    $('result').hidden=true;
    note(delta<0?'Đã hoàn tác.':'Đã làm lại.');
  }finally{
    root.inert=false;restoring=false;refresh();
  }
});
$('tlUndo').onclick=()=>navigateHistory(-1);
$('tlRedo').onclick=()=>navigateHistory(1);
window.addEventListener('keydown',e=>{
  if(root.classList.contains('hidden')||e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey))return;
  if(e.target.matches?.('textarea,input[type="text"],input:not([type]),[contenteditable="true"]'))return;
  const key=e.key.toLowerCase();
  if(key!=='z'&&key!=='y')return;
  e.preventDefault();
  navigateHistory(key==='y'||e.shiftKey?1:-1);
});
function mediaKind(file){
  if(file.type==='image/gif'||/\.gif$/i.test(file.name))return 'gif';
  if(file.type.startsWith('audio/')||/\.(mp3|m4a|wav|aac|flac|ogg|opus|weba)$/i.test(file.name))return 'audio';
  if(file.type.startsWith('image/')||/\.(png|jpg|jpeg|webp|bmp|avif)$/i.test(file.name))return 'image';
  if(file.type.startsWith('video/')||/\.(mp4|webm|mov|m4v|mkv|avi)$/i.test(file.name))return 'video';
}
async function importFiles(files,lane,at){
  if($('speechBox').open||restoring||importing||!files.length||$('busy').open)return;
  pause();importing=true;
  const batch=[],failed=[],anchor=time;
  const cursor=[at??Math.max(0,...clips.filter(c=>c.lane===0).map(end)),at??anchor,0,at??anchor];
  const controls=[...root.querySelectorAll('button,input,select,textarea')];
  const enabled=controls.filter(el=>!el.disabled);
  enabled.forEach(el=>el.disabled=true);
  root.classList.add('importing');
  try{
    for(const file of files){
      const kind=mediaKind(file);
      if(!kind){failed.push(file.name);continue}
      const target=kind==='audio'?3:lane===1?1:0;
      note('Đang mở '+file.name);
      try{
        const c=await prepare({...base(target,kind),file,start:cursor[target]});
        if(kind==='video'&&$('muteImport').checked)c.volume=0;
        batch.push(c);cursor[target]=end(c);
      }catch{failed.push(file.name)}
    }
    if(batch.length){
      const visualEnd=Math.max(0,...[...clips,...batch].filter(c=>c.lane!==3).map(end));
      const music=batch.filter(c=>c.lane===3);
      if(music.length===1&&visualEnd>music[0].start){
        music[0].length=Math.min(music[0].length,visualEnd-music[0].start);
      }

      clips.push(...batch);selected=batch[0];time=selected.start;dirty=true;
    }
  }finally{
    importing=false;root.classList.remove('importing');
    enabled.forEach(el=>el.disabled=false);
    refresh();
  }
  root.querySelector('.clip.chosen')?.scrollIntoView({block:'nearest',inline:'nearest'});
  note('Đã thêm '+batch.length+' tệp.'+(failed.length?' Không đọc được: '+failed.join(', '):''));
}
$('pick').onchange=safe(async()=>{
  const files=[...$('pick').files];
  $('pick').value='';
  await importFiles(files,mode);
});
function clearDrop(){
  root.classList.remove('dropping');
  $('dropNotice').hidden=true;
  root.querySelector('.dropRow')?.classList.remove('dropRow');
}
function dropPoint(e){
  const row=e.target.closest('.track');
  const lane=row?.dataset.lane==='1'||e.target.closest('#layer')?1:0;
  const at=e.target.closest('#tracks')?Math.max(0,Math.round((e.clientX-$('tracks').getBoundingClientRect().left)*100/+$('zoom').value)/100):undefined;
  return {row,lane,at};
}
function fileDrag(e){
  return !root.classList.contains('hidden')&&e.dataTransfer?.types.includes('Files');
}
window.addEventListener('dragover',e=>{
  if(!fileDrag(e))return;
  e.preventDefault();
  if($('speechBox').open){e.dataTransfer.dropEffect=$('stopSpeech').hidden?'copy':'none';return}
  if(importing||$('busy').open){e.dataTransfer.dropEffect='none';return}
  e.dataTransfer.dropEffect='copy';
  const {row,lane,at}=dropPoint(e);
  root.classList.add('dropping');
  root.querySelector('.dropRow')?.classList.remove('dropRow');
  row?.classList.add('dropRow');
  $('dropNotice').hidden=false;
  $('dropNotice').textContent=(lane?'Thả vào lớp phủ':'Thả video, ảnh hoặc nhạc')+
    (at===undefined?' · Nhạc vào hàng riêng':' tại '+at.toFixed(2)+' giây');
});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)clearDrop()});
window.addEventListener('dragend',clearDrop);
window.addEventListener('drop',safe(async e=>{
  if(!fileDrag(e))return;
  e.preventDefault();
  const {lane,at}=dropPoint(e);
  clearDrop();
  const files=[...e.dataTransfer.files];
  if(files.length===1&&/\.srt$/i.test(files[0].name)){
    if(!$('speechBox').open)await $('speechOpen').onclick();
    if($('stopSpeech').hidden)await readSrt(files[0]);
    return;
  }
  await importFiles(files,lane,at);
}));
function caption(text,kind){
  pause();insert({...base(2,kind),text,size:kind==='text'?8:18,transition:'pop'});
}
$('caption').onclick=()=>caption('Tiêu đề của bạn','text');
for(const s of ['❤️','✨','🔥','🌸','😍','🎁','⭐','💎','👑','🦋','🎉','👍']){
  const b=document.createElement('button');b.textContent=s;b.onclick=()=>caption(s,'sticker');$('stickers').append(b);
}
function pose(c,t){
  const keys=c.keys;
  if(!keys.length)return c;
  const i=keys.findIndex(k=>k.t>=t);
  if(i<=0)return i===0?keys[0]:keys.at(-1);
  const a=keys[i-1],b=keys[i],u=(t-a.t)/(b.t-a.t);
  return {x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,size:a.size+(b.size-a.size)*u};
}
function setPose(c,changes){
  if(!c.keys.length){Object.assign(c,changes);return}
  const t=clamp(time-c.start,0,c.length);
  const key={...pose(c,t),...changes,t};
  c.keys=c.keys.filter(k=>Math.abs(k.t-t)>0.005).concat(key).sort((a,b)=>a.t-b.t);
}
const patch=document.createElement('canvas');
function smooth(ctx,c,w,h){
  const r=Math.max(2,Math.round(Math.min(w,h)*c.radius/100));
  const x=w*(c.bx/100-.5),y=h*(c.by/100-.5);
  const p=patch.getContext('2d');
  patch.width=2*r;patch.height=2*r;
  const m=ctx.getTransform();
  p.filter='blur('+Math.max(1,r*.035)+'px) brightness(1.045)';
  p.drawImage(ctx.canvas,m.e+x-r,m.f+y-r,2*r,2*r,0,0,2*r,2*r);
  p.filter='none';
  const g=p.createRadialGradient(r,r,r*.45,r,r,r);
  g.addColorStop(0,'black');g.addColorStop(1,'transparent');
  p.globalCompositeOperation='destination-in';p.fillStyle=g;p.fillRect(0,0,2*r,2*r);
  ctx.globalAlpha*=c.beauty/100;
  ctx.drawImage(patch,x-r,y-r);
}
function paint(target,t){
  const ctx=target.getContext('2d'),W=target.width,H=target.height;
  ctx.fillStyle='#050609';ctx.fillRect(0,0,W,H);
  for(const c of [...clips].sort((a,b)=>a.lane-b.lane)){
    const local=t-c.start;
    if(c.kind==='audio'||local<0||local>=c.length)continue;
    let {x,y,size}=pose(c,local);
    const u=clamp(local/c.fade,0,1),ease=1-(1-u)**3;
    ctx.save();
    ctx.globalAlpha=c.opacity*(c.transition==='fade'?u:1);
    if(c.transition==='slide')x+=110*(1-ease);
    if(c.transition==='pop')size*=.55+.45*ease;
    ctx.translate(W*x/100,H*y/100);
    if(c.text!=null){
      ctx.font='bold '+W*size/100+'px "'+c.font+'", "Segoe UI Emoji"';
      ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=c.color;
      ctx.shadowBlur=W*.008;ctx.shadowColor='#000';ctx.shadowOffsetY=W*.004;
      const chars=Array.from(c.text);
      const text=c.transition==='type'?chars.slice(0,Math.ceil(chars.length*u)).join(''):c.text;
      const lines=text.split('\n');
      if(c.subtitle){
        const height=lines.length*W*size*.012;
        const bottom=H*y/100+height/2;
        if(bottom>H*.96)ctx.translate(0,H*.96-bottom);
      }
      lines.forEach((line,i)=>{
        const lineY=(i-(lines.length-1)/2)*W*size*.012;
        if(c.subtitle){
          ctx.lineJoin='round';ctx.lineWidth=W*size*.0011;ctx.strokeStyle='#080a0e';
          ctx.strokeText(line,0,lineY,W*.94);
        }
        ctx.fillText(line,0,lineY,c.subtitle?W*.94:W*.98);
      });
    }else{
      const rt=c.runtime;
      const src=rt.frames?rt.frames.find(f=>f.until>(local+c.offset)%rt.total).image:rt.el;
      const sw=src.videoWidth||src.naturalWidth||src.displayWidth,sh=src.videoHeight||src.naturalHeight||src.displayHeight;
      const scale=Math.min(W/sw,H/sh)*size/100,w=sw*scale,h=sh*scale;
      if(c.grade && !(target===canvas && compareColor===c))ctx.filter=colorFilter(c.grade);
      ctx.drawImage(src,-w/2,-h/2,w,h);
      ctx.filter='none';
      if(c.beauty)smooth(ctx,c,w,h);
      if(target===canvas && c===selected && faceTarget===c && !playing){
        ctx.globalAlpha=1;ctx.strokeStyle='#5efae5';ctx.lineWidth=2;
        ctx.setLineDash([6,4]);ctx.beginPath();
        ctx.arc(w*(c.bx/100-.5),h*(c.by/100-.5),Math.min(w,h)*c.radius/100,0,2*Math.PI);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
async function syncMedia(t,exact){
  await Promise.all(clips.map(async c=>{
    const el=c.runtime?.el;
    if(!el?.pause)return;
    if(t<c.start || t>=end(c)){el.pause();return}
    const pos=Math.min(el.duration-.0001,t-c.start+c.offset);
    el.volume=c.volume;
    if(Math.abs(el.currentTime-pos)>(exact ? .00001 : .12) || (exact && el.seeking)){
      const done=exact ? wait(el,'seeked') : null;
      if(!el.seeking||Math.abs(el.currentTime-pos)>.00001)el.currentTime=pos;
      if(exact)await done;
    }
    if(playing && el.paused)el.play().catch(()=>{});
  }));
}
function pause(){
  playing=false;clips.forEach(c=>c.runtime?.el?.pause?.());$('play').textContent='▶ Phát';
}
function clock(){
  $('seek').value=time;
  $('clock').textContent=time.toFixed(2)+' / '+duration().toFixed(2)+' s';
  if($('needle'))$('needle').style.left=time*+$('zoom').value+'px';
}
let pending=false;
async function draw(){
  if(drawing){pending=true;return}
  drawing=true;
  try{await syncMedia(time,!playing);paint(canvas,time);clock()}
  catch(e){note(e.message)}finally{drawing=false;if(pending){pending=false;draw()}}
}
function tick(){
  if(!playing)return;
  time=(performance.now()-baseline)/1000;
  if(time>=duration()){time=0;pause()}
  draw();if(playing)requestAnimationFrame(tick);
}
$('play').onclick=()=>{
  if(playing){pause();properties();return}
  if(!duration())return;
  if(time>=duration())time=0;
  baseline=performance.now()-time*1000;playing=true;$('play').textContent='Ⅱ Dừng';tick();
};
function seek(t){pause();time=clamp(t,0,duration());properties();draw()}
$('seek').oninput=e=>seek(+e.target.value);
let previousTab='video';
window.addEventListener('studio-tab-change',e=>{
  if(e.detail.tab!=='timeline'){previousTab=e.detail.tab;pause();clearDrop()}
  else refresh();
});
$('tlBack').onclick=()=>document.querySelector('.mode-tab[data-tab="'+previousTab+'"]')?.click();

function tracks(){
  const box=$('tracks'),px=+$('zoom').value;
  box.replaceChildren();box.style.width=Math.max($('scroll').clientWidth-98,(duration()+1)*px)+'px';
  const ruler=document.createElement('div');ruler.className='ruler';
  const step=Math.ceil(48/px);
  for(let i=0;i<box.offsetWidth/px;i+=step){
    const mark=document.createElement('span');mark.textContent=i+'s';mark.style.left=i*px+'px';ruler.append(mark);
  }
  box.append(ruler);
  box.onclick=e=>{if(!e.target.closest('button'))seek((e.clientX-box.getBoundingClientRect().left)/px)};
  for(const lane of [2,1,0,3]){
    const rows=[];
    for(const c of clips.filter(c=>c.lane===lane).sort((a,b)=>a.start-b.start)){
      let i=rows.findIndex(row=>row.until<=c.start);
      if(i<0){i=rows.length;rows.push({node:document.createElement('div')})}
      const row=rows[i];row.until=end(c);
      const b=document.createElement('button');
      b.className='clip lane'+lane+(selected===c?' chosen':'');
      b.textContent=(c.kind==='video'&&!c.volume?'🔇 ':c.narration?'🎙 ':c.subtitle?'CC ':'')+(c.keys.length?'◆ ':'')+(c.text??c.file.name);
      b.title=b.textContent+' · '+c.length.toFixed(2)+'s';
      b.style.left=c.start*px+'px';b.style.width=Math.max(5,c.length*px)+'px';
      b.onpointerdown=e=>{
        pause();b.setPointerCapture(e.pointerId);
        const initial=c.start;
        b.onpointermove=m=>{
          const delta=m.clientX-e.clientX;
          if(Math.abs(delta)<3)return;
          c.start=Math.max(0,Math.round((initial+delta/px)*100)/100);
          b.style.left=c.start*px+'px';dirty=true;
        };
        b.onlostpointercapture=()=>{
          b.onpointermove=null;selected=c;
          if(c.start!==initial||time<c.start||time>=end(c))time=c.start;
          refresh();
        };
      };
      row.node.append(b);
    }
    if(!rows.length)rows.push({node:document.createElement('div')});
    for(const row of rows){row.node.className='track';row.node.dataset.label=lanes[lane];row.node.dataset.lane=lane;box.append(row.node)}
  }
  const line=document.createElement('div');line.id='needle';box.append(line);clock();
}
$('zoom').oninput=tracks;
function refresh(){
  remember();
  const ratio=$('aspect').value;
  canvas.width=ratio==='16:9'?960:540;canvas.height=ratio==='9:16'?960:540;
  $('seek').max=duration();time=Math.min(time,duration());
  $('hint').hidden=!!clips.length;
  $('amount').value=$('sharp').value+'%';
  tracks();properties();draw();
}
function properties(){
  compareColor=null;
  const box=$('props'),c=selected;
  if(faceTarget!==c)faceTarget=null;
  box.innerHTML='<h3>Thuộc tính</h3>';
  if(!c){box.append('Chọn một đoạn trên timeline để chỉnh sửa.');return}
  const name=document.createElement('b');name.textContent=c.file?.name||lanes[c.lane];box.append(name);
  const title=text=>{const h=document.createElement('h3');h.textContent=text;box.append(h)};
  function action(label,fn){
    const b=document.createElement('button');b.textContent=label;
    b.onclick=()=>{pause();fn();dirty=true;refresh()};box.append(b);
  }
  function field(key,label,min,max,step=1,type='number',options=null){
    const row=document.createElement('label');row.textContent=label;
    const input=document.createElement(options?'select':type==='textarea'?'textarea':'input');
    if(options)for(const [v,n] of Object.entries(options))input.add(new Option(n,v));
    else if(type!=='textarea')Object.assign(input,{type,min,max,step});
    const motion=['x','y','size'].includes(key);
    input.value=motion?pose(c,time-c.start)[key]:c[key];
    input.dataset.key=key;
    input.oninput=()=>{
      pause();
      if(input.value==='' && type==='number'&&!options)return;
      const val=options||['textarea','color'].includes(type)?input.value:clamp(+input.value,min,max);
      if(motion)setPose(c,{[key]:val});else c[key]=val;
      if(key==='offset')c.length=Math.min(c.length,c.limit-c.offset);
      if(key==='start'||key==='offset')time=c.start;
      dirty=true;remember(input);draw();
    };
    input.onchange=()=>{if(type==='textarea'){remember();tracks()}else refresh()};
    row.append(input);box.append(row);
  }
  if(c.kind==='video')action(c.volume?'Tắt tiếng gốc':'Bật tiếng gốc',()=>{
    if(c.volume){c.lastVolume=c.volume;c.volume=0}else c.volume=c.lastVolume||1;
  });
  if(c.file && c.kind!=='audio'){
    const showClip=()=>{
      if(time<c.start||time>=end(c))time=c.start+Math.min(c.length/2,c.fade);
    };
    colorPanel(box,c,group=>{
      showClip();remember(group);draw();
    },held=>{
      showClip();compareColor=held?c:null;draw();
    },()=>{
      for(const other of clips){
        if(!other.file || other.kind==='audio')continue;
        if(c.grade)other.grade={...c.grade};
        else delete other.grade;
      }
      remember();draw();note('Đã áp dụng màu cho tất cả video, ảnh và GIF.');
    });
  }
  field('start','Bắt đầu (s)',0,86400,.01);
  if(c.limit)field('offset','Cắt đầu (s)',0,Math.max(0,c.limit-.04),.01);
  field('length','Độ dài (s)',.01,c.limit?c.limit-c.offset:86400,.01);
  if(c.kind==='audio'||c.kind==='video')field('volume','Âm lượng',0,1,.01,'range');
  if(c.kind==='audio')return;
  if(clips.some(a=>a!==c&&a.lane===c.lane)){
    action('Đưa lên trước',()=>{clips=clips.filter(a=>a!==c);clips.push(c)});
    action('Đưa ra sau',()=>{clips=clips.filter(a=>a!==c);clips.unshift(c)});
  }
  if(c.text!=null){
    field('text','Nội dung',0,0,1,'textarea');
    field('color','Màu chữ',0,0,1,'color');
    field('font','Kiểu chữ',0,0,1,'select',{'Segoe UI':'Segoe UI',Arial:'Arial',Georgia:'Georgia',Impact:'Impact'});
  }
  field('transition','Hiệu ứng vào',0,0,1,'select',{none:'Không',fade:'Mờ dần vào',slide:'Trượt từ phải',pop:'Bật lên',...(c.text!=null?{type:'Đánh máy'}:{})});
  field('fade','Thời gian (s)',.05,10,.05);
  if(!c.lane)action('Chuyển mờ từ đoạn trước',()=>{
    const prev=clips.filter(a=>!a.lane&&a.start<c.start).sort((a,b)=>end(b)-end(a))[0];
    if(!prev){note('Cần một đoạn hình chính phía trước.');return}
    c.fade=Math.min(c.fade,c.length,prev.length);
    const nextStart=end(prev)-c.fade,delta=nextStart-c.start;
    for(const other of clips.filter(a=>!a.lane&&a.start>c.start))other.start+=delta;
    c.start=nextStart;c.transition='fade';time=c.start+c.fade/2;
    clips=clips.filter(a=>a!==c);clips.push(c);
  });
  field('opacity','Độ hiện',0,1,.01,'range');
  title('Vị trí & keyframe');
  field('x','Ngang (%)',-100,200,.1);field('y','Dọc (%)',-100,200,.1);
  field('size','Kích thước (%)',1,300,.1);
  action('◆ Đặt mốc tại con trỏ',()=>{
    const t=clamp(time-c.start,0,c.length);
    if(!c.keys.length)c.keys.push({t,x:c.x,y:c.y,size:c.size});
    else setPose(c,{});
    note('Di chuyển con trỏ rồi kéo hình hoặc đổi kích thước để thêm mốc.');
  });
  if(c.keys.length){
    for(const k of c.keys)action('◆ '+k.t.toFixed(2)+' s',()=>time=c.start+k.t);
    action('Xóa mốc gần nhất',()=>{
      const k=c.keys.reduce((a,b)=>Math.abs(a.t+c.start-time)<Math.abs(b.t+c.start-time)?a:b);
      c.keys=c.keys.filter(a=>a!==k);
      if(!c.keys.length)Object.assign(c,{x:k.x,y:k.y,size:k.size});
    });
  }
  if(c.file){
    title('Làm đẹp • vùng mặt thủ công');
    action(faceTarget===c?'Xong • Ẩn vùng mặt':'◎ Kéo chọn vùng mặt',()=>{
      faceTarget=faceTarget===c?null:c;
      if(faceTarget && !c.beauty)c.beauty=45;
      if(time<c.start || time>=end(c))time=c.start+Math.min(c.length/2,c.fade);
    });
    if(faceTarget===c)box.lastChild.classList.add('faceActive');
    field('beauty','Mịn & sáng',0,100,1,'range');
    field('bx','Tâm ngang',0,100,1,'range');field('by','Tâm dọc',0,100,1,'range');
    field('radius','Bán kính',3,50,1,'range');
  }
}
canvas.onpointerdown=e=>{
  const c=selected;
  if(!c||c.kind==='audio')return;
  pause();canvas.setPointerCapture(e.pointerId);
  const rect=canvas.getBoundingClientRect(),start=pose(c,time-c.start);
  if(faceTarget===c){
    const image=c.runtime.frames?.[0].image||c.runtime.el;
    const w=image.videoWidth||image.naturalWidth||image.displayWidth;
    const h=image.videoHeight||image.naturalHeight||image.displayHeight;
    const scale=Math.min(rect.width/w,rect.height/h)*start.size/100;
    const move=m=>{
      c.bx=clamp(50+(m.clientX-rect.left-rect.width*start.x/100)*100/(w*scale),0,100);
      c.by=clamp(50+(m.clientY-rect.top-rect.height*start.y/100)*100/(h*scale),0,100);
      dirty=true;draw();
    };
    move(e);canvas.onpointermove=move;
    canvas.onlostpointercapture=()=>{canvas.onpointermove=null;refresh()};
    return;
  }
  canvas.onpointermove=m=>{
    setPose(c,{x:clamp(start.x+(m.clientX-e.clientX)*100/rect.width,-100,200),
      y:clamp(start.y+(m.clientY-e.clientY)*100/rect.height,-100,200)});
    dirty=true;draw();
  };
  canvas.onlostpointercapture=()=>{canvas.onpointermove=null;refresh()};
};
$('remove').onclick=()=>{
  if(!selected)return;
  pause();release(selected);clips=clips.filter(c=>c!==selected);selected=null;dirty=true;refresh();
};
function plain({runtime,...data}){return structuredClone(data)}
async function copy(split){
  pause();const c=selected;if(!c)return;
  const cut=time-c.start;
  if(split&&(cut<.04||cut>c.length-.04)){note('Đặt con trỏ bên trong đoạn cần chia.');return}
  const other=await prepare(plain(c));
  other.start=end(c);
  if(split){
    other.start=c.start+cut;other.offset+=cut;other.length-=cut;c.length=cut;other.transition='none';
    if(c.keys.length){
      const {x,y,size}=pose(c,cut);
      other.keys=[{x,y,size,t:0},...c.keys.filter(k=>k.t>cut).map(k=>({...k,t:k.t-cut}))];
      c.keys=[...c.keys.filter(k=>k.t<cut),{x,y,size,t:cut}];
    }
  }
  insert(other);
}
$('split').onclick=safe(()=>copy(true));$('clone').onclick=safe(()=>copy(false));
for(const key of settings){
  $(key).oninput=()=>{dirty=true;remember($(key));if(key==='aspect')refresh();$('amount').value=$('sharp').value+'%'};
  $(key).onchange=()=>remember();
}

function database(method,value){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('TikLiveTimeline',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('projects',{keyPath:'title'});
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('projects',method==='put'?'readwrite':'readonly');
      const store=tx.objectStore('projects');
      const op=method==='getAllKeys'?store.getAllKeys():store[method](value);
      tx.oncomplete=()=>{db.close();resolve(op.result)};
      tx.onabort=()=>{db.close();reject(tx.error)};
    };
  });
}
async function list(){
  const names=await database('getAllKeys');
  $('projects').replaceChildren(...names.map(n=>new Option(n,n)));
  if(names.includes($('title').value))$('projects').value=$('title').value;
}
$('save').onclick=safe(async()=>{
  const title=$('title').value.trim();
  if(!title)return note('Hãy nhập tên dự án.');
  if((await database('getAllKeys')).includes(title)&&!confirm('Ghi đè dự án “'+title+'”?'))return;
  $('title').value=title;
  const data=Object.fromEntries(settings.map(k=>[k,$(k).value]));
  remember();const saving=historyLog.current;
  await database('put',{...data,clips:clips.map(plain)});
  savedEntry=saving;dirty=historyLog.current!==savedEntry;await list();note('Đã lưu '+title+' trong trình duyệt.');
});
async function load(data){
  if(dirty&&!confirm('Bỏ các thay đổi chưa lưu?'))return;
  pause();
  const next=[];
  try{for(const c of data.clips)next.push(await prepare(c))}
  catch(e){next.forEach(release);throw e}
  historyLog.reset();clips.forEach(release);clips=next;selected=clips[0];time=0;
  for(const k of settings)$(k).value=data[k];
  $('result').hidden=true;refresh();savedEntry=historyLog.current;dirty=false;note('Đã mở '+data.title);
}
$('open').onclick=safe(async()=>{
  if(!$('projects').value)return note('Chưa có dự án đã lưu.');
  await load(await database('get',$('projects').value));
});
$('fresh').onclick=safe(()=>load({title:'Dự án mới',aspect:'9:16',quality:1080,fps:30,sharp:0,clips:[]}));
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
async function request(url,body,signal){
  const res=await fetch(url,{method:body?'POST':'GET',body,signal});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||'Không thể xuất tệp.');
  return data;
}
window.timelineNeedsSave=()=>!$('stopSpeech').hidden||dirty||$('busy').open||importing;
const engineReady=request('/api/engine').then(info=>{
  $('engine').options[0].textContent='Tự động · '+info.label;
  return info;
}).catch(()=>({native:false}));
const sources=new WeakMap();
async function upload(c,signal){
  if(!sources.has(c.file))sources.set(c.file,await request('/api/upload?allowAudio=1&filename='+encodeURIComponent(c.file.name),c.file,signal));
  return sources.get(c.file);
}
async function directClips(signal){
  const visual=clips.filter(c=>c.kind!=='audio').sort((a,b)=>a.lane-b.lane);
  if($('engine').value==='compat'||!(await engineReady).native||visual.length>32||
      visual.some(c=>!['video','image'].includes(c.kind)||c.keys.length||c.beauty||c.grade||
        !['none','fade','slide'].includes(c.transition)||c.size>200))return [];
  const result=[];
  for(const c of visual){
    const {start,offset,length,x,y,size,opacity,transition,fade,kind}=c;
    const src=await upload(c,signal);
    result.push({id:src.id,start,offset,length,x,y,size,opacity,transition,fade,kind});
  }
  return result;
}
const jpeg=target=>new Promise((resolve,reject)=>target.toBlob(blob=>blob?resolve(blob):reject(Error('Không tạo được khung hình.')),'image/jpeg',.96));
$('export').onclick=safe(async()=>{
  if(!clips.some(c=>c.kind!=='audio'))return note('Cần ít nhất một lớp hình.');
  pause();
  const controller=new AbortController(),signal=controller.signal;
  $('busy').showModal();$('cancel').onclick=()=>controller.abort();
  $('busy').oncancel=e=>{e.preventDefault();controller.abort()};
  $('result').hidden=true;$('bar').value=0;$('progress').textContent='Chuẩn bị nguồn âm thanh…';
  let id;
  try{
    while(drawing)await new Promise(r=>setTimeout(r,15));
    const audio=[];
    for(const c of clips.filter(c=>c.volume&&['video','audio'].includes(c.kind))){
      const source=await upload(c,signal);
      if(source.probe.hasAudio)audio.push({id:source.id,start:c.start,length:c.length,volume:c.volume,offset:c.offset});
    }
    const target=document.createElement('canvas'),scale=+$('quality').value/540;
    const width=target.width=canvas.width*scale,height=target.height=canvas.height*scale;
    const fps=+$('fps').value,frames=Math.ceil(duration()*fps-1e-7);
    const body={name:$('title').value,width,height,fps,frames,audio,sharp:+$('sharp').value};
    body.engine=$('engine').value;
    body.visual=await directClips(signal);
    const started=await request('/api/timeline',JSON.stringify(body),signal);
    id=started.jobId;
    const batch=width*height>3000000?3:8;
    for(let i=0;!started.direct&&i<frames;i+=batch){
      const images=[];
      for(let j=i;j<Math.min(frames,i+batch);j++){
        signal.throwIfAborted();
        await syncMedia(j/fps,true);paint(target,j/fps);images.push(await jpeg(target));
      }
      await request('/api/timeline/'+id+'?index='+i+'&count='+images.length,new Blob(images),signal);
      $('bar').value=(i+images.length)/frames;
      $('progress').textContent=started.label+' · '+width+' × '+height+' · '+Math.round($('bar').value*100)+'%';
    }
    $('progress').textContent='Hoàn tất MP4…';
    for(;;){
      const job=await request('/api/jobs/'+id,null,signal);
      if(started.direct){
        $('bar').value=job.percent/100;
        $('progress').textContent=started.label+' · '+job.percent+'% · '+job.fps+' fps';
      }
      if(job.status==='completed'){
        $('result').href=job.outputUrl;$('result').hidden=false;note(started.label+' · Đã xuất '+job.outputFilename);break;
      }
      if(job.status!=='running')throw Error(job.error||'Đã dừng xuất.');
      await new Promise(r=>setTimeout(r,350));
    }
  }catch(e){
    if(id)await request('/api/jobs/'+id+'/cancel','{}').catch(()=>{});
    for(const c of clips)if(c.file)sources.delete(c.file);
    if(signal.aborted)note('Đã hủy xuất.');else throw Error(e.message+' · Nếu lỗi mã hóa, chọn Tương thích rồi xuất lại.');
  }finally{$('busy').close();draw()}
});
const muteSetting='tiklive.mute-on-import';
$('muteImport').checked=localStorage.getItem(muteSetting)!=='no';
$('muteImport').onchange=()=>localStorage.setItem(muteSetting,$('muteImport').checked?'yes':'no');
$('speechOpen').onclick=safe(async()=>{
  pause();
  const asr=['audio','video'].includes(selected?.kind);
  $('recognize').disabled=!asr;
  $('sourceName').textContent=asr?'Đoạn đã chọn · '+selected.file.name:'Chọn video hoặc âm thanh trên timeline để nhận dạng.';
  $('voiceAt').textContent='Chèn tại '+time.toFixed(2)+' giây';
  $('speechMessage').textContent='';
  updateSubInfo();
  $('speechBox').showModal();
  if(!$('voice').options.length){
    try{
      const {voices}=await request('/api/speech/voices');
      for(const [label,name] of voices)$('voice').add(new Option(label,name));
      $('voice').value='Hải Đăng';
      if(!$('voice').value)$('voice').selectedIndex=0;
    }catch(e){$('speechMessage').textContent=e.message}
  }
});
$('speechClose').onclick=()=>$('speechBox').close();
$('gap').oninput=()=>$('gapValue').textContent=Number($('gap').value).toFixed(2)+' giây';
$('script').oninput=()=>$('characters').textContent=$('script').value.length+' / 5000';
$('srt').onclick=()=>{
  const text=toSrt(clips);
  if(!text){$('speechMessage').textContent='Chưa có phụ đề để xuất.';return}
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\ufeff',text],{type:'application/x-subrip'}));
  link.download=($('title').value.trim()||'Phụ đề')+'.srt';link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
};
const languages={vi:'Tiếng Việt',en:'Tiếng Anh',zh:'Tiếng Trung',ja:'Tiếng Nhật',ko:'Tiếng Hàn',th:'Tiếng Thái',fr:'Tiếng Pháp',de:'Tiếng Đức',es:'Tiếng Tây Ban Nha',id:'Tiếng Indonesia',ru:'Tiếng Nga',pt:'Tiếng Bồ Đào Nha'};
for(const [code,label] of Object.entries(languages)){
  $('subFrom').add(new Option(label,code));
  $('subTo').add(new Option(label,code));
}
let loadedSrt=null;
function updateSubInfo(){
  const existing=$('subSource').value==='timeline';
  $('fileControls').hidden=existing;
  const cues=existing?clips.filter(c=>c.subtitle):loadedSrt?.cues||[];
  $('insertSrt').disabled=!cues.length;
  $('insertSrt').textContent=existing?'Áp dụng cho phụ đề':'Chèn vào timeline';
  $('subInfo').textContent=existing?cues.length+' dòng trên timeline. Dịch sẽ thay nội dung hiện tại, có thể hoàn tác.':
    loadedSrt?loadedSrt.name+' · '+cues.length+' mục · '+cues.at(-1).end.toFixed(2)+' giây · '+cues[0].text.slice(0,90):
    'Chọn hoặc thả tệp SRT vào đây. Có thể nhập phụ đề mà không cần cài AI.';
  $('bilingual').disabled=!$('subTo').value;
}
for(const key of ['subSource','subFrom','subTo'])$(key).onchange=updateSubInfo;
$('chooseSrt').onclick=()=>$('subFile').click();
async function readSrt(file){
  if(!file)return;
  loadedSrt=null;$('subSource').value='file';
  $('speechMessage').textContent='';
  try{
    if(!/\.srt$/i.test(file.name)||file.size>4000000)throw Error('Chọn một tệp .srt tối đa 4 MB.');
    const cues=parseSrt(decodeSrt(await file.arrayBuffer()));
    loadedSrt={name:file.name,cues};
  }catch(e){$('speechMessage').textContent=e.message}
  updateSubInfo();
}
$('subFile').onchange=()=>{const file=$('subFile').files[0];$('subFile').value='';return readSrt(file)};
$('speechBox').addEventListener('drop',e=>{
  if(!e.dataTransfer?.files.length)return;
  e.preventDefault();e.stopPropagation();clearDrop();
  if($('stopSpeech').hidden)readSrt(e.dataTransfer.files[0]);
});
async function subtitlesFor(cues,source,signal){
  const target=$('subTo').value;
  if(!target||target===source)return {display:cues,spoken:source==='vi'?cues:null};
  $('speechMessage').textContent='Đang dịch '+cues.length+' mục sang '+languages[target]+'…';
  const data=await request('/api/speech',JSON.stringify({mode:'translate',source,target,cues}),signal);
  if(data.cues.length!==cues.length)throw Error('Số dòng dịch không khớp với phụ đề.');
  const display=data.cues.map((c,i)=>({...c,text:$('bilingual').checked?cues[i].text+'\n'+c.text:c.text}));
  return {display,spoken:source==='vi'?cues:target==='vi'?data.cues:null};
}
async function speechJob(mode){
  const tts=mode==='tts',srt=mode==='srt',clip=selected;
  const existing=srt&&$('subSource').value==='timeline';
  const oldSubs=existing?clips.filter(c=>c.subtitle).sort((a,b)=>a.start-b.start):[];
  const anchor=srt?(existing||$('subAnchor').value==='start'?0:time):tts?time:clip?.start;
  const timed=srt&&$('makeVoice').checked;
  if((tts||timed)&&!$('voice').value){
    $('speechMessage').textContent='Hãy cài AI và chọn giọng đọc tiếng Việt.';return;
  }
  if(tts&&!$('script').value.trim()){
    $('speechMessage').textContent='Nhập lời thoại trước khi tạo.';return;
  }
  const controller=new AbortController(),signal=controller.signal;
  const buttons=[...$('speechBox').querySelectorAll('button,input,select,textarea')].filter(b=>!b.disabled&&b.id!=='stopSpeech');
  buttons.forEach(b=>b.disabled=true);
  $('stopSpeech').hidden=false;
  $('stopSpeech').onclick=()=>controller.abort();
  $('speechBox').oncancel=e=>{e.preventDefault();controller.abort()};
  const message=t=>$('speechMessage').textContent=t;
  const processSpeech=params=>request('/api/speech',JSON.stringify(params),signal);
  let voiceClip;
  try{
    let cues,audio,source=$('subFrom').value;
    if(srt){
      cues=existing?oldSubs.map(c=>({start:c.start,end:end(c),text:c.text})):loadedSrt?.cues;
      if(!cues?.length)throw Error('Hãy chọn tệp SRT hoặc phụ đề trên timeline.');
      if(existing&&!timed&&(!$('subTo').value||$('subTo').value===source))throw Error('Chọn ngôn ngữ đích hoặc bật tạo giọng.');
      if(timed&&source!=='vi'&&$('subTo').value!=='vi')throw Error('VieNeu đọc tiếng Việt. Hãy chọn dịch sang tiếng Việt để tạo giọng.');
    }else if(tts){
      message('Đang tạo giọng đọc từ kịch bản…');source='vi';
      ({cues,audio}=await processSpeech({mode,text:$('script').value.trim(),voice:$('voice').value,gap:Number($('gap').value)}));
    }else{
      message('Đang nhận dạng lời nói…');
      if($('language').value==='vi')source='vi';
      ({cues}=await processSpeech({mode,mediaId:(await upload(clip,signal)).id,offset:clip.offset,length:clip.length,language:$('language').value}));
    }
    if(mode==='asr' && languages[cues[0]?.language])source=cues[0].language;
    const skipSubs=tts&&!$('withSubs').checked;
    const {display,spoken}=skipSubs?{display:[]}:await subtitlesFor(cues,source,signal);
    let audioStart=anchor;
    if(timed){
      message('Đang tạo giọng cho '+spoken.length+' mục theo thời gian SRT…');
      const first=spoken[0].start;
      audioStart+=first;
      const aligned=spoken.map(c=>({start:c.start-first,end:c.end-first,text:c.text}));
      ({audio}=await processSpeech({mode:'timed',voice:$('voice').value,cues:aligned}));
    }
    if(audio){
      const response=await fetch(audio.mediaUrl,{signal});
      if(!response.ok)throw Error('Không mở được giọng vừa tạo.');
      const file=new File([await response.blob()],audio.originalName,{type:'audio/wav'});
      voiceClip=await prepare({...base(3,'audio'),file,start:audioStart,volume:1,narration:true});
      sources.set(file,audio);
    }
    signal.throwIfAborted();
    const limit=srt?Infinity:tts?voiceClip.length:clip.length;
    const subs=cueClips(display,anchor,limit,$('aspect').value==='16:9').map(c=>({...base(2,'text'),...c}));
    if(!voiceClip&&!subs.length)throw Error('Không có phụ đề trong đoạn đã chọn.');
    if(existing&&subs.length!==oldSubs.length)throw Error('Có phụ đề trống. Hãy sửa hoặc xóa trước khi xử lý.');
    if(existing){
      if($('subTo').value&&$('subTo').value!==source)oldSubs.forEach((c,i)=>c.text=subs[i].text);
    }else clips.push(...subs);
    if(voiceClip)clips.push(voiceClip);
    selected=voiceClip||oldSubs[0]||subs[0];time=selected.start;
    $('speechBox').close();refresh();
    root.querySelector('.clip.chosen')?.scrollIntoView({block:'nearest',inline:'nearest'});
    note((voiceClip?'Đã thêm lời đọc. ':'')+(subs.length?(existing?'Đã xử lý ':'Đã thêm ')+subs.length+' dòng phụ đề.':''));
  }catch(e){
    if(voiceClip&&!clips.includes(voiceClip))release(voiceClip);
    message(signal.aborted?'Đã hủy.':e.message);
  }finally{
    buttons.forEach(b=>b.disabled=false);
    $('stopSpeech').hidden=true;
    $('speechBox').oncancel=null;
  }
}
$('insertSrt').onclick=()=>speechJob('srt');


$('speak').onclick=()=>speechJob('tts');
$('recognize').onclick=()=>speechJob('asr');

refresh();savedEntry=historyLog.current;safe(list)();



