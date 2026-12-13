"""Servidor HTTP open source de relay para transcripción de YouTube desde IP residencial.

Permite correr en una PC local, Raspberry Pi o nodo residencial con Tailscale/Cloudflare Tunnel
exponiendo las rutas `GET /health` y `POST /transcribe`, y configurando en Oracle VPS:
  YT_TRANSCRIPT_RELAY_URL=https://tu-tunel-o-tailscale/transcribe
  YT_RELAY_TOKEN=<secreto-opcional>

Usa exclusivamente la cascada open source local de `yt_transcribe.py` (`youtube-transcript-api`,
`yt-dlp`, `GROQ_API_KEY` o `faster-whisper`) para evitar cualquier bloqueo de IP de nube en Oracle.
"""

import argparse
import hmac
import json
import os
import re
import shutil
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import yt_transcribe  # noqa: E402

VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


def validate_video_id(raw: str) -> str | None:
    """Valida que video_id cumpla exactamente con los 11 caracteres estándar de YouTube."""
    cleaned = str(raw or "").strip()
    return cleaned if VIDEO_ID_RE.fullmatch(cleaned) else None


def transcribe_open_source_local(video_id: str) -> dict:
    """Ejecuta la cascada open source local sin relay recursivo y sin requerir Gemini."""
    res = yt_transcribe.try_captions(video_id)
    if res:
        return res

    workdir = Path(tempfile.mkdtemp(prefix="yt-relay-"))
    try:
        vtt_res = yt_transcribe.try_ytdlp_subtitles(video_id, workdir)
        if vtt_res:
            return vtt_res
        audio, err = yt_transcribe.download_audio(video_id, workdir)
        if not audio:
            return {"ok": False, "engine": "none", "count": 0, "segments": [], "fullText": "", "error": err}
        res = yt_transcribe.try_groq(audio, workdir) or yt_transcribe.try_local_whisper(audio)
        if res:
            return res
        return {
            "ok": False,
            "engine": "none",
            "count": 0,
            "segments": [],
            "fullText": "",
            "error": "sin-motor-de-transcripcion",
        }
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


class RelayHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return

    def _send_json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send_json(200, {"ok": True, "service": "cholofino-yt-relay"})
            return
        self._send_json(404, {"ok": False, "error": "not-found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/transcribe":
            self._send_json(404, {"ok": False, "error": "not-found"})
            return

        expected_token = os.environ.get("YT_RELAY_TOKEN", "").strip()
        if expected_token:
            auth = self.headers.get("Authorization", "").strip()
            expected_header = f"Bearer {expected_token}"
            if not hmac.compare_digest(auth, expected_header):
                self._send_json(401, {"ok": False, "error": "unauthorized"})
                return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(min(length, 16384)).decode("utf-8")
            data = json.loads(body or "{}")
        except Exception:  # noqa: BLE001
            self._send_json(400, {"ok": False, "error": "invalid-json"})
            return

        vid = validate_video_id(str(data.get("video_id", "")))
        if not vid:
            self._send_json(400, {"ok": False, "error": "invalid-video-id"})
            return

        result = transcribe_open_source_local(vid)
        self._send_json(200 if result.get("ok") else 422, result)


def main() -> None:
    parser = argparse.ArgumentParser(description="Relay HTTP open source para transcripción de YouTube.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), RelayHandler)
    print(f"Cholofino YT Relay escuchando en http://{args.host}:{args.port} (/health, /transcribe)")
    server.serve_forever()


if __name__ == "__main__":
    main()
