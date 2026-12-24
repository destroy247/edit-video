import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createServer} from '../server.js';
import {probeMedia,resolveBinaries} from '../lib/ffmpeg-builder.js';

test('Rust timeline: trim, two clips, overlay, sound and hardware MP4',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-pro-'));
 const {server,cleanup}=createServer({tempDir:dir,outputDir:dir});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const api=async(route,body)=>{
   const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+route,{method:body?'POST':'GET',body});
   const data=await res.json();assert.ok(res.ok,data.error);return data;
 };
 const ff=(...args)=>execFileSync(resolveBinaries().ffmpeg,['-v','error','-y',...args],{windowsHide:true});
 try{
   const info=await api('engine');t.diagnostic(JSON.stringify(info));assert.ok(info.native);
   ff('-f','lavfi','-i','color=red:s=320x180:d=1:r=30','-f','lavfi','-i','anullsrc=d=1','-c:v','libopenh264','-c:a','aac',dir+'/red.mp4');
   ff('-f','lavfi','-i','color=blue:s=320x180','-frames:v','1',dir+'/blue.png');
   const upload=name=>api('upload?allowAudio=1&filename='+name,fs.readFileSync(dir+'/'+name));
   const red=await upload('red.mp4'),blue=await upload('blue.png');
   const first={id:red.id,kind:'video',start:0,length:.6,offset:.1,x:50,y:50,size:100,opacity:1,fade:.1,transition:'none'};
   const visual=[first,{...first,id:blue.id,kind:'image',offset:0,start:.5,length:.5,transition:'fade'},
      {...first,start:.2,length:.6,size:20,x:15,y:30,opacity:.8,transition:'slide'}];
   const audio=[{id:red.id,start:.05,offset:.1,length:.8,volume:.75}];
   const job=await api('timeline',JSON.stringify({name:'Pro test',width:1280,height:720,fps:60,frames:60,engine:'auto',visual,audio,sharp:20}));
   t.diagnostic(job.label);assert.equal(job.direct,true);
   let result;
   for(let i=0;i<160;i++){
     result=await api('jobs/'+job.jobId);
     if(result.status!=='running')break;
     await new Promise(r=>setTimeout(r,150));
   }
   assert.equal(result.status,'completed',result.error);
   const file=path.join(dir,result.outputFilename);
   const p=await probeMedia(file);
   assert.equal(p.fps,60);assert.equal(p.hasAudio,true);assert.ok(Math.abs(p.duration-1)<.05);
   const pixel=sec=>ff('-ss',sec,'-i',file,'-frames:v','1','-vf','crop=4:4:640:360,format=rgb24','-f','rawvideo','-');
   assert.ok(pixel('0.15')[0]>190);assert.ok(pixel('0.85')[2]>190);
 }finally{
   cleanup();server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true});
 }
});

test('Canvas uses selected encoder and sends frames when a native graph is unavailable',async()=>{
 const {timelineArgs}=await import('../lib/timeline.js');
 const {accelerate,capabilities}=await import('../lib/accelerate.js');
 const body={width:720,height:1280,fps:30,frames:3,engine:'auto'};
 const base=timelineArgs(body,new Map(),'out.mp4');
 const result=await accelerate(base,body,new Map());
 assert.equal(result.direct,false);
 const hw=await capabilities();
 assert.equal(result.args[result.args.lastIndexOf('-c:v')+1],hw.codec);
 const image=execFileSync(resolveBinaries().ffmpeg,['-v','error','-f','lavfi','-i','color=green:s=720x1280','-frames:v','1','-f','mjpeg','-'],{windowsHide:true});
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'canvas-gpu-'));
 try{
   const out=path.join(dir,'canvas.mp4');
   result.args[result.args.length-1]=out;
   execFileSync(resolveBinaries().ffmpeg,result.args,{input:Buffer.concat([image,image,image]),windowsHide:true});
   assert.equal((await probeMedia(out)).fps,30);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

