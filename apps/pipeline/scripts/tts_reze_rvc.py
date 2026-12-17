"""Adaptador RVC secuencial de baja RAM para locución Cholofino (timbre Reze de TV RCA).

Ejecuta extracción HuBERT (ContentVec ONNX), F0 (RMVPE o DIO/Harvest), índice FAISS y síntesis
RVC en etapas separadas liberando cada modelo de RAM antes de cargar el siguiente, para operar tanto
en Windows local como en Oracle VPS x86_64 de 952 MB RAM + swap.
"""

import argparse
import gc
import os
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np


HUBERT_SR = 16000
HUBERT_HOP = 320
F0_HOP = 160


def get_peak_rss_mb() -> float | None:
    try:
        import resource  # Linux / POSIX

        max_kb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        if sys.platform == "darwin":
            return round(max_kb / (1024.0 * 1024.0), 1)
        return round(max_kb / 1024.0, 1)
    except Exception:
        return None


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
            str(HUBERT_SR),
            "-ac",
            "1",
            "pipe:1",
        ],
        capture_output=True,
        check=True,
    )
    return np.frombuffer(res.stdout, dtype=np.int16).astype(np.float32) / 32768.0


def highpass_48hz(audio_16k: np.ndarray) -> np.ndarray:
    from scipy import signal

    bh, ah = signal.butter(N=5, Wn=48, btype="high", fs=HUBERT_SR)
    return signal.filtfilt(bh, ah, audio_16k).astype(np.float32)


def find_contentvec_onnx(model_path: Path) -> Path:
    candidates = [
        model_path.parent / "vec-768-layer-12.onnx",
        model_path.parent.parent / "vec-768-layer-12.onnx",
    ]
    for cand in candidates:
        if cand.exists():
            return cand
    raise FileNotFoundError(
        f"No se encontró vec-768-layer-12.onnx junto a {model_path} ni en {model_path.parent.parent}"
    )


def save_wav(audio: np.ndarray, sr: int, wav_path: Path) -> None:
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    pcm = (np.clip(audio, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm)


def stage_extract_contentvec(vec_path: Path, padded_16k: np.ndarray) -> np.ndarray:
    import onnxruntime as ort

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = 2
    sess_opts.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(vec_path),
        sess_options=sess_opts,
        providers=["CPUExecutionProvider"],
    )
    try:
        feats_in = np.expand_dims(np.expand_dims(padded_16k.astype(np.float32), 0), 0)
        input_name = session.get_inputs()[0].name
        logits = session.run(None, {input_name: feats_in})[0].astype(np.float32)
        return np.repeat(logits, 2, axis=1).astype(np.float32)
    finally:
        del session, sess_opts
        gc.collect()


def stage_extract_f0(
    padded_16k: np.ndarray,
    method: str,
    rvc_dir: Path | None,
    target_len: int,
    semitones: float,
) -> tuple[np.ndarray, np.ndarray]:
    if method == "rmvpe":
        rmvpe_pt = rvc_dir / "assets" / "rmvpe" / "rmvpe.pt" if rvc_dir else None
        if rmvpe_pt is None or not rmvpe_pt.exists():
            raise FileNotFoundError(f"RMVPE solicitado pero falta {rmvpe_pt}")
        if str(rvc_dir) not in sys.path:
            sys.path.insert(0, str(rvc_dir))
        from infer.lib.rmvpe import RMVPE

        rmvpe_model = RMVPE(str(rmvpe_pt), is_half=False, device="cpu")
        try:
            f0 = rmvpe_model.infer_from_audio(padded_16k, 0.03).astype(np.float64)
        finally:
            del rmvpe_model
            gc.collect()
    elif method in ("dio", "harvest"):
        import pyworld

        try:
            audio_d = padded_16k.astype(np.double)
            period_ms = 1000.0 * F0_HOP / HUBERT_SR
            if method == "harvest":
                raw_f0, t = pyworld.harvest(
                    audio_d, fs=HUBERT_SR, f0_floor=50.0, f0_ceil=1100.0, frame_period=period_ms
                )
            else:
                raw_f0, t = pyworld.dio(
                    audio_d, fs=HUBERT_SR, f0_floor=50.0, f0_ceil=1100.0, frame_period=period_ms
                )
            f0 = pyworld.stonemask(audio_d, raw_f0, t, HUBERT_SR).astype(np.float64)
        finally:
            gc.collect()
    else:
        raise ValueError(f"Método F0 no soportado: {method}")

    if len(f0) != target_len:
        x_old = np.linspace(0.0, 1.0, len(f0))
        x_new = np.linspace(0.0, 1.0, target_len)
        f0 = np.interp(x_new, x_old, f0)

    from scipy import signal as _sig

    voiced_mask = f0 > 0
    if np.count_nonzero(voiced_mask) > 5:
        f0_smooth = _sig.medfilt(f0, kernel_size=3)
        f0 = np.where(voiced_mask & (f0_smooth > 0), f0_smooth, f0)
        triplets = (f0[:-2] > 0) & (f0[1:-1] > 0) & (f0[2:] > 0)
        if np.any(triplets):
            weighted = 0.2 * f0[:-2] + 0.6 * f0[1:-1] + 0.2 * f0[2:]
            f0[1:-1] = np.where(triplets, weighted, f0[1:-1])

    f0 = f0[:target_len] * (2.0 ** (float(semitones) / 12.0))
    mel = 1127.0 * np.log(1.0 + f0 / 700.0)
    lo = 1127.0 * np.log(1.0 + 50.0 / 700.0)
    hi = 1127.0 * np.log(1.0 + 1100.0 / 700.0)
    mel[mel > 0] = (mel[mel > 0] - lo) * 254.0 / (hi - lo) + 1.0
    pitch = np.clip(np.rint(mel), 1, 255).astype(np.int64)
    return pitch, f0.astype(np.float32)


