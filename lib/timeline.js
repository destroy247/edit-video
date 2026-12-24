// Canvas supplies the composited frames. Audio is trimmed from the original uploads.
export function timelineArgs(body, media, output) {
  const {fps, width, height, frames, audio = [], sharp = 0} = body;
  const size = Math.min(width,height);
  if (![720,1080,2160].includes(size) || ![size,size*16/9].includes(Math.max(width,height))
      || ![24,30,60].includes(fps) || !Number.isSafeInteger(frames) || frames < 1
      || !Array.isArray(audio) || audio.length > 96 || !Number.isFinite(sharp) || sharp<0 || sharp>100)
    throw Error('Thông số xuất không hợp lệ hoặc quá 96 đoạn âm thanh.');
  const args = ['-v','error','-f','image2pipe','-framerate',String(fps),'-c:v','mjpeg','-i','pipe:0'];
  const mix = [];
  for (const [i,clip] of audio.entries()) {
    const {id,start,length,offset,volume} = clip;
    const source = media.get(id);
    if (!source?.probe.hasAudio || ![start,length,offset,volume].every(n=>Number.isFinite(n)&&n>=0)
        || volume>1 || length<=0 || start>=frames/fps) throw Error('Đoạn âm thanh không hợp lệ.');
    args.push('-ss',String(offset),'-t',String(length),'-i',source.filePath);
    mix.push(`[${i+1}:a]asetpts=PTS-STARTPTS,volume=${volume},adelay=${Math.round(start*1000)}:all=1[a${i}]`);
  }
  if (mix.length) {
    const inputs = mix.map((_,i)=>`[a${i}]`).join('');
    args.push('-filter_complex',mix.join(';')+';'+inputs+`amix=inputs=${mix.length}:normalize=0,alimiter=limit=0.97:latency=1[a]`,
      '-map','[a]','-c:a','aac','-b:a','192k');
  }
  args.push('-map','0:v','-vf',`scale=${width}:${height},format=yuv420p`+(sharp?',unsharp=5:5:'+sharp/50+':5:5:0':''),
    '-c:v','libopenh264','-b:v',Math.ceil(size*size/120000 * fps/30+2)+'M',
    '-t',String(frames/fps),'-movflags','+faststart','-progress','pipe:1','-nostats','-y',output);
  return args;
}
