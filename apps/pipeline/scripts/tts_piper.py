import argparse
import os
import subprocess
import sys
import wave
from pathlib import Path

try:
    from piper_tts import PiperVoice
except ImportError:
    from piper import PiperVoice  # type: ignore

DEFAULT_VOICE_NAME = "es_MX-ald-medium"


def ensure_model(model_path: Path, voice_name: str = DEFAULT_VOICE_NAME) -> Path:
    json_path = Path(f"{model_path}.json")
    if model_path.exists() and json_path.exists():
        return model_path

    download_dir = model_path.parent
    download_dir.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            sys.executable,
            "-m",
            "piper.download_voices",
            "--download-dir",
            str(download_dir),
            voice_name,
        ],
        check=True,
    )
    if not model_path.exists():
        raise FileNotFoundError(f"No se pudo descargar el modelo Piper en {model_path}")
    return model_path


def main() -> None:
    parser = argparse.ArgumentParser(description="TTS neuronal 100% offline con Piper TTS (MIT).")
    parser.add_argument("--text-file", required=True, help="Archivo UTF-8 con el texto a locutar")
    parser.add_argument(
        "--model",
        default=str(
            Path(__file__).resolve().parents[1] / "assets" / "piper" / f"{DEFAULT_VOICE_NAME}.onnx"
        ),
        help="Ruta al archivo .onnx del modelo Piper",
    )
    parser.add_argument("--out-wav", required=True, help="Ruta de salida .wav")
    args = parser.parse_args()

    text_path = Path(args.text_file)
    if not text_path.exists():
        raise FileNotFoundError(f"Archivo de guion no encontrado: {text_path}")

    raw_text = text_path.read_text(encoding="utf-8").strip()
    if not raw_text:
        raise ValueError("El texto para Piper TTS está vacío")

    model_path = ensure_model(Path(args.model))
    out_wav = Path(args.out_wav)
    out_wav.parent.mkdir(parents=True, exist_ok=True)

    voice = PiperVoice.load(str(model_path))
    with wave.open(str(out_wav), "wb") as wav_file:
        voice.synthesize_wav(raw_text, wav_file)

    if not out_wav.exists() or os.path.getsize(out_wav) < 1000:
        raise RuntimeError("Piper TTS generó un archivo WAV vacío o inválido")

    print(f"OK Piper WAV ({os.path.getsize(out_wav)} bytes): {out_wav}")


if __name__ == "__main__":
    main()
