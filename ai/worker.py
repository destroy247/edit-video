"""Local voice and caption jobs. Only server-selected paths are passed to this process."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent

def phrases(script, gap):
    # Keep commas for prosody. Blank lines and explicit breaks start a new utterance.
    for paragraph in script.strip().splitlines():
        for part in re.split(r'(?<=[.!?…])\s+', paragraph.strip()):
            while len(part) > 105:
                at = max(part.rfind(mark, 35, 105) for mark in (',', ';', ':'))
                if at < 0:
                    at = part.rfind(' ', 35, 105)
                if at < 0:
                    at = 104
                yield part[:at+1].strip(), gap * .45
                part = part[at+1:].strip()
            if part and any(c.isalnum() for c in part):
                yield part, gap * (1.45 if part.endswith(('…', '...')) else 1)


def translate(job):
    import ctranslate2
    import sentencepiece as spm
    folder = ROOT/'translation'
    sp = spm.SentencePieceProcessor(model_proto=(folder/'sentencepiece.bpe.model').read_bytes())
    translator = ctranslate2.Translator(str(folder), device='cpu', compute_type='int8', intra_threads=4)
    inputs = [['__'+job['source']+'__', *sp.encode(' '.join(c['text'].split()), out_type=str), '</s>'] for c in job['cues']]
    if any(len(tokens)>500 for tokens in inputs):
        raise ValueError('Có dòng phụ đề quá dài. Hãy chia nhỏ trước khi dịch.')
    prefix = '__'+job['target']+'__'
    result = translator.translate_batch(inputs, target_prefix=[[prefix] for _ in inputs],
                                        max_batch_size=8, beam_size=4, max_input_length=512, max_decoding_length=512)
    for cue, item in zip(job['cues'],result):
        tokens = item.hypotheses[0]
        cue['text'] = sp.decode(tokens[1:] if tokens and tokens[0]==prefix else tokens).strip()
        if not cue['text']:
            raise ValueError('Không dịch được một dòng phụ đề. Hãy kiểm tra lại ngôn ngữ nguồn.')
    return job['cues']

def fit_audio(samples, budget, rate, index):
    import numpy as np
    import subprocess
    if len(samples)<=budget:
        return samples
    ratio=len(samples)/budget
    if ratio>3:
        raise ValueError(f'Mục {index} quá ngắn cho lời đọc. Hãy rút gọn câu hoặc kéo dài thời gian.')
    # A chain of small tempo changes preserves pitch. FFmpeg can round by several samples.
    factor=ratio**.5
    proc=subprocess.run([str(ROOT.parent/'bin'/'ffmpeg.exe'),'-v','error','-f','f32le','-ar',str(rate),
                         '-ac','1','-i','pipe:0','-af',f'atempo={factor},atempo={factor}','-f','f32le','pipe:1'],
                        input=samples.tobytes(),stdout=subprocess.PIPE,check=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    result=np.frombuffer(proc.stdout,dtype='<f4')
    if not len(result):
        raise ValueError(f'Không thể căn thời gian mục {index}.')
    if len(result)>budget:
        from scipy.signal import resample
        result=resample(result,budget)
    return result

def timed_voice(job, target, engine):
    import numpy as np
    import soundfile as sf
    rate=engine.sample_rate
    cues=job['cues']
    with sf.SoundFile(str(target),mode='w',samplerate=rate,channels=1,subtype='PCM_16') as audio:
        for index,c in enumerate(cues):
            start=round(c['start']*rate)
            end=round(min(c['end'],cues[index+1]['start'] if index+1<len(cues) else c['end'])*rate)
            phrases_in_cue=list(phrases(' '.join(c['text'].split()),0))
            if not phrases_in_cue:
                continue
            pieces=[np.asarray(engine.infer(text,voice=job['voice']),dtype='float32').reshape(-1)
                    for text,_ in phrases_in_cue]
            samples=np.concatenate(pieces)
            if not samples.size or not np.isfinite(samples).all():
                raise ValueError(f'Lỗi giọng đọc tại mục {index+1}.')
            data=fit_audio(samples,end-start,rate,index+1)
            audio.seek(start)
            audio.write(data)
        if not audio.tell():
            raise ValueError('Không có nội dung để đọc.')
        last=round(cues[-1]['end']*rate)
        if audio.tell()<last:
            audio.seek(last-1)
            audio.write(np.zeros(1,dtype='float32'))
    return cues


def speak(job, target):
    import numpy as np
    import soundfile as sf
    from vieneu import Vieneu
    engine = Vieneu(mode='v3turbo', backend='onnx', device='cpu', precision='int8')
    if job['voice'] not in dict(engine.list_preset_voices()).values():
        raise ValueError('Giọng không có trong bộ giọng VieNeu.')
    if job['mode']=='timed':
        return timed_voice(job,target,engine)
    cues = []
    rate = engine.sample_rate
    with sf.SoundFile(str(target), mode='w', samplerate=rate, channels=1, subtype='PCM_16') as audio:
        silence = 0
        for sentence, gap in phrases(job['text'], job['gap']):
            if silence:
                audio.write(np.zeros(round(silence*rate), dtype='float32'))
            samples = np.asarray(engine.infer(sentence, voice=job['voice']), dtype='float32').reshape(-1)
            if not samples.size or not np.isfinite(samples).all():
                raise ValueError('Không tạo được lời đọc.')
            start = audio.tell()/rate
            audio.write(samples)
            cues.append(dict(start=start, end=audio.tell()/rate, text=sentence))
            silence = gap
    if not cues:
        raise ValueError('Hãy nhập ít nhất một câu có chữ hoặc số.')
    return cues

def transcribe(job, source):
    from faster_whisper import WhisperModel
    engine = WhisperModel('base', device='cpu', compute_type='int8', cpu_threads=4,
                          download_root=str(ROOT/'whisper'), local_files_only=True)
    segments, info = engine.transcribe(str(source), language=job['language'], beam_size=3,
                                     vad_filter=True, word_timestamps=True, condition_on_previous_text=False)
    cues = []
    for seg in segments:
        words = []
        for w in seg.words or []:
            if words and (w.end-words[0].start>4.5 or len(''.join(x.word for x in words)+w.word)>66 or w.start-words[-1].end>.65):
                cues.append(dict(start=words[0].start, end=words[-1].end, text=''.join(x.word for x in words).strip()))
                words=[]
            words.append(w)
        if words:
            cues.append(dict(start=words[0].start, end=words[-1].end, text=''.join(x.word for x in words).strip()))
        elif seg.text.strip():
            cues.append(dict(start=seg.start, end=seg.end, text=seg.text.strip()))
    for cue in cues:
        cue['language'] = info.language
    return cues

if __name__ == '__main__':
    payload = json.load(sys.stdin)
    path = Path(sys.argv[1])
    if payload['mode']=='translate':
        cues=translate(payload)
    elif payload['mode']=='asr':
        cues=transcribe(payload,path)
    else:
        cues=speak(payload,path)
    Path(sys.argv[2]).write_text(json.dumps(cues, ensure_ascii=False), encoding='utf8')


