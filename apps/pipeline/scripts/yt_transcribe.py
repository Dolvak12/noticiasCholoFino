"""Transcripción en cascada para noticieros de YouTube (Cholofino v7).

Orden (se detiene en el primero que funcione):
  1. Subtítulos de YouTube (youtube-transcript-api)          -> rápido, pero casi nunca existen en videos recién subidos.
  2. Audio con yt-dlp + Groq Whisper (whisper-large-v3-turbo) -> segundos por cada 10 min de audio. Necesita GROQ_API_KEY.
  3. Audio con yt-dlp + faster-whisper local (CPU, int8)       -> sin cuota, más lento. Necesita `pip install faster-whisper`.

Puenteo de bloqueo de IP: si YouTube bloquea al VPS, define YTDLP_COOKIES (archivo cookies.txt exportado)
y/o YTDLP_PROXY (proxy residencial). Sin eso, el error se reporta como `blocked` para que el vigía alerte.

Salida (stdout, JSON): {ok, engine, count, segments:[{start,time,text}], fullText, durationSeconds?, error?}
"""

import argparse
import json
import mimetypes
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import uuid
from pathlib import Path

GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
GROQ_MAX_BYTES = 24 * 1024 * 1024
MAX_DURATION_SECONDS = int(os.environ.get("YT_MAX_DURATION_SECONDS", "5400"))


def fmt_time(sec: float) -> str:
    total = max(0, int(sec))
    return f"{total // 60:02d}:{total % 60:02d}"


def build_result(engine: str, raw_segments: list[tuple[float, str]], duration: float | None = None) -> dict:
    segments = []
    lines = []
    for start, text in raw_segments:
        text = " ".join(str(text).split())
        if not text:
            continue
        segments.append({"start": int(start), "time": fmt_time(start), "text": text})
        lines.append(f"[{fmt_time(start)}] {text}")
    out = {
        "ok": len(segments) >= 4,
        "engine": engine,
        "count": len(segments),
        "segments": segments,
        "fullText": "\n".join(lines),
    }
    if duration:
        out["durationSeconds"] = int(duration)
    if not out["ok"]:
        out["error"] = "transcripcion-vacia"
    return out


def try_captions(video_id: str) -> dict | None:
    try:
        from youtube_transcript_api import YouTubeTranscriptApi

        api = YouTubeTranscriptApi()
        transcript = api.fetch(video_id, languages=["es", "es-419", "es-ES", "es-US"])
        res = build_result(
            "youtube-captions",
            [(float(getattr(i, "start", 0.0)), str(getattr(i, "text", ""))) for i in transcript],
        )
        return res if res["ok"] else None
    except Exception as exc:  # noqa: BLE001 - cualquier fallo pasa al siguiente motor
        print(f"[captions] sin subtitulos: {type(exc).__name__}", file=sys.stderr)
        return None


def download_audio(video_id: str, workdir: Path) -> tuple[Path | None, str | None]:
    if not shutil.which("yt-dlp"):
        return None, "yt-dlp-no-instalado"
    out_tpl = str(workdir / "src.%(ext)s")
    cmd = [
        "yt-dlp",
        "--no-playlist",
        "--no-progress",
        "-f",
        "bestaudio[ext=m4a]/bestaudio/best",
        "--match-filter",
        f"!is_live & duration < {MAX_DURATION_SECONDS}",
        "-o",
        out_tpl,
    ]
    cookies = os.environ.get("YTDLP_COOKIES", "").strip()
    if cookies and Path(cookies).exists():
        cmd += ["--cookies", cookies]
    proxy = os.environ.get("YTDLP_PROXY", "").strip()
    if proxy:
        cmd += ["--proxy", proxy]
    # Ej.: YTDLP_EXTRA_ARGS="--js-runtimes node" si la versión de yt-dlp pide un runtime JS.
    cmd += shlex.split(os.environ.get("YTDLP_EXTRA_ARGS", ""))
    cmd.append(f"https://www.youtube.com/watch?v={video_id}")
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
    files = [p for p in workdir.glob("src.*") if p.is_file()]
    if proc.returncode != 0 or not files:
        err = (proc.stderr or proc.stdout or "")[-400:]
        low = err.lower()
        if "sign in to confirm" in low or "not a bot" in low or "http error 429" in low or "403" in low:
            return None, "blocked"
        if "is_live" in low or "live event" in low or "premieres" in low:
            return None, "live"
        if "does not pass filter" in low:
            return None, "skipped-filter"
        return None, f"yt-dlp-fallo: {err.strip()[:200]}"
    # Mono 16 kHz Opus 24 kbps: ~11 MB por hora, ideal para Whisper.
    small = workdir / "audio.ogg"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(files[0]), "-ac", "1", "-ar", "16000",
         "-c:a", "libopus", "-b:a", "24k", str(small)],
        check=True,
        timeout=600,
    )
    return small, None