def stage_apply_faiss_index(
    feats: np.ndarray,
    f0: np.ndarray,
    index_path: Path | None,
    index_rate: float,
    protect: float,
) -> np.ndarray:
    feats0 = feats.copy()
    blended = feats

    if index_path is not None and index_path.exists() and index_rate > 0:
        import faiss

        index = faiss.read_index(str(index_path))
        try:
            if index.ntotal > 0:
                big_npy = index.reconstruct_n(0, index.ntotal).astype(np.float32)
                npy = feats[0].astype("float32")
                score, ix = index.search(npy, k=8)
                w = np.square(1.0 / np.maximum(score, 1e-6))
                w /= w.sum(axis=1, keepdims=True)
                npy_mix = np.sum(big_npy[ix] * np.expand_dims(w, 2), axis=1).astype(np.float32)
                blended = (
                    np.expand_dims(npy_mix, 0) * float(index_rate)
                    + (1.0 - float(index_rate)) * feats
                ).astype(np.float32)
                del big_npy, npy_mix
        finally:
            del index
            gc.collect()

    if protect < 0.5:
        mask = np.where(f0 > 0, 1.0, float(protect)).astype(np.float32).reshape(1, -1, 1)
        blended = (blended * mask + feats0 * (1.0 - mask)).astype(np.float32)

    del feats0
    gc.collect()
    return blended


