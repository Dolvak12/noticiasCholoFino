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
import re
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


def try_relay_transcript(video_id: str) -> dict | None:
    relay_url = os.environ.get("YT_TRANSCRIPT_RELAY_URL", "").strip()
    if not relay_url:
        return None
    try:
        payload = json.dumps({"video_id": video_id}).encode("utf-8")
        req = urllib.request.Request(
            relay_url,
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        if data.get("ok") and isinstance(data.get("segments"), list):
            segs = [(float(s.get("start", 0.0)), str(s.get("text", ""))) for s in data["segments"]]
            res = build_result(str(data.get("engine") or "relay"), segs, data.get("durationSeconds"))
            return res if res["ok"] else None
    except Exception as exc:  # noqa: BLE001
        print(f"[relay] fallo: {type(exc).__name__}", file=sys.stderr)
    return None


def try_captions(video_id: str) -> dict | None:
    try:
        from youtube_transcript_api import YouTubeTranscriptApi

        proxy_url = (
            os.environ.get("YT_TRANSCRIPT_PROXY", "").strip()
            or os.environ.get("YTDLP_PROXY", "").strip()
        )
        if proxy_url:
            try:
                from youtube_transcript_api.proxies import GenericProxyConfig

                api = YouTubeTranscriptApi(proxy_config=GenericProxyConfig(http_url=proxy_url, https_url=proxy_url))
            except Exception:  # noqa: BLE001
                api = YouTubeTranscriptApi()
        else:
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


def _vtt_ts_to_seconds(ts: str) -> float:
    parts = ts.strip().replace(",", ".").split(":")
    try:
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
        if len(parts) == 2:
            return int(parts[0]) * 60 + float(parts[1])
    except ValueError:
        return 0.0
    return 0.0


def parse_vtt_segments(vtt_text: str) -> list[tuple[float, str]]:
    segments: list[tuple[float, str]] = []
    cur_start: float | None = None
    cur_lines: list[str] = []
    last_text = ""
    ts_re = re.compile(r"^(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+")

    def flush() -> None:
        nonlocal last_text
        if cur_start is None or not cur_lines:
            return
        raw = " ".join(cur_lines)
        cleaned = re.sub(r"<[^>]+>", "", raw)
        cleaned = " ".join(cleaned.split()).strip()
        if cleaned and cleaned != last_text:
            segments.append((cur_start, cleaned))
            last_text = cleaned

    for raw_line in vtt_text.splitlines():
        line = raw_line.strip()
        if not line:
            flush()
            cur_start = None
            cur_lines = []
            continue
        if line.startswith(("WEBVTT", "Kind:", "Language:", "NOTE")):
            continue
        if ts_re.match(line):
            flush()
            cur_start = _vtt_ts_to_seconds(line.split("-->")[0])
            cur_lines = []
            continue
        if line.isdigit() and cur_start is None:
            continue
        if cur_start is not None:
            cur_lines.append(line)
    flush()
    return segments


def _ytdlp_base_args(client_profile: str | None) -> list[str]:
    args: list[str] = []
    cookies = os.environ.get("YTDLP_COOKIES", "").strip()
    if cookies and Path(cookies).exists():
        args += ["--cookies", cookies]
    proxy = os.environ.get("YTDLP_PROXY", "").strip()
    if proxy:
        args += ["--proxy", proxy]
    po_token = os.environ.get("YTDLP_PO_TOKEN", "").strip()
    extractor_parts: list[str] = []
    if client_profile:
        extractor_parts.append(f"player_client={client_profile}")
    if po_token:
        extractor_parts.append(f"po_token={po_token}")
    if extractor_parts:
        args += ["--extractor-args", f"youtube:{';'.join(extractor_parts)}"]
    extra = os.environ.get("YTDLP_EXTRA_ARGS", "").strip()
    if extra:
        args += shlex.split(extra)
    return args


def try_ytdlp_subtitles(video_id: str, workdir: Path) -> dict | None:
    if not shutil.which("yt-dlp"):
        return None
    sub_dir = workdir / "subs"
    sub_dir.mkdir(parents=True, exist_ok=True)
    url = f"https://www.youtube.com/watch?v={video_id}"
    for profile in ("android_vr", "tv", "ios", "mweb"):
        for old in sub_dir.glob("*"):
            old.unlink(missing_ok=True)
        cmd = [
            "yt-dlp",
            "--no-playlist",
            "--no-progress",
            "--skip-download",
            "--write-auto-subs",
            "--write-subs",
            "--sub-langs",
            "es.*,es",
            "--sub-format",
            "vtt",
            "-o",
            str(sub_dir / "cap.%(ext)s"),
            *_ytdlp_base_args(profile),
            url,
        ]
        try:
            subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        except Exception:  # noqa: BLE001
            continue
        vtts = sorted(sub_dir.glob("*.vtt"))
        if vtts:
            raw_vtt = vtts[0].read_text(encoding="utf-8", errors="ignore")
            segs = parse_vtt_segments(raw_vtt)
            res = build_result(f"ytdlp-subs-{profile}", segs)
            if res["ok"]:
                return res
    return None


def download_audio(video_id: str, workdir: Path) -> tuple[Path | None, str | None]:
    if not shutil.which("yt-dlp"):
        return None, "yt-dlp-no-instalado"
    url = f"https://www.youtube.com/watch?v={video_id}"
    last_err = "blocked"
    for profile in ("android_vr", "tv", "ios", "mweb", None):
        for old in workdir.glob("src.*"):
            old.unlink(missing_ok=True)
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
            *_ytdlp_base_args(profile),
            url,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
        files = [p for p in workdir.glob("src.*") if p.is_file()]
        if proc.returncode == 0 and files:
            small = workdir / "audio.ogg"
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", str(files[0]), "-ac", "1", "-ar", "16000",
                 "-c:a", "libopus", "-b:a", "24k", str(small)],
                check=True,
                timeout=600,
            )
            return small, None
        err = (proc.stderr or proc.stdout or "")[-400:]
        low = err.lower()
        if "is_live" in low or "live event" in low or "premieres" in low:
            return None, "live"
        if "does not pass filter" in low:
            return None, "skipped-filter"
        if "sign in to confirm" in low or "not a bot" in low or "http error 429" in low or "403" in low:
            last_err = "blocked"
        else:
            last_err = f"yt-dlp-fallo: {err.strip()[:200]}"
    return None, last_err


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
        res = try_relay_transcript(args.video_id) or try_captions(args.video_id)
        if res:
            print(json.dumps(res, ensure_ascii=False))
            return

    workdir = Path(tempfile.mkdtemp(prefix="yt-"))
    try:
        if not args.skip_captions:
            vtt_res = try_ytdlp_subtitles(args.video_id, workdir)
            if vtt_res:
                print(json.dumps(vtt_res, ensure_ascii=False))
                return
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
