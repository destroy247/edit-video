import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from '../server.js';
import {cueClips,toSrt} from '../public/subtitles.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('SRT follows trimmed clip start, cut end and edited text',()=>{
  const subs=cueClips([{start:.12,end:3,text:'Xin chào.'}],60,2,true);
  assert.equal(toSrt([...subs,{text:'not a subtitle'}]),'1\r\n00:01:00,120 --> 00:01:02,000\r\nXin chào.\r\n');
});
test('Offline VieNeu v3 Turbo voice, pause and Whisper captions',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pro-voice-'));
  const {server,cleanup}=createServer({tempDir:dir,outputDir:dir});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port;
  async function post(body){
    const res=await fetch(base+'/api/speech',{method:'POST',body:JSON.stringify(body)});
    const result=await res.json();assert.ok(res.ok,result.error);return result;
  }
  try{
    const {voices}=await (await fetch(base+'/api/speech/voices')).json();
    assert.ok(voices.length>=20);
    const {audio,cues}=await post({mode:'tts',text:'Xin chào các bạn. Hôm nay chúng ta cùng học cách chỉnh sửa video.',voice:'Hải Đăng',gap:.35});
    assert.equal(cues.length,2);
    assert.ok(Math.abs(cues[1].start-cues[0].end-.35)<.001);
    const wav=Buffer.from(await (await fetch(base+audio.mediaUrl)).arrayBuffer());
    assert.equal(wav.toString('ascii',0,4),'RIFF');
    assert.equal(wav.readUInt32LE(24),48000);
    const asr=await post({mode:'asr',mediaId:audio.id,offset:0,length:audio.probe.duration,language:'vi'});
    assert.ok(asr.cues.some(c=>c.text.trim()&&c.end>c.start));
  }finally{
    cleanup();server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true});
  }
});
