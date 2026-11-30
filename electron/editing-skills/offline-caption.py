"""Local, timestamped audio transcription. Model downloads are disabled."""
import json
import os
import sys
import wave

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
import numpy as np
from faster_whisper import WhisperModel

source, name, language = sys.argv[1:4]
with wave.open(source, "rb") as wav:
    samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768
model = WhisperModel(name, device="cpu", compute_type="int8", local_files_only=True)
segments, info = model.transcribe(
    samples, language=None if language == "auto" else language,
    initial_prompt="以下是简体中文对白，请使用简体中文转写。" if language == "zh" else None,
    word_timestamps=True, vad_filter=True,
)
words = [
    {"word": word.word, "start": word.start, "end": word.end, "probability": word.probability}
    for segment in segments for word in segment.words or []
]
print(json.dumps({"language": info.language, "words": words}, ensure_ascii=False, allow_nan=False))
