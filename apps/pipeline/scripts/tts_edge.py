import argparse
import asyncio
import json
import os
from pathlib import Path
import edge_tts

DEFAULT_VOICE = "es-EC-LuisNeural"
DEFAULT_RATE = "+6%"


async def synthesize(text: str, voice: str, rate: str, out_mp3: Path, out_timings: Path | None = None) -> None:
    out_mp3.parent.mkdir(parents=True, exist_ok=True)
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)

    if out_timings is None:
        await communicate.save(str(out_mp3))
        return

    timings: list[dict[str, object]] = []
    with out_mp3.open("wb") as audio_file:
        async for chunk in communicate.stream():
            ctype = chunk.get("type")
            if ctype == "audio":
                data = chunk.get("data")
                if isinstance(data, (bytes, bytearray)):
                    audio_file.write(data)
            elif ctype == "WordBoundary":
                word = str(chunk.get("text") or "").strip()
                offset = float(chunk.get("offset") or 0.0) / 1e7
                dur = float(chunk.get("duration") or 0.0) / 1e7
                if word:
                    timings.append(
                        {
                            "word": word,
                            "start": round(offset, 3),
                            "end": round(max(offset + 0.08, offset + dur), 3),
                        }
                    )

    if timings:
        out_timings.parent.mkdir(parents=True, exist_ok=True)
        out_timings.write_text(json.dumps(timings, ensure_ascii=False), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="TTS neuronal ecuatoriano gratuito via edge-tts.")
    parser.add_argument("--text-file", required=True, help="Archivo UTF-8 con el texto a locutar")
    parser.add_argument("--voice", default=DEFAULT_VOICE, help="Voz neuronal (ej: es-EC-LuisNeural o es-EC-AndreaNeural)")
    parser.add_argument("--rate", default=DEFAULT_RATE, help="Velocidad de locucion (ej: +6%)")
    parser.add_argument("--out-mp3", required=True, help="Ruta de salida .mp3")
    parser.add_argument("--out-timings", default="", help="Ruta JSON opcional para marcas WordBoundary")
    args = parser.parse_args()

    text_path = Path(args.text_file)
    if not text_path.exists():
        raise FileNotFoundError(f"Archivo de guion no encontrado: {text_path}")

    raw_text = text_path.read_text(encoding="utf-8").strip()
    if not raw_text:
        raise ValueError("El texto para edge-tts está vacío")

    chosen_voice = args.voice if args.voice.startswith("es-EC-") else DEFAULT_VOICE
    out_mp3 = Path(args.out_mp3)
    out_timings = Path(args.out_timings) if args.out_timings.strip() else None

    asyncio.run(synthesize(raw_text, chosen_voice, args.rate, out_mp3, out_timings))

    if not out_mp3.exists() or os.path.getsize(out_mp3) < 1000:
        raise RuntimeError("edge-tts generó un archivo MP3 vacío o inválido")

    print(f"OK edge-tts ({chosen_voice}, {os.path.getsize(out_mp3)} bytes): {out_mp3}")


if __name__ == "__main__":
    main()
