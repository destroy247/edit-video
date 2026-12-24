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

def translation():
    from huggingface_hub import snapshot_download
    import hashlib
    dest = root/'translation'
    snapshot_download('mydubber-org/m2m100-418M-ct2-int8', local_dir=dest,
                      allow_patterns=['model.bin','*.json','sentencepiece.bpe.model','*.txt','LICENSE*'])
    with (dest/'model.bin').open('rb') as binary:
        if hashlib.file_digest(binary,'sha256').hexdigest() != '590e9c7e229e84de8affe7b15487660a286d3d76e44a4ca10e33099b198d9a76':
            raise ValueError('Sai mã kiểm tra mô hình dịch.')
    print('M2M100 ready',flush=True)


if __name__=='__main__':
    with ThreadPoolExecutor(2) as pool:
        tasks=[pool.submit(f) for f in (speech, subtitles, translation)]
        for task in tasks:
            try: task.result()
            except Exception: traceback.print_exc()
    if any(t.exception() for t in tasks): raise SystemExit(1)

