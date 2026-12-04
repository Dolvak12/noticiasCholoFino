import argparse
import asyncio
import os
from pathlib import Path
import edge_tts

DEFAULT_VOICE = "es-EC-LuisNeural"
DEFAULT_RATE = "+6%"


async def synthesize(text: str, voice: str, rate: str, out_mp3: Path) -> None:
    out_mp3.parent.mkdir(parents=True, exist_ok=True)
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    await communicate.save(str(out_mp3))


def main() -> None:
    parser = argparse.ArgumentParser(description="TTS neuronal ecuatoriano gratuito via edge-tts.")
    parser.add_argument("--text-file", required=True, help="Archivo UTF-8 con el texto a locutar")
    parser.add_argument("--voice", default=DEFAULT_VOICE, help="Voz neuronal (ej: es-EC-LuisNeural o es-EC-AndreaNeural)")
    parser.add_argument("--rate", default=DEFAULT_RATE, help="Velocidad de locucion (ej: +6%)")
    parser.add_argument("--out-mp3", required=True, help="Ruta de salida .mp3")
    args = parser.parse_args()

    text_path = Path(args.text_file)
    if not text_path.exists():
        raise FileNotFoundError(f"Archivo de guion no encontrado: {text_path}")

    raw_text = text_path.read_text(encoding="utf-8").strip()
    if not raw_text:
        raise ValueError("El texto para edge-tts está vacío")

    chosen_voice = args.voice if args.voice.startswith("es-EC-") else DEFAULT_VOICE
    out_mp3 = Path(args.out_mp3)

    asyncio.run(synthesize(raw_text, chosen_voice, args.rate, out_mp3))

    if not out_mp3.exists() or os.path.getsize(out_mp3) < 1000:
        raise RuntimeError("edge-tts generó un archivo MP3 vacío o inválido")

    print(f"OK edge-tts ({chosen_voice}, {os.path.getsize(out_mp3)} bytes): {out_mp3}")


if __name__ == "__main__":
    main()
