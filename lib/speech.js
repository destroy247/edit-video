import fs from 'node:fs';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {resolveBinaries} from './ffmpeg-builder.js';

const root=fileURLToPath(new URL('../ai/',import.meta.url));
const python=path.join(root,'env','Scripts','python.exe');
const env={...process.env,HF_HOME:path.join(root,'models'),HF_HUB_OFFLINE:'1',
  HF_HUB_DISABLE_TELEMETRY:'1',PYTHONUTF8:'1',OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'4'};
export function voices(){
  if(!fs.existsSync(python)||!fs.existsSync(path.join(root,'voices.json')))throw Error('Hãy chạy Cai-AI.cmd trong thư mục Edit Video rồi mở lại ứng dụng.');
  return JSON.parse(fs.readFileSync(path.join(root,'voices.json'),'utf8'));
}

export function speechService({tempDir,mediaStore,activeProcesses}){
  let running=false;
  function execute(bin,args,input,signal){
    return new Promise((resolve,reject)=>{
      const child=spawn(bin,args,{windowsHide:true,env,signal});
      activeProcesses.add(child);
      let error='';
      child.stderr.on('data',data=>{error=(error+data).slice(-1500)});
      child.stdout.resume();
      child.stdin.on('error',()=>{});
      child.stdin.end(input);
      child.on('error',reject);
      child.on('close',code=>{
        activeProcesses.delete(child);
        if(code===0)resolve();
        else reject(Error(error.trim().split('\n').at(-1)||'Không chạy được bộ xử lý giọng nói.'));
      });
    });
  }
  return async function speech(body,res){
    if(!fs.existsSync(python))throw Error('Hãy chạy Cai-AI.cmd trong thư mục Edit Video rồi mở lại ứng dụng.');
    if(running)throw Error('Đang xử lý một yêu cầu giọng nói khác.');
    const tts=['tts','timed'].includes(body.mode);
    if(!tts&&!['asr','translate'].includes(body.mode))throw Error('Chức năng không hợp lệ.');
    const id=randomUUID(),wav=path.join(tempDir,id+'.wav'),json=path.join(tempDir,id+'.json');
    const controller=new AbortController();
    const cancel=()=>{if(!res.writableEnded)controller.abort()};
    res.once('close',cancel);
    running=true;
    try{
      let job;
      if(body.mode==='translate'||body.mode==='timed'){
        const {mode,cues,source,target,voice}=body;
        if(!Array.isArray(cues)||!cues.length||cues.length>5000||
          cues.some(c=>!c||typeof c.text!=='string'||!c.text.trim()||c.text.length>3000||
            !Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end<=c.start))
          throw Error('Phụ đề không hợp lệ hoặc vượt 5.000 mục.');
        if(mode==='translate'){
          const langs=['vi','en','zh','ja','ko','th','fr','de','es','id','ru','pt'];
          if(!langs.includes(source)||!langs.includes(target))throw Error('Ngôn ngữ không hỗ trợ.');
          if(!fs.existsSync(path.join(root,'translation','model.bin')))throw Error('Chạy Cai-AI.cmd để cài bộ dịch ngoại tuyến.');
          job={mode,cues,source,target};
        }else{
          if(!voices().some(([,name])=>name===voice))throw Error('Hãy chọn giọng tiếng Việt.');
          for(const [i,c] of cues.entries()){
            if(c.end>10800)throw Error('Mỗi lần tạo lời đọc hỗ trợ tối đa 3 giờ.');
            if(Math.min(c.end,cues[i+1]?.start??c.end)-c.start<0.08)
              throw Error('Kiểm tra thời lượng hoặc mốc trùng ở mục '+(i+1)+'.');
          }
          job={mode,cues,voice};
        }
      }else if(tts){
        const {text,gap,voice}=body;
        if(typeof text!=='string'||!text.trim()||text.length>5000||!Number.isFinite(gap)||gap<0||gap>3||
            !voices().some(([,name])=>name===voice))throw Error('Kiểm tra nội dung, giọng đọc và khoảng nghỉ.');
        job={mode:'tts',text,gap,voice};
      }else{
        const {mediaId,offset,length}=body;
        const source=mediaStore.get(mediaId);
        if(!source?.probe.hasAudio)throw Error('Clip không có âm thanh gốc để nhận dạng.');
        if(!Number.isFinite(offset)||offset<0||!Number.isFinite(length)||length<=0||offset>=source.probe.duration)
          throw Error('Thời gian nhận dạng không hợp lệ.');
        await execute(resolveBinaries().ffmpeg,['-v','error','-nostdin','-ss',String(offset),'-t',String(length),
          '-i',source.filePath,'-vn','-ar','16000','-ac','1','-c:a','pcm_s16le',wav],null,controller.signal);
        job={mode:'asr',language:body.language==='auto'?null:'vi'};
      }
      await execute(python,[path.join(root,'worker.py'),wav,json],JSON.stringify(job),controller.signal);
      const cues=JSON.parse(await fs.promises.readFile(json,'utf8'));
      if(!cues.length)throw Error('Không nhận ra lời nói trong đoạn này.');
      if(!tts)return {cues};
      const size=fs.statSync(wav).size;
      const probe={duration:cues.at(-1).end,hasAudio:true,hasVideo:false,audioCodec:'pcm_s16le'};
      const originalName='VieNeu - '+body.voice+'.wav';
      mediaStore.set(id,{id,filePath:wav,originalName,size,probe,createdAt:Date.now()});
      return {cues,audio:{id,mediaUrl:'/api/media/'+id,originalName,probe,size}};
    }finally{
      running=false;
      res.off('close',cancel);
      for(const file of [json,...(mediaStore.has(id)?[]:[wav])]){
        await fs.promises.unlink(file).catch(()=>{});
      }
    }
  };
}

