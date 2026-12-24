import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import {resolveBinaries} from './ffmpeg-builder.js';

const planner=fileURLToPath(new URL('../bin/render.exe',import.meta.url));
function execute(exe,args,input='',timeout=12000){
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{windowsHide:true,timeout});
    let result='',errors='';
    child.stdout.on('data',data=>result+=data);
    child.stderr.on('data',data=>errors+=data);
    child.on('error',reject);
    child.stdin.on('error',()=>{});
    child.stdin.end(input);
    child.on('close',code=>code===0?resolve(result.trim()):reject(Error(errors.slice(-600)||'Không chạy được bộ dựng.')));
  });
}
let device;
export function capabilities(){
  return device??=(async()=>{
    const native=fs.existsSync(planner);
    for(const [codec,label] of [['h264_qsv','Intel Quick Sync'],['h264_nvenc','NVIDIA NVENC'],['h264_amf','AMD AMF']]){
      try{
        await execute(resolveBinaries().ffmpeg,['-v','error','-f','lavfi','-i','color=s=1280x720:r=30','-frames:v','3','-pix_fmt','nv12','-c:v',codec,'-f','null','-']);
        return {codec,label,native};
      }catch{}
    }
    return {codec:'libopenh264',label:'CPU',native};
  })();
}

// timelineArgs validates dimensions, audio and output settings before this function runs.
export async function accelerate(args,body,media){
  const hw=body.engine==='auto'?await capabilities():{codec:'libopenh264',label:'CPU',native:fs.existsSync(planner)};
  const gpu=hw.codec!=='libopenh264';
  const encoder=args.lastIndexOf('-c:v');
  args[encoder+1]=hw.codec;
  if(gpu)args.splice(encoder,0,'-pix_fmt','nv12');
  const canvas={args,direct:false,label:'Canvas · '+hw.label};
  const clips=body.visual;
  if(!hw.native||!Array.isArray(clips)||!clips.length||clips.length>32)return canvas;
  const inputs=[];
  for(const c of clips){
    const src=media.get(c.id);
    if(!src?.probe.hasVideo||!['video','image'].includes(c.kind)||!Number.isFinite(c.offset)||c.offset<0||
      !Number.isFinite(c.length)||c.length<=0||!Number.isFinite(c.start)||c.start<0)return canvas;
    if(c.kind==='image'){
      if(!['png','mjpeg','webp','bmp'].includes(src.probe.codec))return canvas;
      inputs.push('-loop','1','-framerate',String(body.fps));
    }else if(c.offset>0)inputs.push('-ss',String(c.offset));
    inputs.push('-t',String(c.length),'-i',src.filePath);
  }
  let graph;
  try{
    graph=await execute(planner,[],JSON.stringify({...body,clips}));
  }catch{return canvas}
  const out=args.slice(args.indexOf('pipe:0')+1);
  const filter=out.indexOf('-filter_complex');
  if(filter>=0){
    const audio=out[filter+1].replace(/\[(\d+):a\]/g,(_,i)=>'['+(Number(i)+clips.length-1)+':a]');
    out[filter+1]=graph+';'+audio;
  }else out.unshift('-filter_complex',graph);
  const map=out.indexOf('0:v');
  out.splice(map,3,'[v]');
  const direct=['-v','error',...inputs,...out];
  if(direct.join(' ').length>28000)return canvas;
  return {args:direct,direct:true,label:'Rust · '+hw.label};
}

