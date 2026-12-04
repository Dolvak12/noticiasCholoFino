import argparse
import json
import sys
from youtube_transcript_api import YouTubeTranscriptApi


def fmt_time(sec: float) -> str:
    total = max(0, int(sec))
    mins = total // 60
    secs = total % 60
    return f"{mins:02d}:{secs:02d}"


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="Extrae subtítulos con marcas de tiempo de YouTube.")
    parser.add_argument("--video-id", required=True, help="ID de 11 caracteres del video de YouTube")
    args = parser.parse_args()

    try:
        api = YouTubeTranscriptApi()
        transcript = api.fetch(args.video_id, languages=["es", "es-419", "es-ES", "en"])
        segments = []
        lines = []
        for item in transcript:
            start = float(getattr(item, "start", 0.0))
            text = str(getattr(item, "text", "")).replace("\n", " ").strip()
            if not text:
                continue
            t_label = fmt_time(start)
            segments.append({"start": int(start), "time": t_label, "text": text})
            lines.append(f"[{t_label}] {text}")

        print(
            json.dumps(
                {
                    "ok": True,
                    "count": len(segments),
                    "segments": segments[:180],
                    "fullText": "\n".join(lines)[:6500],
                },
                ensure_ascii=False,
            )
        )
    except Exception as exc:
        print(
            json.dumps(
                {
                    "ok": False,
                    "count": 0,
                    "segments": [],
                    "fullText": "",
                    "error": str(exc),
                },
                ensure_ascii=False,
            )
        )


if __name__ == "__main__":
    main()
