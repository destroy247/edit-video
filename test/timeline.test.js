import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {timelineArgs} from '../lib/timeline.js';
import {resolveBinaries,probeMedia} from '../lib/ffmpeg-builder.js';
import {createServer} from '../server.js';

test('Timeline rejects unknown uploads and unsupported output dimensions',()=>{
  const base={width:720,height:1280,fps:30,frames:10};
  assert.throws(()=>timelineArgs({...base,width:721},new Map(),'out.mp4'));
  assert.throws(()=>timelineArgs({...base,audio:[{id:'missing'}]},new Map(),'out.mp4'));
});
test('Timeline streams JPEG batches, mixes two silent tracks and exports sharp 4K portrait at 60 fps',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'timeline-test-'));
  const {server,cleanup}=createServer({tempDir:dir,outputDir:dir});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port+'/api/';
  const {ffmpeg}=resolveBinaries();
  async function api(route,body){
    const res=await fetch(url+route,{method:body?'POST':'GET',body});
    const data=await res.json();assert.ok(res.ok,data.error);return data;
  }
  try{
    const frame=execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=s=360x640','-frames:v','1','-f','mjpeg','-']);
    const silent=execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','anullsrc=d=1','-f','wav','-']);
    const {id}=await api('upload?allowAudio=1&filename=silence.wav',silent);
    const audio=[0,.05].map(start=>({id,start,volume:.5,length:.12,offset:.1}));
    const {jobId}=await api('timeline',JSON.stringify({width:2160,height:3840,fps:60,frames:12,sharp:40,audio}));
    for(const index of [0,6])await api('timeline/'+jobId+'?index='+index+'&count=6',Buffer.concat(Array(6).fill(frame)));
    let job;
    for(let n=0;n<150;n++){
      job=await api('jobs/'+jobId);
      if(job.status!=='running')break;
      await new Promise(r=>setTimeout(r,200));
    }
    assert.equal(job.status,'completed',job.error);
    const probe=await probeMedia(path.join(dir,job.outputFilename));
    assert.equal(probe.width,2160);assert.equal(probe.height,3840);
    assert.equal(probe.fps,60);assert.equal(probe.hasAudio,true);
    assert.ok(Math.abs(probe.duration-.2)<.04);
  }finally{
    cleanup();server.closeAllConnections();server.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

import {TimelineHistory} from '../public/timeline-history.js';

test('Undo restores deleted media, groups slider changes and discards redo after a new edit', async()=>{
  const history=new TimelineHistory(3);
  const file=new File(['test'],'clip.mp4');
  const clip={file,kind:'video',runtime:{el:{}},keys:[{x:10}]};
  const prepare=async c=>{c.runtime={el:{}}};
  const released=[];
  const release=c=>released.push(c);
  history.record([clip],{},clip,0);
  const slider={};
  for(const x of [20,30,40]){
    clip.keys[0].x=x;
    history.record([clip],{},clip,1,slider);
  }
  history.record([],{},null,0);
  const restored=await history.move(-1,[],prepare,release);
  assert.equal(restored.selected.file,file);
  assert.equal(restored.selected.keys[0].x,40);
  const older=await history.move(-1,restored.clips,prepare,release);
  assert.equal(older.selected.keys[0].x,10);
  assert.equal(older.selected.runtime,restored.selected.runtime);
  assert.equal(history.canMove(-1),false);
  history.record(older.clips,{fps:60},older.selected,0);
  assert.equal(history.canMove(1),false);
  history.record([],{},null,0);
  await assert.rejects(history.move(-1,[],async()=>{throw Error('decode')},release));
  assert.equal(history.current.data.length,0);
  history.reset();
  assert.equal(history.canMove(-1),false);
  assert.equal(history.canMove(1),false);
});
