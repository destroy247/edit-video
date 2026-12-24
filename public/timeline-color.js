const controls=[
  ['brightness','Độ sáng',-75,75],
  ['contrast','Tương phản',-100,100],
  ['saturation','Bão hòa',-100,100],
  ['hue','Sắc độ',-180,180],
  ['sepia','Nâu cổ điển',0,100]
];
const looks=[
  ['Gốc',{}],
  ['Trong trẻo',{brightness:10,contrast:7,saturation:12}],
  ['Rực rỡ',{contrast:14,saturation:42,brightness:3}],
  ['Hoài cổ',{sepia:50,contrast:-8,saturation:-15,brightness:6}],
  ['Điện ảnh',{contrast:24,brightness:-6,saturation:-24,hue:-6}],
  ['Đen trắng',{saturation:-100,contrast:12}]
];
export function colorFilter(grade={}){
  const filters=[];
  for(const [key,,min,max] of controls){
    const n=Math.max(min,Math.min(max,Number(grade[key])||0));
    if(!n)continue;
    if(key==='hue')filters.push('hue-rotate('+n+'deg)');
    else if(key==='sepia')filters.push('sepia('+n+'%)');
    else filters.push((key==='saturation'?'saturate':key)+'('+(100+n)+'%)');
  }
  return filters.join(' ')||'none';
}

export function colorPanel(box,clip,change,compare,applyAll){
  const panel=document.createElement('section');
  panel.className='tlColor';
  panel.innerHTML='<h3>Chỉnh màu</h3><div class="tlLooks"></div>';
  const buttons=[],inputs=[];
  const button=(parent,text,fn)=>{
    const b=document.createElement('button');
    b.type='button';b.textContent=text;b.onclick=fn;parent.append(b);return b;
  };
  function update(grade,group){
    const clean=Object.fromEntries(Object.entries(grade).filter(([,v])=>v!==0));
    if(Object.keys(clean).length)clip.grade=clean;
    else delete clip.grade;
    sync();
    change(group);
  }
  function sync(){
    for(const [key,input,value] of inputs){
      const n=clip.grade?.[key]??0;
      input.value=n;
      value.value=(n>0?'+':'')+n+(key==='hue'?'°':'%');
    }
    for(const [b,grade] of buttons)b.setAttribute('aria-pressed',colorFilter(grade)===colorFilter(clip.grade));
  }
  for(const [name,grade] of looks){
    buttons.push([button(panel.querySelector('.tlLooks'),name,()=>update(grade)),grade]);
  }
  for(const [key,title,min,max] of controls){
    const row=document.createElement('label'),input=document.createElement('input'),value=document.createElement('output');
    Object.assign(input,{type:'range',min,max,step:1});
    input.dataset.grade=key;
    input.oninput=()=>update({...clip.grade,[key]:input.valueAsNumber},input);
    input.onchange=()=>change(null);
    input.ondblclick=()=>update({...clip.grade,[key]:0});
    row.append(title,input,value);panel.append(row);
    inputs.push([key,input,value]);
  }
  const actions=document.createElement('div');actions.className='tlColorActions';
  const hold=button(actions,'Giữ xem gốc',null);
  hold.onpointerdown=e=>{hold.setPointerCapture(e.pointerId);compare(true)};
  hold.onlostpointercapture=hold.onblur=()=>compare(false);
  hold.onkeydown=e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();compare(true)}};
  hold.onkeyup=()=>compare(false);
  button(actions,'Áp dụng tất cả',applyAll).title='Sao chép màu sang mọi video, ảnh và GIF, kể cả lớp phủ';
  panel.append(actions);box.append(panel);sync();
}
