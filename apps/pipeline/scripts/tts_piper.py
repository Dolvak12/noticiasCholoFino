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

# La voz de siempre queda solo por si la nueva no carga (decisión del dueño, 24 de diciembre de 2026).
DEFAULT_VOICE_NAME = "es_MX-claude-high"
RESPALDO_VOICE_NAME = "es_MX-ald-medium"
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
        timeout=240,
    )
    if not model_path.exists():
        raise FileNotFoundError(f"No se pudo descargar el modelo Piper en {model_path}")
    return model_path


def cargar_voz(candidatas: list[Path]):
    """La primera voz que cargue. Sin red o con una descarga a medias, pasa a la siguiente."""
    error: Exception | None = None
    for ruta in candidatas:
        try:
            lista = ensure_model(ruta, ruta.stem)
            return PiperVoice.load(str(lista)), lista
        except Exception as e:  # noqa: BLE001
            error = e
            print(f"Voz {ruta.stem} no disponible: {e}", file=sys.stderr)
            # Un archivo cortado se quita para bajarlo bien la próxima vez.
            if len(candidatas) > 1 and ruta.stem == DEFAULT_VOICE_NAME:
                ruta.unlink(missing_ok=True)
    raise RuntimeError("Ninguna voz de Piper se pudo cargar") from error


def main() -> None:
    parser = argparse.ArgumentParser(description="TTS neuronal 100% offline con Piper TTS (MIT).")
    parser.add_argument("--text-file", required=True, help="Archivo UTF-8 con el texto a locutar")
    parser.add_argument("--model", help="Ruta al archivo .onnx del modelo Piper; sin ella usa la voz de la casa")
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

    voces = Path(__file__).resolve().parents[1] / "assets" / "piper"
    if args.model:
        candidatas = [Path(args.model)]
    else:
        candidatas = [voces / f"{n}.onnx" for n in (DEFAULT_VOICE_NAME, RESPALDO_VOICE_NAME)]
    voice, model_path = cargar_voz(candidatas)
    out_wav = Path(args.out_wav)
    out_wav.parent.mkdir(parents=True, exist_ok=True)

    clamped_scale = max(0.70, min(1.15, float(args.length_scale)))
    syn_cfg = SynthesisConfig(
        length_scale=clamped_scale,
        noise_scale=0.667,
        noise_w_scale=0.80,
    )

    with wave.open(str(out_wav), "wb") as wav_file:
        voice.synthesize_wav(raw_text, wav_file, syn_config=syn_cfg)

    if not out_wav.exists() or os.path.getsize(out_wav) < 1000:
        raise RuntimeError("Piper TTS generó un archivo WAV vacío o inválido")

    print(f"OK Piper WAV voz={model_path.stem} ({os.path.getsize(out_wav)} bytes, scale={clamped_scale}): {out_wav}")


if __name__ == "__main__":
    main()
