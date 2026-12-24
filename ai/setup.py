import json, pathlib, traceback
from concurrent.futures import ThreadPoolExecutor
root = pathlib.Path(__file__).resolve().parent

def speech():
    from vieneu import Vieneu
    engine = Vieneu(mode='v3turbo', backend='onnx', device='cpu', precision='int8')
    (root/'voices.json').write_text(json.dumps(engine.list_preset_voices(), ensure_ascii=False), encoding='utf8')
    print('TTS ready',len(engine.list_preset_voices()),flush=True)

def subtitles():
    from faster_whisper import WhisperModel
    WhisperModel('base',device='cpu',compute_type='int8',download_root=str(root/'whisper'))
    print('Whisper ready',flush=True)

if __name__=='__main__':
    with ThreadPoolExecutor(2) as pool:
        tasks=[pool.submit(f) for f in (speech, subtitles)]
        for task in tasks:
            try: task.result()
            except Exception: traceback.print_exc()
    if any(t.exception() for t in tasks): raise SystemExit(1)