def stage_synthesize_rvc(
    model_path: Path,
    jarvis_dir: Path,
    feats: np.ndarray,
    pitch: np.ndarray,
    f0: np.ndarray,
) -> tuple[np.ndarray, int]:
    if str(jarvis_dir) not in sys.path:
        sys.path.insert(0, str(jarvis_dir))

    import torch

    for _attr in ("script", "ignore", "export"):
        if not hasattr(torch.jit, _attr):
            setattr(torch.jit, _attr, lambda fn, *a, **kw: fn)

    from rvc_lib.models import (
        SynthesizerTrnMs256NSFsid,
        SynthesizerTrnMs256NSFsid_nono,
        SynthesizerTrnMs768NSFsid,
        SynthesizerTrnMs768NSFsid_nono,
    )

    torch.set_num_threads(2)

    checkpoint = torch.load(str(model_path), map_location="cpu", weights_only=False)
    rvc_sr = checkpoint.get("sr")
    if rvc_sr is None:
        cfg = checkpoint.get("config", {})
        if isinstance(cfg, list) and len(cfg) >= 3:
            rvc_sr = cfg[-1]
        elif isinstance(cfg, dict):
            rvc_sr = cfg.get("sr", cfg.get("sampling_rate", 40000))
    if isinstance(rvc_sr, str):
        rvc_sr = {"32k": 32000, "40k": 40000, "48k": 48000}.get(rvc_sr, 40000)
    rvc_sr = int(rvc_sr or 40000)

    if "model" in checkpoint:
        state_dict = checkpoint["model"]
    elif "weight" in checkpoint:
        state_dict = checkpoint["weight"]
    else:
        state_dict = checkpoint

    raw_params = checkpoint.get("config", {})
    if isinstance(raw_params, dict):
        params = raw_params
    elif isinstance(raw_params, list) and len(raw_params) >= 2 and isinstance(raw_params[1], dict):
        params = raw_params[1]
    else:
        params = {}

    emb_weight = state_dict.get("emb_g.weight")
    spk_embed_dim = int(emb_weight.shape[0]) if emb_weight is not None else 256
    gin_channels = int(emb_weight.shape[1]) if emb_weight is not None else 256
    enc_p_weight = state_dict.get("enc_p.emb_phone.weight")
    in_channels = int(enc_p_weight.shape[1]) if enc_p_weight is not None else 768
    has_f0 = (
        "dec.m_source.l_sin_gen.sine_amp" in state_dict
        or "dec.m_source.l_linear.weight" in state_dict
    )

    if has_f0:
        model_class = SynthesizerTrnMs768NSFsid if in_channels == 768 else SynthesizerTrnMs256NSFsid
    else:
        model_class = (
            SynthesizerTrnMs768NSFsid_nono if in_channels == 768 else SynthesizerTrnMs256NSFsid_nono
        )

    model_config = {
        "spec_channels": params.get("spec_channels", 513),
        "segment_size": params.get("segment_size", 80),
        "inter_channels": params.get("inter_channels", 192),
        "hidden_channels": params.get("hidden_channels", 192),
        "filter_channels": params.get("filter_channels", 768),
        "n_heads": params.get("n_heads", 2),
        "n_layers": params.get("n_layers", 6),
        "kernel_size": params.get("kernel_size", 3),
        "p_dropout": params.get("p_dropout", 0),
        "resblock": params.get("resblock", "1"),
        "resblock_kernel_sizes": params.get("resblock_kernel_sizes", [3, 7, 11]),
        "resblock_dilation_sizes": params.get(
            "resblock_dilation_sizes", [[1, 3, 5], [1, 3, 5], [1, 3, 5]]
        ),
        "upsample_rates": params.get("upsample_rates", [10, 10, 2, 2]),
        "upsample_initial_channel": params.get("upsample_initial_channel", 512),
        "upsample_kernel_sizes": params.get("upsample_kernel_sizes", [16, 16, 4, 4]),
        "spk_embed_dim": spk_embed_dim,
        "gin_channels": gin_channels,
        "sr": rvc_sr,
        "is_half": False,
    }

    model = model_class(**model_config).to("cpu")
    model.load_state_dict(state_dict, strict=False)
    model.eval()
    model.remove_weight_norm()
    del checkpoint, state_dict, raw_params, params
    gc.collect()

    n = int(feats.shape[1])
    feats_t = torch.from_numpy(feats).float()
    p_len_t = torch.tensor([n]).long()
    sid_t = torch.tensor([0]).long()

    with torch.no_grad():
        if has_f0:
            pitch_t = torch.from_numpy(pitch).unsqueeze(0).long()
            pitchf_t = torch.from_numpy(f0).unsqueeze(0).float()
            out, _, _ = model.infer(feats_t, p_len_t, pitch_t, pitchf_t, sid_t)
        else:
            out, _, _ = model.infer(feats_t, p_len_t, sid_t)

    out_np = out[0, 0].cpu().float().numpy()
    del model, out, feats_t, p_len_t, sid_t
    gc.collect()
    return out_np, rvc_sr


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Convierte locución base al timbre Reze RVC (modo secuencial baja RAM)."
    )
    parser.add_argument("--input-audio", required=True, help="Audio fuente (MP3/WAV)")
    parser.add_argument("--out-mp3", required=True, help="MP3 de salida a 24 kHz mono")
    parser.add_argument("--model", required=True, help="Ruta a reze_afinado_700.pth")
    parser.add_argument("--index", default="", help="Ruta opcional a índice FAISS")
    parser.add_argument("--rvc-dir", default="", help="Carpeta raíz opcional rvc-core (para rmvpe.pt)")
    parser.add_argument("--jarvis-dir", required=True, help="Carpeta raíz que contiene rvc_lib/")
    parser.add_argument(
        "--f0-method",
        choices=("auto", "dio", "harvest", "rmvpe"),
        default="auto",
        help="Extractor F0: auto usa rmvpe si existe rvc-core/rmvpe.pt, si no dio",
    )
    parser.add_argument("--semitones", type=float, default=2.0, help="Transposición F0 en semitonos")
    parser.add_argument("--index-rate", type=float, default=0.20, help="Peso del índice FAISS")
    parser.add_argument("--protect", type=float, default=0.25, help="Protección de consonantes")
    parser.add_argument(
        "--rms-mix-rate",
        type=float,
        default=0.25,
        help="Mezcla envolvente RMS fuente vs vocoder (0=natural humano, 1=RVC plano)",
    )
    args = parser.parse_args()

    in_path = Path(args.input_audio).resolve()
    out_mp3 = Path(args.out_mp3).resolve()
    model_path = Path(args.model).resolve()
    jarvis_dir = Path(args.jarvis_dir).resolve()
    rvc_dir = Path(args.rvc_dir).resolve() if args.rvc_dir.strip() else None
    index_path = Path(args.index).resolve() if args.index.strip() else None

    for required in (in_path, model_path, jarvis_dir / "rvc_lib"):
        if not required.exists():
            raise FileNotFoundError(f"Recurso RVC requerido no encontrado: {required}")

    vec_path = find_contentvec_onnx(model_path)

    effective_f0 = args.f0_method
    if effective_f0 == "auto":
        rmvpe_ok = rvc_dir is not None and (rvc_dir / "assets" / "rmvpe" / "rmvpe.pt").exists()
        effective_f0 = "rmvpe" if rmvpe_ok else "dio"

    audio16k = decode_audio_16k(in_path)
    if len(audio16k) < 800:
        raise RuntimeError("Audio fuente demasiado corto para conversión RVC")
    src_for_rms = audio16k.copy()

    filtered = highpass_48hz(audio16k)
    t_pad = HUBERT_SR
    padded = np.pad(filtered, (t_pad, t_pad), mode="reflect").astype(np.float32)

    # Etapa 1: ContentVec ONNX (se libera inmediatamente)
    feats = stage_extract_contentvec(vec_path, padded)

    # Etapa 2: F0 (RMVPE o DIO/Harvest, liberando extractor tras calcular pitch)
    target_len = min(int(feats.shape[1]), padded.shape[0] // F0_HOP)
    feats = feats[:, :target_len, :]
    pitch, f0 = stage_extract_f0(padded, effective_f0, rvc_dir, target_len, float(args.semitones))

    del audio16k, filtered, padded
    gc.collect()

    # Etapa 3: FAISS index + consonant protect (se libera índice tras mezclar)
    feats = stage_apply_faiss_index(
        feats, f0, index_path, float(args.index_rate), float(args.protect)
    )

    # Etapa 4: Síntesis RVC CPU secuencial
    out_np, rvc_sr = stage_synthesize_rvc(model_path, jarvis_dir, feats, pitch, f0)
    del feats, pitch, f0
    gc.collect()

    cut = int(t_pad * rvc_sr / HUBERT_SR)
    if len(out_np) > 2 * cut:
        out_np = out_np[cut:-cut]

    rms_mix = min(1.0, max(0.0, float(args.rms_mix_rate)))
    if rms_mix < 0.99 and len(out_np) > 0 and len(src_for_rms) > 0:
        src_aligned = np.interp(
            np.linspace(0.0, 1.0, len(out_np)),
            np.linspace(0.0, 1.0, len(src_for_rms)),
            src_for_rms,
        ).astype(np.float32)
        win = max(1, int(rvc_sr * 0.02))

        def _rolling_rms(sig: np.ndarray) -> np.ndarray:
            sq = np.square(sig.astype(np.float64))
            pl = win // 2
            pr = win - 1 - pl
            ps = np.pad(sq, (pl, pr), mode="edge")
            cs = np.cumsum(np.insert(ps, 0, 0.0))
            return np.sqrt(np.maximum((cs[win:] - cs[:-win]) / float(win), 1e-9)).astype(np.float32)

        rms_src = _rolling_rms(src_aligned)
        rms_out = _rolling_rms(out_np)
        gain = np.power(rms_src, 1.0 - rms_mix) * np.power(np.maximum(rms_out, 1e-4), rms_mix - 1.0)
        gain = np.clip(gain, 0.15, 2.5).astype(np.float32)
        out_np = (out_np * gain).astype(np.float32)
        del src_aligned, rms_src, rms_out, gain
    del src_for_rms

    peak = float(np.abs(out_np).max()) if len(out_np) else 0.0
    if peak > 0.95:
        out_np = out_np * (0.95 / peak)

    tmp_wav = out_mp3.with_suffix(".rvc_tmp.wav")
    save_wav(out_np.astype(np.float32), rvc_sr, tmp_wav)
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

    peak_mb = get_peak_rss_mb()
    rss_label = f", peak_rss_mb={peak_mb}" if peak_mb is not None else ""
    print(
        f"OK Reze RVC [f0={effective_f0}{rss_label}] ({os.path.getsize(out_mp3)} bytes): {out_mp3}"
    )


if __name__ == "__main__":
    main()
