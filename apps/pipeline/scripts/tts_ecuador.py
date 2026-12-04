import argparse
import asyncio
import os
import ssl
from datetime import timedelta
from pathlib import Path

import certifi
import edge_tts
import edge_tts.communicate as et_comm


def configure_ssl() -> None:
    ctx = ssl.create_default_context(cafile=certifi.where())
    extra_ca = os.environ.get("SSL_CERT_FILE") or os.environ.get("GIT_SSL_CAINFO")
    if extra_ca and os.path.exists(extra_ca):
        ctx.load_verify_locations(cafile=extra_ca)
    et_comm._SSL_CTX = ctx


def fmt_srt_time(td: timedelta) -> str:
    total_ms = max(0, int(td.total_seconds() * 1000))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    seconds, millis = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d},{millis:03d}"


def group_words_to_srt(words: list[tuple[int, int, str]], max_words: int = 4) -> str:
    if not words:
        return ""
    cues: list[str] = []
    idx = 1
    for i in range(0, len(words), max_words):
        chunk = words[i : i + max_words]
        start_us = chunk[0][0] / 10.0
        end_us = (chunk[-1][0] + chunk[-1][1]) / 10.0
        text = " ".join(w[2] for w in chunk).strip()
        if not text:
            continue
        start_s = fmt_srt_time(timedelta(microseconds=start_us))
        end_s = fmt_srt_time(timedelta(microseconds=end_us))
        cues.append(f"{idx}\n{start_s} --> {end_s}\n{text}\n")
        idx += 1
    return "\n".join(cues)


async def synthesize(text: str, voice: str, out_audio: Path, out_srt: Path) -> None:
    configure_ssl()
    communicate = edge_tts.Communicate(text=text, voice=voice, rate="+4%", boundary="WordBoundary")
    audio_bytes = bytearray()
    words: list[tuple[int, int, str]] = []

    async for chunk in communicate.stream():
        ctype = chunk.get("type")
        if ctype == "audio":
            data = chunk.get("data")
            if data:
                audio_bytes.extend(data)
        elif ctype in ("WordBoundary", "SentenceBoundary"):
            offset = int(chunk.get("offset", 0))
            duration = int(chunk.get("duration", 0))
            word_text = str(chunk.get("text", "")).strip()
            if word_text:
                words.append((offset, duration, word_text))

    if not audio_bytes:
        raise RuntimeError("edge-tts no devolvió bytes de audio")

    out_audio.parent.mkdir(parents=True, exist_ok=True)
    out_srt.parent.mkdir(parents=True, exist_ok=True)
    out_audio.write_bytes(bytes(audio_bytes))
    out_srt.write_text(group_words_to_srt(words, max_words=4), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Sintetiza voz neuronal de Ecuador y subtítulos SRT")
    parser.add_argument("--text-file", required=True, help="Ruta a archivo UTF-8 con el guion")
    parser.add_argument("--voice", default="es-EC-LuisNeural", help="Voz edge-tts")
    parser.add_argument("--out-audio", required=True, help="Archivo MP3 de salida")
    parser.add_argument("--out-srt", required=True, help="Archivo SRT de salida")
    args = parser.parse_args()

    text = Path(args.text_file).read_text(encoding="utf-8").strip()
    if not text:
        raise ValueError("El archivo de texto está vacío")

    asyncio.run(synthesize(text, args.voice, Path(args.out_audio), Path(args.out_srt)))
    print(f"TTS_OK audio={args.out_audio} srt={args.out_srt}")


if __name__ == "__main__":
    main()
