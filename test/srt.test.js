import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from '../server.js';
import {parseSrt,decodeSrt,cueClips,toSrt} from '../public/subtitles.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('SRT import: BOM, UTF-16, CRLF, multiple lines, markup, cursor offset, round trip',()=>{
  const s='\ufeff1\r\n00:00:01,250 --> 00:00:03,000\r\n<i>Xin chào</i>\r\nHello\r\n\r\n2\r\n00:00:03.5 --> 00:00:05.245\r\nTạm biệt!';
  const cues=parseSrt(decodeSrt(Buffer.from(s,'utf16le')));
  assert.equal(cues.length,2);assert.equal(cues[0].text,'Xin chào\nHello');assert.equal(cues[1].start,3.5);
  const exported=toSrt(cueClips(cues,10,Infinity,false));
  assert.equal(parseSrt(exported)[0].start,11.25);
  assert.equal(parseSrt(exported)[1].end,15.245);
  assert.throws(()=>parseSrt('1\n00:00:02,000 --> 00:00:01,000\nSai'),/mục 1/);
  assert.throws(()=>parseSrt(''),/trống/);
});
test('Offline translation preserves cues, timed voice leaves gaps silent and rejects duplicate starts',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'edit-srt-'));
  const {server,cleanup}=createServer({tempDir:dir,outputDir:dir});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port;
  async function post(body,status=200){
    const res=await fetch(base+'/api/speech',{method:'POST',body:JSON.stringify(body)});
    const result=await res.json();assert.equal(res.status,status,result.error);return result;
  }
  try{
    const cues=[{start:.25,end:1.1,text:'Xin chào các bạn.'},{start:2,end:4,text:'Hẹn gặp lại.'}];
    const translated=await post({mode:'translate',source:'vi',target:'en',cues});
    assert.equal(translated.cues.length,2);
    assert.notEqual(translated.cues[0].text,cues[0].text);
    assert.equal(translated.cues[1].start,2);
    const job={mode:'timed',voice:'Hải Đăng',cues};
    await post({...job,cues:[cues[0],cues[0]]},400);
    const {audio}=await post(job);
    const wav=Buffer.from(await (await fetch(base+audio.mediaUrl)).arrayBuffer());
    const pcm=wav.subarray(wav.indexOf('data')+8);
    assert.equal(pcm.length,48000*2*4);
    const samples=(a,b)=>pcm.subarray(Math.round(a*96000),Math.round(b*96000));
    assert.ok(samples(0,.25).every(n=>!n));
    assert.ok(samples(.25,1.1).some(Boolean));
    assert.ok(samples(1.1,2).every(n=>!n));
    assert.ok(samples(2,4).some(Boolean));
  }finally{
    cleanup();server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true});
  }
});
