import argparse
import os
import subprocess
import sys
import wave
from pathlib import Path

try:
    from piper_tts import PiperVoice, SynthesisConfig
except ImportError:
    from piper import PiperVoice, SynthesisConfig  # type: ignore

DEFAULT_VOICE_NAME = "es_MX-ald-medium"
DEFAULT_LENGTH_SCALE = 0.86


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
    parser.add_argument(
        "--length-scale",
        type=float,
        default=DEFAULT_LENGTH_SCALE,
        help="Factor de velocidad (<1.0 acelera el ritmo; default 0.86)",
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

    clamped_scale = max(0.70, min(1.15, float(args.length_scale)))
    syn_cfg = SynthesisConfig(
        length_scale=clamped_scale,
        noise_scale=0.667,
        noise_w_scale=0.80,
    )

    voice = PiperVoice.load(str(model_path))
    with wave.open(str(out_wav), "wb") as wav_file:
        voice.synthesize_wav(raw_text, wav_file, syn_config=syn_cfg)

    if not out_wav.exists() or os.path.getsize(out_wav) < 1000:
        raise RuntimeError("Piper TTS generó un archivo WAV vacío o inválido")

    print(f"OK Piper WAV ({os.path.getsize(out_wav)} bytes, scale={clamped_scale}): {out_wav}")


if __name__ == "__main__":
    main()
