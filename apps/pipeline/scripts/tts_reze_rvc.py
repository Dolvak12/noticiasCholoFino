"""Adaptador RVC para locución ligera Cholofino usando el timbre Reze de TV RCA.

Recibe un audio base limpio (Gemini Aoede / Edge es-EC-AndreaNeural con cadencia viva),
aplica conversión RVC + RMVPE (+7 semitonos, índice 0.30, protección de consonantes 0.33)
preservando la duración temporal exacta para mantener sincronizados los subtítulos.
"""

import argparse
import os
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np


def decode_audio_16k(src_path: Path) -> np.ndarray:
    res = subprocess.run(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-i",
            str(src_path),
            "-f",
            "s16le",
            "-acodec",
            "pcm_s16le",
            "-ar",
            "16000",
            "-ac",
            "1",
            "pipe:1",
        ],
        capture_output=True,
        check=True,
    )
    return np.frombuffer(res.stdout, dtype=np.int16).astype(np.float32) / 32768.0


def save_wav(audio: np.ndarray, sr: int, wav_path: Path) -> None:
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    pcm = (np.clip(audio, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm)


def main() -> None:
    parser = argparse.ArgumentParser(description="Convierte locución base al timbre Reze RVC (TV RCA).")
    parser.add_argument("--input-audio", required=True, help="Audio fuente (MP3/WAV)")
    parser.add_argument("--out-mp3", required=True, help="MP3 de salida a 24 kHz mono")
    parser.add_argument("--model", required=True, help="Ruta a reze_afinado_700.pth")
    parser.add_argument("--index", default="", help="Ruta opcional a RezeCSM40k.index")
    parser.add_argument("--rvc-dir", required=True, help="Carpeta raiz rvc-core")
    parser.add_argument("--jarvis-dir", required=True, help="Carpeta raiz jarvis-ia con rvc_converter")
    parser.add_argument("--semitones", type=float, default=7.0, help="Transposición RMVPE (default +7)")
    parser.add_argument("--index-rate", type=float, default=0.30, help="Peso del índice FAISS (default 0.30)")
    parser.add_argument("--protect", type=float, default=0.33, help="Protección de consonantes (default 0.33)")
    args = parser.parse_args()

    in_path = Path(args.input_audio).resolve()
    out_mp3 = Path(args.out_mp3).resolve()
    model_path = Path(args.model).resolve()
    rvc_dir = Path(args.rvc_dir).resolve()
    jarvis_dir = Path(args.jarvis_dir).resolve()
    rmvpe_pt = rvc_dir / "assets" / "rmvpe" / "rmvpe.pt"
    index_path = Path(args.index).resolve() if args.index.strip() else None

    for required in (in_path, model_path, rmvpe_pt):
        if not required.exists():
            raise FileNotFoundError(f"Recurso RVC requerido no encontrado: {required}")

    sys.path.insert(0, str(jarvis_dir))
    sys.path.insert(1, str(rvc_dir))
    os.chdir(str(jarvis_dir))

    import torch
    import torch.nn.functional as F
    from scipy import signal
    from rvc_converter import RVCConverter, HUBERT_SR, F0_HOP
    from infer.lib.rmvpe import RMVPE

    audio16k = decode_audio_16k(in_path)
    if len(audio16k) < 800:
        raise RuntimeError("Audio fuente demasiado corto para conversión RVC")

    rmvpe_model = RMVPE(str(rmvpe_pt), is_half=False, device="cpu")
    conv = RVCConverter(
        model_path=str(model_path),
        device="cpu",
        f0_method="harvest",
        index_path=str(index_path) if index_path and index_path.exists() else None,
        index_rate=float(args.index_rate) if index_path and index_path.exists() else 0.0,
    )

    bh, ah = signal.butter(N=5, Wn=48, btype="high", fs=HUBERT_SR)
    filtered = signal.filtfilt(bh, ah, audio16k).astype(np.float32)
    t_pad = HUBERT_SR
    padded = np.pad(filtered, (t_pad, t_pad), mode="reflect").astype(np.float32)

    feats = torch.from_numpy(conv._extract_features(padded)).float()
    feats = F.interpolate(feats.permute(0, 2, 1), scale_factor=2, mode="nearest").permute(0, 2, 1)
    f0 = rmvpe_model.infer_from_audio(padded, 0.03).astype(np.float64) * (2.0 ** (float(args.semitones) / 12.0))
    n = min(feats.shape[1], len(f0), padded.shape[0] // F0_HOP)
    feats = feats[:, :n, :]
    f0 = f0[:n]
    feats0 = feats.clone()

    if conv.index is not None and conv.big_npy is not None and conv.index_rate > 0:
        npy = feats[0].numpy().astype("float32")
        score, ix = conv.index.search(npy, k=8)
        w = np.square(1.0 / np.maximum(score, 1e-6))
        w /= w.sum(axis=1, keepdims=True)
        npy = np.sum(conv.big_npy[ix] * np.expand_dims(w, 2), axis=1)
        feats = torch.from_numpy(npy).unsqueeze(0).float() * conv.index_rate + (1.0 - conv.index_rate) * feats

    protect = float(args.protect)
    if protect < 0.5:
        mask = torch.from_numpy(np.where(f0 > 0, 1.0, protect).astype(np.float32)).view(1, -1, 1)
        feats = feats * mask + feats0 * (1.0 - mask)

    mel = 1127.0 * np.log(1.0 + f0 / 700.0)
    lo = 1127.0 * np.log(1.0 + 50.0 / 700.0)
    hi = 1127.0 * np.log(1.0 + 1100.0 / 700.0)
    mel[mel > 0] = (mel[mel > 0] - lo) * 254.0 / (hi - lo) + 1.0
    pitch = np.clip(np.rint(mel), 1, 255).astype(np.int64)

    with torch.no_grad():
        out, _, _ = conv.model.infer(
            feats,
            torch.tensor([n]).long(),
            torch.from_numpy(pitch).unsqueeze(0),
            torch.from_numpy(f0.astype(np.float32)).unsqueeze(0),
            torch.tensor([0]).long(),
        )

    out_np = out[0, 0].float().numpy()
    cut = int(t_pad * conv.rvc_sr / HUBERT_SR)
    if len(out_np) > 2 * cut:
        out_np = out_np[cut:-cut]
    peak = float(np.abs(out_np).max()) if len(out_np) else 0.0
    if peak > 0.95:
        out_np = out_np * (0.95 / peak)

    tmp_wav = out_mp3.with_suffix(".rvc_tmp.wav")
    save_wav(out_np.astype(np.float32), conv.rvc_sr, tmp_wav)
    try:
        out_mp3.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(tmp_wav),
                "-ar",
                "24000",
                "-ac",
                "1",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "128k",
                str(out_mp3),
            ],
            check=True,
        )
    finally:
        if tmp_wav.exists():
            tmp_wav.unlink(missing_ok=True)

    if not out_mp3.exists() or os.path.getsize(out_mp3) < 1000:
        raise RuntimeError("tts_reze_rvc generó un MP3 vacío o inválido")

    print(f"OK Reze RVC ({os.path.getsize(out_mp3)} bytes): {out_mp3}")


if __name__ == "__main__":
    main()
