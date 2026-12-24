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

def speak(job, target):
    import numpy as np
    import soundfile as sf
    from vieneu import Vieneu
    engine = Vieneu(mode='v3turbo', backend='onnx', device='cpu', precision='int8')
    if job['voice'] not in dict(engine.list_preset_voices()).values():
        raise ValueError('Giọng không có trong bộ giọng VieNeu.')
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
    segments, _ = engine.transcribe(str(source), language=job['language'], beam_size=3,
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
    return cues

if __name__ == '__main__':
    payload = json.load(sys.stdin)
    path = Path(sys.argv[1])
    cues = speak(payload, path) if payload['mode']=='tts' else transcribe(payload, path)
    Path(sys.argv[2]).write_text(json.dumps(cues, ensure_ascii=False), encoding='utf8')

