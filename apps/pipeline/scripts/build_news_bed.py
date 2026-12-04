import math
import os
import struct
import subprocess
import tempfile
import wave
from pathlib import Path

SAMPLE_RATE = 44100
DURATION_SEC = 60.0  # Exactamente 28 compases a 112 BPM (112 beats en 60s)
BPM = 112.0
BEAT_SEC = 60.0 / BPM

# Progresión moderna tipo noticiero (Am9 -> Fmaj7 -> Cadd9 -> G6) repetida 7 veces en 60s
CHORDS = [
    (110.00, [220.00, 261.63, 329.63, 493.88]),  # Am9
    (87.31,  [174.61, 220.00, 261.63, 329.63]),  # Fmaj7
    (130.81, [261.63, 329.63, 392.00, 587.33]),  # Cadd9
    (98.00,  [196.00, 246.94, 293.66, 329.63]),  # G6
]


def render_bed_wav(out_wav: Path) -> None:
    total_samples = int(SAMPLE_RATE * DURATION_SEC)
    bar_sec = 4.0 * BEAT_SEC
    frames = bytearray()

    for i in range(total_samples):
        t = i / SAMPLE_RATE
        bar_idx = int(t / bar_sec)
        chord_bass, chord_notes = CHORDS[bar_idx % len(CHORDS)]

        # Envolvente suave dentro de cada compás para transición limpia de acorde
        bar_pos = (t % bar_sec) / bar_sec
        chord_env = 0.72 + 0.28 * math.sin(math.pi * bar_pos)

        # Pad armónico cálido (fundamental + armónico suave)
        pad = 0.0
        for idx, freq in enumerate(chord_notes):
            detune = 1.0 + (idx - 1.5) * 0.0012
            pad += 0.12 * math.sin(2.0 * math.pi * freq * detune * t)
            pad += 0.03 * math.sin(2.0 * math.pi * freq * 2.0 * t)
        pad *= chord_env

        # Sub-bajo cálido
        bass = 0.16 * math.sin(2.0 * math.pi * chord_bass * t) * (0.8 + 0.2 * chord_env)

        # Pulso rítmico sutil tipo noticiero (marimba / tick en cada pulso)
        beat_num = int(t / BEAT_SEC)
        beat_t = t - beat_num * BEAT_SEC
        is_accent = (beat_num % 4) == 0
        is_off = (beat_num % 2) == 1
        pulse_freq = chord_notes[0] * (2.0 if is_accent else 1.5 if not is_off else 1.0)
        pulse_amp = 0.11 if is_accent else 0.065
        pulse_env = math.exp(-beat_t * 16.0)
        pulse = pulse_amp * pulse_env * (
            math.sin(2.0 * math.pi * pulse_freq * beat_t)
            + 0.35 * math.sin(2.0 * math.pi * pulse_freq * 2.0 * beat_t)
        )

        # Micro-pulso corchea muy sutil para sensación de actualidad
        eighth_sec = BEAT_SEC * 0.5
        eighth_t = t % eighth_sec
        tick = 0.028 * math.exp(-eighth_t * 42.0) * math.sin(2.0 * math.pi * 880.0 * eighth_t)

        sample = (pad + bass + pulse + tick) * 0.45
        sample = max(-0.95, min(0.95, sample))
        frames.extend(struct.pack("<h", int(sample * 32767)))

    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(bytes(frames))


def main() -> None:
    out_mp3 = Path(__file__).resolve().parents[1] / "assets" / "news-bed.mp3"
    out_mp3.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as tmpdir:
        raw_wav = Path(tmpdir) / "raw_bed.wav"
        render_bed_wav(raw_wav)
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(raw_wav),
                "-af",
                "highpass=f=65,lowpass=f=1850,aecho=0.8:0.7:38:0.22,loudnorm=I=-24:TP=-2:LRA=7",
                "-ar",
                "44100",
                "-ac",
                "1",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "128k",
                str(out_mp3),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    if not out_mp3.exists() or os.path.getsize(out_mp3) < 10000:
        raise RuntimeError(f"No se pudo generar {out_mp3}")

    print(f"OK news-bed generado ({os.path.getsize(out_mp3)} bytes): {out_mp3}")


if __name__ == "__main__":
    main()