def probe_duration(path: Path) -> float:
    try:
        raw = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of",
             "default=noprint_wrappers=1:nokey=1", str(path)],
            capture_output=True, text=True, timeout=60,
        ).stdout.strip()
        return float(raw)
    except Exception:  # noqa: BLE001
        return 0.0


def split_audio(path: Path, workdir: Path, chunk_seconds: int = 1200) -> list[tuple[Path, float]]:
    if path.stat().st_size <= GROQ_MAX_BYTES:
        return [(path, 0.0)]
    pattern = str(workdir / "chunk_%03d.ogg")
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(path), "-f", "segment", "-segment_time",
         str(chunk_seconds), "-c", "copy", pattern],
        check=True,
        timeout=600,
    )
    chunks = sorted(workdir.glob("chunk_*.ogg"))
    return [(c, i * float(chunk_seconds)) for i, c in enumerate(chunks)]


def groq_transcribe_file(path: Path, api_key: str, model: str) -> list[tuple[float, str]]:
    boundary = uuid.uuid4().hex
    fields = {"model": model, "language": "es", "response_format": "verbose_json", "temperature": "0"}
    body = bytearray()
    for key, value in fields.items():
        body += f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n".encode()
    mime = mimetypes.guess_type(path.name)[0] or "audio/ogg"
    body += (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{path.name}\"\r\n"
        f"Content-Type: {mime}\r\n\r\n"
    ).encode()
    body += path.read_bytes()
    body += f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(
        GROQ_URL,
        data=bytes(body),
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
    )
    with urllib.request.urlopen(req, timeout=600) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return [(float(s.get("start", 0.0)), str(s.get("text", ""))) for s in data.get("segments", [])]


def try_groq(audio: Path, workdir: Path) -> dict | None:
    api_key = os.environ.get("GROQ_API_KEY", "").strip()
    if not api_key:
        return None
    model = os.environ.get("GROQ_WHISPER_MODEL", "whisper-large-v3-turbo")
    try:
        segs: list[tuple[float, str]] = []
        for chunk, offset in split_audio(audio, workdir):
            segs += [(start + offset, text) for start, text in groq_transcribe_file(chunk, api_key, model)]
        res = build_result(f"groq-{model}", segs, probe_duration(audio))
        return res if res["ok"] else None
    except urllib.error.HTTPError as exc:
        print(f"[groq] HTTP {exc.code}: {exc.read()[:200]!r}", file=sys.stderr)
    except Exception as exc:  # noqa: BLE001
        print(f"[groq] fallo: {exc}", file=sys.stderr)
    return None


def try_local_whisper(audio: Path) -> dict | None:
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        return None
    try:
        model = WhisperModel(os.environ.get("WHISPER_LOCAL_MODEL", "small"), device="cpu", compute_type="int8")
        segments, info = model.transcribe(str(audio), language="es", vad_filter=True, beam_size=1)
        res = build_result("faster-whisper-local", [(s.start, s.text) for s in segments], getattr(info, "duration", None))
        return res if res["ok"] else None
    except Exception as exc:  # noqa: BLE001
        print(f"[whisper-local] fallo: {exc}", file=sys.stderr)
        return None


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Transcripción en cascada de un video de YouTube.")
    parser.add_argument("--video-id", required=True)
    parser.add_argument("--skip-captions", action="store_true")
    args = parser.parse_args()

    if not args.skip_captions:
        res = try_captions(args.video_id)
        if res:
            print(json.dumps(res, ensure_ascii=False))
            return

    workdir = Path(tempfile.mkdtemp(prefix="yt-"))
    try:
        audio, err = download_audio(args.video_id, workdir)
        if not audio:
            print(json.dumps({"ok": False, "engine": "none", "count": 0, "segments": [], "fullText": "", "error": err}))
            return
        res = try_groq(audio, workdir) or try_local_whisper(audio)
        if res:
            print(json.dumps(res, ensure_ascii=False))
            return
        print(json.dumps({"ok": False, "engine": "none", "count": 0, "segments": [], "fullText": "",
                          "error": "sin-motor-de-transcripcion (falta GROQ_API_KEY o faster-whisper)"}))
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


if __name__ == "__main__":
    main()
