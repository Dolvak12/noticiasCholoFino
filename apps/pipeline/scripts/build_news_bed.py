import argparse
import math
import os
import struct
import subprocess
import tempfile
import wave
from pathlib import Path

SAMPLE_RATE = 44100
DURATION_SEC = 60.0

TONE_PRESETS = {
    "city": {
        "bpm": 112.0,
        "pad_gain": 0.12,
        "pulse_accent": 0.11,
        "pulse_soft": 0.065,
        "tick_gain": 0.028,
        "lowpass": 1850,
        "chords": [
            (110.00, [220.00, 261.63, 329.63, 493.88]),  # Am9
            (87.31,  [174.61, 220.00, 261.63, 329.63]),  # Fmaj7
            (130.81, [261.63, 329.63, 392.00, 587.33]),  # Cadd9
            (98.00,  [196.00, 246.94, 293.66, 329.63]),  # G6
        ],
    },
    "breaking": {
        "bpm": 122.0,
        "pad_gain": 0.10,
        "pulse_accent": 0.15,
        "pulse_soft": 0.095,
        "tick_gain": 0.042,
        "lowpass": 2150,
        "chords": [
            (73.42,  [146.83, 174.61, 220.00, 293.66]),  # Dm
            (116.54, [174.61, 233.08, 293.66, 349.23]),  # Bb
            (98.00,  [196.00, 233.08, 293.66, 392.00]),  # Gm
            (110.00, [220.00, 277.18, 329.63, 392.00]),  # A7
        ],
    },
    "sports": {
        "bpm": 126.0,
        "pad_gain": 0.11,
        "pulse_accent": 0.145,
        "pulse_soft": 0.09,
        "tick_gain": 0.036,
        "lowpass": 2250,
        "chords": [
            (130.81, [261.63, 329.63, 392.00, 523.25]),  # C
            (98.00,  [196.00, 246.94, 293.66, 392.00]),  # G
            (110.00, [220.00, 261.63, 329.63, 440.00]),  # Am
            (87.31,  [174.61, 220.00, 261.63, 349.23]),  # F
        ],
    },
    "culture": {
        "bpm": 98.0,
        "pad_gain": 0.14,
        "pulse_accent": 0.085,
        "pulse_soft": 0.05,
        "tick_gain": 0.018,
        "lowpass": 1650,
        "chords": [
            (98.00,  [196.00, 246.94, 293.66, 369.99]),  # Gmaj7
            (82.41,  [164.81, 196.00, 246.94, 293.66]),  # Em7
            (130.81, [261.63, 329.63, 392.00, 493.88]),  # Cmaj7
            (73.42,  [146.83, 220.00, 246.94, 369.99]),  # D6
        ],
    },
}


def render_bed_wav(out_wav: Path, tone: str = "city") -> None:
    preset = TONE_PRESETS.get(tone, TONE_PRESETS["city"])
    bpm = float(preset["bpm"])
    beat_sec = 60.0 / bpm
    chords = preset["chords"]
    pad_gain = float(preset["pad_gain"])
    pulse_accent = float(preset["pulse_accent"])
    pulse_soft = float(preset["pulse_soft"])
    tick_gain = float(preset["tick_gain"])

    total_samples = int(SAMPLE_RATE * DURATION_SEC)
    bar_sec = 4.0 * beat_sec
    frames = bytearray()

    for i in range(total_samples):
        t = i / SAMPLE_RATE
        bar_idx = int(t / bar_sec)
        chord_bass, chord_notes = chords[bar_idx % len(chords)]

        bar_pos = (t % bar_sec) / bar_sec
        chord_env = 0.72 + 0.28 * math.sin(math.pi * bar_pos)

        pad = 0.0
        for idx, freq in enumerate(chord_notes):
            detune = 1.0 + (idx - 1.5) * 0.0012
            pad += pad_gain * math.sin(2.0 * math.pi * freq * detune * t)
            pad += 0.03 * math.sin(2.0 * math.pi * freq * 2.0 * t)
        pad *= chord_env

        bass = 0.16 * math.sin(2.0 * math.pi * chord_bass * t) * (0.8 + 0.2 * chord_env)

        beat_num = int(t / beat_sec)
        beat_t = t - beat_num * beat_sec
        is_accent = (beat_num % 4) == 0
        is_off = (beat_num % 2) == 1
        pulse_freq = chord_notes[0] * (2.0 if is_accent else 1.5 if not is_off else 1.0)
        pulse_amp = pulse_accent if is_accent else pulse_soft
        pulse_env = math.exp(-beat_t * 16.0)
        pulse = pulse_amp * pulse_env * (
            math.sin(2.0 * math.pi * pulse_freq * beat_t)
            + 0.35 * math.sin(2.0 * math.pi * pulse_freq * 2.0 * beat_t)
        )

        eighth_sec = beat_sec * 0.5
        eighth_t = t % eighth_sec
        tick = tick_gain * math.exp(-eighth_t * 42.0) * math.sin(2.0 * math.pi * 880.0 * eighth_t)

        sample = (pad + bass + pulse + tick) * 0.45
        sample = max(-0.95, min(0.95, sample))
        frames.extend(struct.pack("<h", int(sample * 32767)))

    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(bytes(frames))


def main() -> None:
    parser = argparse.ArgumentParser(description="Genera base musical broadcast libre de derechos por tono.")
    parser.add_argument("--tone", choices=sorted(TONE_PRESETS.keys()), default="city")
    parser.add_argument(
        "--out",
        default=str(Path(__file__).resolve().parents[1] / "assets" / "news-bed.mp3"),
    )
    args = parser.parse_args()

    out_mp3 = Path(args.out).resolve()
    out_mp3.parent.mkdir(parents=True, exist_ok=True)
    lowpass = int(TONE_PRESETS[args.tone]["lowpass"])

    with tempfile.TemporaryDirectory() as tmpdir:
        raw_wav = Path(tmpdir) / "raw_bed.wav"
        render_bed_wav(raw_wav, args.tone)
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(raw_wav),
                "-af",
                f"highpass=f=65,lowpass=f={lowpass},aecho=0.8:0.7:38:0.22,loudnorm=I=-24:TP=-2:LRA=7",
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

    print(f"OK news-bed ({args.tone}) generado ({os.path.getsize(out_mp3)} bytes): {out_mp3}")


if __name__ == "__main__":
    main()
