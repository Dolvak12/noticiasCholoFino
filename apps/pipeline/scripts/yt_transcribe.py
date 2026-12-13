"""Transcripción en cascada para noticieros de YouTube (Cholofino v7).

Orden (se detiene en el primero que funcione):
  1. Relay local/residencial open source (YT_TRANSCRIPT_RELAY_URL + yt_relay_server.py)
  2. Subtítulos de YouTube (youtube-transcript-api)          -> rápido, pero casi nunca existen en videos recién subidos.
  3. API oficial nativa de Gemini sobre URL pública de YouTube (`file_uri`) -> inmune a bloqueos de IP nube/VPS.
  4. Audio con yt-dlp + Groq Whisper (whisper-large-v3-turbo) o `faster-whisper` local (CPU, int8) + subtítulos `yt-dlp`.

Puenteo opcional en VPS: define `YT_TRANSCRIPT_RELAY_URL` (apuntando a `yt_relay_server.py` en PC/Raspberry/Tailscale),
`YTDLP_COOKIES`, `YTDLP_PROXY` o simplemente `GEMINI_API_KEY` para la ruta nativa libre de bloqueo IP.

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
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
GROQ_MAX_BYTES = 24 * 1024 * 1024
MAX_DURATION_SECONDS = int(os.environ.get("YT_MAX_DURATION_SECONDS", "5400"))
GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
DEFAULT_GEMINI_YT_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-flash-lite-latest",
)
GEMINI_WINDOW_SECONDS = max(180, int(os.environ.get("YT_GEMINI_WINDOW_SECONDS", "720")))
GEMINI_MAX_WINDOWS = max(1, min(8, int(os.environ.get("YT_GEMINI_MAX_WINDOWS", "5"))))
GEMINI_VIDEO_FPS = float(os.environ.get("YT_GEMINI_VIDEO_FPS", "0.25"))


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
        "ok": len(segments) >= 4 or (len(segments) >= 1 and sum(len(s["text"]) for s in segments) >= 100),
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
        headers = {"Content-Type": "application/json"}
        relay_token = os.environ.get("YT_RELAY_TOKEN", "").strip()
        if relay_token:
            headers["Authorization"] = f"Bearer {relay_token}"
        req = urllib.request.Request(
            relay_url,
            data=payload,
            method="POST",
            headers=headers,
        )
        with urllib.request.urlopen(req, timeout=180) as resp:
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


def parse_gemini_timestamped_lines(raw_text: str, window_start_sec: float = 0.0) -> list[tuple[float, str]]:
    """Parsea líneas [MM:SS] o [HH:MM:SS] devueltas por Gemini ajustando offsets relativos."""
    line_re = re.compile(r"^\[?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\]?\s*[-:–—]?\s*(.+)$")
    parsed: list[tuple[float, str]] = []
    for raw_line in str(raw_text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        m = line_re.match(line)
        if not m:
            continue
        h_raw, m_raw, s_raw, body = m.groups()
        hours = int(h_raw) if h_raw is not None else 0
        minutes = int(m_raw)
        seconds = int(s_raw)
        ts = float(hours * 3600 + minutes * 60 + seconds)
        clean_body = " ".join(body.split()).strip()
        if not clean_body or clean_body.upper().startswith("SIN_AUDIO"):
            continue
        if re.fullmatch(r"\d+(?:[.,]\d+)?", clean_body):
            continue
        if len(re.sub(r"[^A-Za-zÀ-ÿ0-9]", "", clean_body)) < 4:
            continue
        parsed.append((ts, clean_body))

    if not parsed:
        return []

    if window_start_sec >= 60.0 and all(ts < window_start_sec - 15.0 for ts, _ in parsed):
        parsed = [(ts + window_start_sec, text) for ts, text in parsed]

    deduped: list[tuple[float, str]] = []
    last_text = ""
    for ts, text in parsed:
        if text == last_text:
            continue
        deduped.append((ts, text))
        last_text = text
    return deduped


def _call_gemini_youtube_window(
    video_id: str,
    api_key: str,
    start_sec: int,
    end_sec: int,
    models: list[str],
) -> tuple[str | None, str | None, bool]:
    payload = {
        "contents": [
            {
                "parts": [
                    {
                        "file_data": {"file_uri": f"https://www.youtube.com/watch?v={video_id}"},
                        "video_metadata": {
                            "start_offset": f"{start_sec}s",
                            "end_offset": f"{end_sec}s",
                            "fps": GEMINI_VIDEO_FPS,
                        },
                    },
                    {
                        "text": (
                            "Transcribe en espanol las noticias habladas en este fragmento usando marcas de tiempo "
                            "[MM:SS] absolutas del video al inicio de cada frase. Omite cortinillas musicales, "
                            "promociones o cifras sueltas en pantalla sin locucion. Devuelve SOLO lineas "
                            "[MM:SS] texto hablado exacto. Si no hay locucion o excede el video, responde SIN_AUDIO."
                        )
                    },
                ]
            }
        ],
        "generationConfig": {"temperature": 0.0, "maxOutputTokens": 4096},
    }
    raw_body = json.dumps(payload).encode("utf-8")

    for model in models:
        url = f"{GEMINI_API_BASE}/{model}:generateContent?key={api_key}"
        for attempt in range(2):
            req = urllib.request.Request(
                url,
                data=raw_body,
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            try:
                with urllib.request.urlopen(req, timeout=120) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                candidates = data.get("candidates") or []
                parts = candidates[0].get("content", {}).get("parts", []) if candidates else []
                text = "\n".join(str(p.get("text", "")) for p in parts if isinstance(p, dict) and p.get("text"))
                return text.strip() or None, model, False
            except urllib.error.HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="ignore")[:300]
                if exc.code == 400 and start_sec > 0 and (
                    "empty, corrupted, or malformed" in err_body.lower()
                    or "invalid_argument" in err_body.lower()
                ):
                    return None, model, True
                if exc.code in (429, 503) and attempt == 0:
                    time.sleep(2.5)
                    continue
                print(f"[gemini-yt] {model} HTTP {exc.code}", file=sys.stderr)
                break
            except Exception as exc:  # noqa: BLE001
                print(f"[gemini-yt] {model} fallo: {type(exc).__name__}", file=sys.stderr)
                break
    return None, None, False


def try_gemini_youtube(video_id: str) -> dict | None:
    if os.environ.get("YT_DISABLE_GEMINI_NATIVE", "").strip().lower() == "true":
        return None
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None

    env_models = os.environ.get("YT_GEMINI_MODELS", "").strip()
    models = (
        [m.strip() for m in env_models.split(",") if m.strip()]
        if env_models
        else list(DEFAULT_GEMINI_YT_MODELS)
    )

    all_segments: list[tuple[float, str]] = []
    used_model: str | None = None
    last_global_text = ""

    for w in range(GEMINI_MAX_WINDOWS):
        start_sec = w * GEMINI_WINDOW_SECONDS
        end_sec = start_sec + GEMINI_WINDOW_SECONDS
        raw_text, model_ok, is_eof = _call_gemini_youtube_window(
            video_id, api_key, start_sec, end_sec, models
        )
        if is_eof:
            break
        if not raw_text:
            if w == 0:
                return None
            break
        if "SIN_AUDIO" in raw_text.upper() and len(raw_text.splitlines()) <= 2:
            if w == 0:
                return None
            break

        if model_ok:
            used_model = model_ok
        parsed = parse_gemini_timestamped_lines(raw_text, float(start_sec))
        if not parsed:
            if w == 0:
                return None
            break

        for ts, txt in parsed:
            if txt == last_global_text:
                continue
            all_segments.append((ts, txt))
            last_global_text = txt

        max_window_ts = max(ts for ts, _ in parsed)
        if max_window_ts < float(end_sec - 45):
            break

    if not all_segments:
        return None
    max_ts = max(ts for ts, _ in all_segments)
    res = build_result(f"gemini-native-{used_model or models[0]}", all_segments, max_ts)
    return res if res["ok"] else None


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Transcripción en cascada de un video de YouTube.")
    parser.add_argument("--video-id", required=True)
    parser.add_argument("--skip-captions", action="store_true")
    parser.add_argument("--skip-gemini", action="store_true")
    args = parser.parse_args()

    if not args.skip_captions:
        res = try_relay_transcript(args.video_id) or try_captions(args.video_id)
        if res:
            print(json.dumps(res, ensure_ascii=False))
            return

    if not args.skip_gemini:
        gemini_res = try_gemini_youtube(args.video_id)
        if gemini_res:
            print(json.dumps(gemini_res, ensure_ascii=False))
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
