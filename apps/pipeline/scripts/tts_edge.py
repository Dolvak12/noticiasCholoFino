import argparse
import asyncio
import json
import os
import ssl
from pathlib import Path

import certifi
import edge_tts
import edge_tts.communicate as et_comm

DEFAULT_VOICE = "es-EC-LuisNeural"
DEFAULT_RATE = "+8%"
DEFAULT_PITCH = "+0Hz"


def configure_ssl() -> None:
    ctx = ssl.create_default_context(cafile=certifi.where())
    extra_ca = os.environ.get("SSL_CERT_FILE") or os.environ.get("GIT_SSL_CAINFO")
    if extra_ca and os.path.exists(extra_ca):
        ctx.load_verify_locations(cafile=extra_ca)
    et_comm._SSL_CTX = ctx


async def synthesize(
    text: str,
    voice: str,
    rate: str,
    pitch: str,
    out_mp3: Path,
    out_timings: Path | None = None,
) -> None:
    configure_ssl()
    out_mp3.parent.mkdir(parents=True, exist_ok=True)
    last_err: Exception | None = None

    for attempt in range(1, 4):
        timings: list[dict[str, object]] = []
        audio_bytes = bytearray()
        try:
            communicate = edge_tts.Communicate(
                text=text,
                voice=voice,
                rate=rate,
                pitch=pitch,
                boundary="WordBoundary",
            )
            async for chunk in communicate.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    data = chunk.get("data")
                    if isinstance(data, (bytes, bytearray)):
                        audio_bytes.extend(data)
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
            if len(audio_bytes) >= 1000:
                out_mp3.write_bytes(bytes(audio_bytes))
                if out_timings is not None and timings:
                    out_timings.parent.mkdir(parents=True, exist_ok=True)
                    out_timings.write_text(json.dumps(timings, ensure_ascii=False), encoding="utf-8")
                return
            last_err = RuntimeError("edge-tts devolvió audio vacío")
        except Exception as exc:  # noqa: BLE001
            last_err = exc
        if attempt < 3:
            await asyncio.sleep(1.5 * attempt)

    raise RuntimeError(f"edge-tts falló tras 3 intentos: {last_err}")


def main() -> None:
    parser = argparse.ArgumentParser(description="TTS neuronal ecuatoriano gratuito via edge-tts.")
    parser.add_argument("--text-file", required=True, help="Archivo UTF-8 con el texto a locutar")
    parser.add_argument("--voice", default=DEFAULT_VOICE, help="Voz neuronal (ej: es-EC-LuisNeural o es-EC-AndreaNeural)")
    parser.add_argument("--rate", default=DEFAULT_RATE, help="Velocidad de locucion (ej: +8%)")
    parser.add_argument("--pitch", default=DEFAULT_PITCH, help="Tono de locucion (ej: +0Hz)")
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

    asyncio.run(synthesize(raw_text, chosen_voice, args.rate, args.pitch, out_mp3, out_timings))

    if not out_mp3.exists() or os.path.getsize(out_mp3) < 1000:
        raise RuntimeError("edge-tts generó un archivo MP3 vacío o inválido")

    print(f"OK edge-tts ({chosen_voice}, {os.path.getsize(out_mp3)} bytes): {out_mp3}")


if __name__ == "__main__":
    main()
