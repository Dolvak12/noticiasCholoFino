import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const PIPER_SCRIPT_PATH = resolve(PIPELINE_ROOT, 'scripts/tts_piper.py');
const ASSETS_DIR = resolve(PIPELINE_ROOT, 'assets');
const CACHED_OUTRO_PATH = resolve(ASSETS_DIR, 'outro-cholofino.mp3');

export const CHOLOFINO_OUTRO_TEXT =
  'Esto fue Cholofino Noticias Cuenca. Lee la nota completa y verifica la fuente en el primer comentario.';

export interface VideoGenerateInput {
  repoRoot: string;
  webPublicDir: string;
  slug: string;
  title: string;
  hook: string;
  narration: string;
  keyPoints: string[];
  categoryLabel: string;
  zone: string;
  badge: string;
  sourceName: string;
  primaryPhotoPath: string;
  secondaryPhotoPath: string;
  voice?: string;
}

export interface VideoGenerateResult {
  videoAbsolutePath: string;
  durationSeconds: number;
  voice: string;
}

export interface LoadedFonts {
  serifBold: Buffer;
  sansRegular: Buffer;
  sansBold: Buffer;
}

export interface CaptionSegment {
  text: string;
  start: number;
  end: number;
}

let cachedFonts: LoadedFonts | null = null;

export function loadFonts(): LoadedFonts {
  if (cachedFonts) return cachedFonts;
  const playfairPkg = dirname(require.resolve('@fontsource/playfair-display/package.json'));
  const outfitPkg = dirname(require.resolve('@fontsource/outfit/package.json'));
  cachedFonts = {
    serifBold: readFileSync(resolve(playfairPkg, 'files/playfair-display-latin-700-normal.woff')),
    sansRegular: readFileSync(resolve(outfitPkg, 'files/outfit-latin-400-normal.woff')),
    sansBold: readFileSync(resolve(outfitPkg, 'files/outfit-latin-700-normal.woff')),
  };
  return cachedFonts;
}

export function cleanSatoriText(str: string): string {
  return String(str || '')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .trim();
}

function cleanNarrationForTts(str: string): string {
  return String(str || '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/^(?:lee\s+en\s+espa[ñn]ol[^:]*:\s*)/i, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[→➔➜•|]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitBodyAndOutro(rawNarration: string): { bodyNarration: string; outroNarration: string } {
  const cleaned = cleanNarrationForTts(rawNarration);
  const stripped = cleaned
    .replace(
      /Esto fue Cholofino Noticias[^.]*\.(?:\s*Lee la nota completa[^.]*\.)?/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();

  return {
    bodyNarration: stripped.length >= 25 ? stripped : cleaned,
    outroNarration: CHOLOFINO_OUTRO_TEXT,
  };
}

export async function renderSatoriPng(
  node: Parameters<typeof satori>[0],
  outPath: string,
  fonts: LoadedFonts,
  width = 1080,
  height = 1920
): Promise<void> {
  const svg = await satori(node, {
    width,
    height,
    fonts: [
      { name: 'Playfair Display', data: fonts.serifBold, weight: 700, style: 'normal' },
      { name: 'Outfit', data: fonts.sansRegular, weight: 400, style: 'normal' },
      { name: 'Outfit', data: fonts.sansBold, weight: 700, style: 'normal' },
    ],
  });
  const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
  await sharp(pngBuf).png({ compressionLevel: 9 }).toFile(outPath);
}

export async function renderTickerStripPng(
  tickerText: string,
  outPath: string,
  fonts: LoadedFonts
): Promise<void> {
  const clean = cleanSatoriText(tickerText).toUpperCase();
  const width = Math.max(2200, clean.length * 19 + 240);
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: `${width}px`,
          height: '68px',
          display: 'flex',
          alignItems: 'center',
          padding: '0 40px',
          fontFamily: 'Outfit',
          fontSize: '25px',
          fontWeight: 700,
          letterSpacing: '0.09em',
          color: '#F8FAFC',
          backgroundColor: 'transparent',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: '22px',
                whiteSpace: 'nowrap',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: '#DC2626',
                      color: '#FFFFFF',
                      padding: '6px 14px',
                      borderRadius: '6px',
                      fontSize: '20px',
                    },
                    children: 'EN VIVO · CUENCA',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: { color: '#FBBF24' },
                    children: clean,
                  },
                },
              ],
            },
          },
        ],
      },
    },
    outPath,
    fonts,
    width,
    68
  );
}

export async function renderProgressBarPng(outPath: string): Promise<void> {
  await sharp({
    create: {
      width: 1080,
      height: 10,
      channels: 4,
      background: { r: 220, g: 38, b: 38, alpha: 1 },
    },
  })
    .png()
    .toFile(outPath);
}

export function generateSegmentedCaptionsAss(segments: CaptionSegment[], outAssPath: string): void {
  const header = `[Script Info]
Title: Cholofino Broadcast Captions
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,46,&H0024BFFB,&H00FFFFFF,&H00000000,&HAA0B1120,-1,0,0,0,100,100,0,0,3,10,0,2,80,80,225,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  function toAssTime(sec: number): string {
    const clamped = Math.max(0, sec);
    const h = Math.floor(clamped / 3600);
    const m = Math.floor((clamped % 3600) / 60);
    const s = Math.floor(clamped % 60);
    const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  const lines: string[] = [];

  for (const seg of segments) {
    const rawWords = seg.text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (rawWords.length === 0 || seg.end <= seg.start) continue;

    const weights = rawWords.map((w) => {
      let wt = Math.max(2, w.length);
      if (/[.!?]$/.test(w)) wt += 6;
      else if (/[,;:]$/.test(w)) wt += 3;
      return wt;
    });
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const usableDuration = Math.max(0.8, seg.end - seg.start);
    let cursor = seg.start;

    for (let i = 0; i < rawWords.length; i += 4) {
      const chunkWords = rawWords.slice(i, i + 4);
      const chunkWeights = weights.slice(i, i + 4);
      const chunkWeight = chunkWeights.reduce((a, b) => a + b, 0);
      const chunkDur = (chunkWeight / totalWeight) * usableDuration;
      const start = cursor;
      const end = Math.min(seg.end, cursor + chunkDur);
      cursor = end;

      const lineCs = Math.max(40, Math.round((end - start) * 100));
      let usedCs = 0;
      const karaokeParts = chunkWords.map((word, wIdx) => {
        const cleanW = word.replace(/\{|\}/g, '').toUpperCase();
        const isLast = wIdx === chunkWords.length - 1;
        const wCs = isLast
          ? Math.max(10, lineCs - usedCs)
          : Math.max(10, Math.round((chunkWeights[wIdx] / chunkWeight) * lineCs));
        usedCs += wCs;
        return `{\\kf${wCs}}${cleanW}`;
      });

      lines.push(
        `Dialogue: 0,${toAssTime(start)},${toAssTime(end)},Default,,0,0,0,,${karaokeParts.join(' ')}`
      );
    }
  }

  writeFileSync(outAssPath, header + lines.join('\n') + '\n', 'utf-8');
}

async function synthesizeWithGeminiTts(
  pureText: string,
  voiceName: string,
  workDir: string,
  tag: string,
  outMp3Path: string
): Promise<boolean> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const cleanText = cleanNarrationForTts(pureText);
  if (!apiKey || !cleanText) return false;

  const ttsModels = ['gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];
  const geminiVoice = voiceName === 'es-EC-AndreaNeural' ? 'Aoede' : 'Orus';

  for (const model of ttsModels) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: cleanText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: geminiVoice } },
            },
          },
        }),
      });

      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
        }>;
      };
      const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inline?.data) continue;

      const audioBuf = Buffer.from(inline.data, 'base64');
      const mime = (inline.mimeType || '').toLowerCase();

      if (mime.includes('wav')) {
        const rawWav = resolve(workDir, `raw-gemini-${tag}.wav`);
        writeFileSync(rawWav, audioBuf);
        execFileSync(
          'ffmpeg',
          ['-y', '-i', rawWav, '-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', outMp3Path],
          { stdio: 'pipe' }
        );
        return true;
      }

      if (mime.includes('l16') || mime.includes('pcm')) {
        const rateMatch = mime.match(/rate=(\d+)/);
        const rate = rateMatch?.[1] || '24000';
        const rawPcm = resolve(workDir, `raw-gemini-${tag}.pcm`);
        writeFileSync(rawPcm, audioBuf);
        execFileSync(
          'ffmpeg',
          [
            '-y',
            '-f',
            's16le',
            '-ar',
            rate,
            '-ac',
            '1',
            '-i',
            rawPcm,
            '-ar',
            '24000',
            '-ac',
            '1',
            '-c:a',
            'libmp3lame',
            '-b:a',
            '128k',
            outMp3Path,
          ],
          { stdio: 'pipe' }
        );
        return true;
      }
    } catch {
      // Probar siguiente modelo TTS
    }
  }
  return false;
}

function synthesizeWithWindowsSapi(
  scriptPath: string,
  workDir: string,
  tag: string,
  outMp3Path: string
): void {
  const rawWav = resolve(workDir, `sapi-${tag}.wav`);
  const psCommand = `
    Add-Type -AssemblyName System.Speech;
    $syn = New-Object System.Speech.Synthesis.SpeechSynthesizer;
    $es = $syn.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'es-*' } | Select-Object -First 1;
    if ($es) { $syn.SelectVoice($es.VoiceInfo.Name) };
    $syn.Rate = 1;
    $syn.SetOutputToWaveFile('${rawWav.replace(/'/g, "''")}');
    $txt = Get-Content -Raw -Encoding UTF8 '${scriptPath.replace(/'/g, "''")}';
    $syn.Speak($txt);
    $syn.Dispose();
  `;
  execFileSync('powershell', ['-NoProfile', '-Command', psCommand], { stdio: 'pipe' });
  execFileSync(
    'ffmpeg',
    ['-y', '-i', rawWav, '-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', outMp3Path],
    { stdio: 'pipe' }
  );
}

export async function synthesizeSpeechClip(
  text: string,
  voice: string,
  workDir: string,
  tag: string,
  outMp3Path: string
): Promise<string> {
  const scriptPath = resolve(workDir, `${tag}.txt`);
  const cleanText = cleanNarrationForTts(text);
  writeFileSync(scriptPath, cleanText, 'utf-8');

  const okGemini = await synthesizeWithGeminiTts(cleanText, voice, workDir, tag, outMp3Path);
  if (okGemini && existsSync(outMp3Path)) {
    return 'gemini-tts-ecuador';
  }

  try {
    const piperWav = resolve(workDir, `piper-${tag}.wav`);
    execFileSync(
      'python',
      [PIPER_SCRIPT_PATH, '--text-file', scriptPath, '--out-wav', piperWav],
      { stdio: 'pipe', env: process.env }
    );
    if (existsSync(piperWav)) {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-i',
          piperWav,
          '-ar',
          '24000',
          '-ac',
          '1',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '128k',
          outMp3Path,
        ],
        { stdio: 'pipe' }
      );
      if (existsSync(outMp3Path)) return 'piper-tts-offline';
    }
  } catch {
    // Fallback a SAPI5 local
  }

  synthesizeWithWindowsSapi(scriptPath, workDir, tag, outMp3Path);
  if (!existsSync(outMp3Path)) {
    throw new Error(`No se pudo sintetizar pista de voz (${tag})`);
  }
  return 'windows-sapi-es';
}

export function probeAudioDuration(audioPath: string): number {
  const raw = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      audioPath,
    ],
    { encoding: 'utf-8' }
  ).trim();
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`No se pudo medir duración del audio: "${raw}"`);
  }
  return parsed;
}

export function watermarkHeader(logoDataUri: string, tagText: string, stepLabel?: string) {
  return {
    type: 'div',
    props: {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        width: '100%',
      },
      children: [
        {
          type: 'div',
          props: {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: '16px',
              backgroundColor: 'rgba(11, 17, 32, 0.90)',
              padding: '14px 22px',
              borderRadius: '16px',
              border: '2px solid rgba(251, 191, 36, 0.35)',
            },
            children: [
              ...(logoDataUri
                ? [
                    {
                      type: 'img',
                      props: {
                        src: logoDataUri,
                        width: 56,
                        height: 56,
                        style: { width: '56px', height: '56px', borderRadius: '12px' },
                      },
                    },
                  ]
                : []),
              {
                type: 'div',
                props: {
                  style: { display: 'flex', flexDirection: 'column' },
                  children: [
                    {
                      type: 'div',
                      props: {
                        style: {
                          fontFamily: 'Playfair Display',
                          fontSize: '30px',
                          fontWeight: 700,
                          color: '#FFFFFF',
                          letterSpacing: '0.04em',
                        },
                        children: 'CHOLOFINO',
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          fontSize: '14px',
                          fontWeight: 700,
                          color: '#FBBF24',
                          letterSpacing: '0.14em',
                          textTransform: 'uppercase',
                        },
                        children: 'NOTICIAS CUENCA',
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
        {
          type: 'div',
          props: {
            style: { display: 'flex', alignItems: 'center', gap: '10px' },
            children: [
              ...(stepLabel
                ? [
                    {
                      type: 'div',
                      props: {
                        style: {
                          backgroundColor: 'rgba(11, 17, 32, 0.88)',
                          color: '#FBBF24',
                          border: '2px solid rgba(251, 191, 36, 0.45)',
                          padding: '12px 16px',
                          borderRadius: '12px',
                          fontSize: '21px',
                          fontWeight: 700,
                        },
                        children: stepLabel,
                      },
                    },
                  ]
                : []),
              {
                type: 'div',
                props: {
                  style: {
                    backgroundColor: '#B91C1C',
                    color: '#FFFFFF',
                    padding: '12px 20px',
                    borderRadius: '12px',
                    fontSize: '22px',
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                  },
                  children: cleanSatoriText(tagText),
                },
              },
            ],
          },
        },
      ],
    },
  };
}

/**
 * Renderiza un Reel/Video vertical broadcast 1080x1920 (9:16) con:
 * - Locución limpia sin instrucciones habladas y cierre institucional cacheado
 * - 4 escenas dinámicas con fondos fotográficos, transiciones xfade y cama sonora sutil
 * - Marca de agua permanente Sombrero Andino Minimal y subtítulos quemados sincronizados
 */
export async function generateNewsVideo(input: VideoGenerateInput): Promise<VideoGenerateResult> {
  const voice = input.voice || process.env.TTS_VOICE?.trim() || 'es-EC-LuisNeural';
  const videosDir = resolve(input.repoRoot, 'apps/pipeline/out/videos');
  const workDir = resolve(input.repoRoot, 'apps/pipeline/out/tmp-video', input.slug);
  if (!existsSync(videosDir)) mkdirSync(videosDir, { recursive: true });
  if (!existsSync(ASSETS_DIR)) mkdirSync(ASSETS_DIR, { recursive: true });
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const { bodyNarration, outroNarration } = splitBodyAndOutro(input.narration);
  const bodyAudioFile = resolve(workDir, 'body.mp3');
  const outroWorkFile = resolve(workDir, 'outro.mp3');
  const combinedVoiceFile = resolve(workDir, 'voice.mp3');
  const assFile = resolve(workDir, 'subtitles.ass');

  // 1. Sintetizar cuerpo de noticia (SOLO texto puro de locución, nunca instrucciones)
  const usedVoiceLabel = await synthesizeSpeechClip(
    bodyNarration,
    voice,
    workDir,
    'body',
    bodyAudioFile
  );

  // 2. Reutilizar o generar una sola vez el cierre de marca Cholofino
  if (!existsSync(CACHED_OUTRO_PATH)) {
    await synthesizeSpeechClip(outroNarration, voice, workDir, 'outro', CACHED_OUTRO_PATH);
  }
  copyFileSync(CACHED_OUTRO_PATH, outroWorkFile);

  const bodyDuration = probeAudioDuration(bodyAudioFile);
  const outroDuration = probeAudioDuration(outroWorkFile);
  const pauseSec = 0.25;

  // Concatenar cuerpo + pausa breve + cierre con formato uniforme 24kHz mono
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      bodyAudioFile,
      '-f',
      'lavfi',
      '-t',
      pauseSec.toFixed(2),
      '-i',
      'anullsrc=r=24000:cl=mono',
      '-i',
      outroWorkFile,
      '-filter_complex',
      '[0:a]aresample=24000[a0];[2:a]aresample=24000[a2];[a0][1:a][a2]concat=n=3:v=0:a=1[aout]',
      '-map',
      '[aout]',
      '-ar',
      '24000',
      '-ac',
      '1',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      combinedVoiceFile,
    ],
    { stdio: 'pipe' }
  );

  // 3. Subtítulos sincronizados exactamente con cada segmento hablado
  const outroStart = bodyDuration + pauseSec;
  generateSegmentedCaptionsAss(
    [
      { text: bodyNarration, start: 0.12, end: Math.max(1.0, bodyDuration - 0.05) },
      { text: outroNarration, start: outroStart, end: outroStart + outroDuration },
    ],
    assFile
  );

  // 4. Calibrar duraciones exactas de 4 escenas compensando xfade (0.40s)
  const xf = 0.4;
  const bodyTargetTotal = outroStart + 3 * xf;
  const d1 = Number((bodyTargetTotal * 0.28).toFixed(2));
  const d2 = Number((bodyTargetTotal * 0.39).toFixed(2));
  const d3 = Number((bodyTargetTotal - d1 - d2).toFixed(2));
  const d4 = Number((outroDuration + 0.65).toFixed(2));

  const o1 = Number((d1 - xf).toFixed(2));
  const o2 = Number((o1 + d2 - xf).toFixed(2));
  const o3 = Number((o2 + d3 - xf).toFixed(2));
  const totalDuration = Number((o3 + d4).toFixed(2));

  const fonts = loadFonts();
  const logoPath = resolve(input.webPublicDir, 'images/cholofino-logo-512.png');
  let logoSmallUri = '';
  let logoLargeUri = '';
  if (existsSync(logoPath)) {
    const sBuf = await sharp(logoPath).resize(56, 56).png().toBuffer();
    const lBuf = await sharp(logoPath).resize(260, 260).png().toBuffer();
    logoSmallUri = `data:image/png;base64,${sBuf.toString('base64')}`;
    logoLargeUri = `data:image/png;base64,${lBuf.toString('base64')}`;
  }

  // Preparar fondos 1080x1920 para TODAS las escenas (nunca negro plano)
  const bg1Path = resolve(workDir, 'bg1.jpg');
  const bg2Path = resolve(workDir, 'bg2_blur.jpg');
  const bg3Path = resolve(workDir, 'bg3.jpg');
  const bg4Path = resolve(workDir, 'bg4_blur.jpg');

  await sharp(input.primaryPhotoPath)
    .resize(1240, 2200, { fit: 'cover', position: 'attention' })
    .jpeg({ quality: 88 })
    .toFile(bg1Path);

  await sharp(input.primaryPhotoPath)
    .resize(1080, 1920, { fit: 'cover', position: 'attention' })
    .blur(18)
    .modulate({ brightness: 0.32, saturation: 0.85 })
    .jpeg({ quality: 86 })
    .toFile(bg2Path);

  await sharp(input.secondaryPhotoPath)
    .resize(1240, 2200, { fit: 'cover', position: 'attention' })
    .jpeg({ quality: 88 })
    .toFile(bg3Path);

  await sharp(input.secondaryPhotoPath)
    .resize(1080, 1920, { fit: 'cover', position: 'attention' })
    .blur(20)
    .modulate({ brightness: 0.25, saturation: 0.8 })
    .jpeg({ quality: 86 })
    .toFile(bg4Path);

  // Escena 1: Overlay titular gancho
  const overlay1Path = resolve(workDir, 'overlay1.png');
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '80px 56px 380px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(11,17,32,0.58) 0%, rgba(11,17,32,0.06) 32%, rgba(11,17,32,0.88) 78%, rgba(11,17,32,0.96) 100%)',
        },
        children: [
          watermarkHeader(logoSmallUri, `${input.zone} | ${input.badge}`, '1/3'),
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: '18px',
                backgroundColor: 'rgba(11, 17, 32, 0.82)',
                borderLeft: '10px solid #DC2626',
                borderRadius: '20px',
                padding: '32px 34px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignSelf: 'flex-start',
                      backgroundColor: '#DC2626',
                      color: '#FFFFFF',
                      padding: '8px 18px',
                      borderRadius: '8px',
                      fontSize: '21px',
                      fontWeight: 700,
                      letterSpacing: '0.09em',
                      textTransform: 'uppercase',
                    },
                    children: cleanSatoriText(input.categoryLabel),
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: input.title.length > 82 ? '52px' : '60px',
                      fontWeight: 700,
                      lineHeight: 1.12,
                      color: '#FFFFFF',
                    },
                    children: cleanSatoriText(input.title),
                  },
                },
              ],
            },
          },
        ],
      },
    },
    overlay1Path,
    fonts
  );

  // Escena 2: Overlay "EN 3 CLAVES" centrado sin vacío muerto sobre fondo fotográfico difuminado
  const overlay2Path = resolve(workDir, 'overlay2.png');
  const keys = input.keyPoints.slice(0, 3);
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-start',
          gap: '42px',
          padding: '80px 56px 380px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(11,17,32,0.72) 0%, rgba(11,17,32,0.62) 55%, rgba(11,17,32,0.92) 100%)',
        },
        children: [
          watermarkHeader(logoSmallUri, 'EN 3 CLAVES', '2/3'),
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: '26px',
                marginTop: '24px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                      borderBottom: '4px solid #DC2626',
                      paddingBottom: '18px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontFamily: 'Playfair Display',
                            fontSize: '48px',
                            fontWeight: 700,
                            color: '#FBBF24',
                          },
                          children: 'Lo que debes saber hoy',
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '26px',
                            fontWeight: 400,
                            color: '#CBD5E1',
                          },
                          children: cleanSatoriText(`${input.zone} · ${input.categoryLabel}`),
                        },
                      },
                    ],
                  },
                },
                ...keys.map((pt, idx) => ({
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '24px',
                      backgroundColor: 'rgba(15, 23, 42, 0.88)',
                      border: '2px solid rgba(255, 255, 255, 0.14)',
                      borderLeft: '10px solid #DC2626',
                      borderRadius: '20px',
                      padding: '32px 30px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '56px',
                            height: '56px',
                            borderRadius: '28px',
                            backgroundColor: '#DC2626',
                            color: '#FFFFFF',
                            fontSize: '28px',
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          },
                          children: `${idx + 1}`,
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '33px',
                            lineHeight: 1.34,
                            color: '#F8FAFC',
                            fontWeight: 400,
                            flex: 1,
                          },
                          children: cleanSatoriText(pt),
                        },
                      },
                    ],
                  },
                })),
              ],
            },
          },
        ],
      },
    },
    overlay2Path,
    fonts
  );

  // Escena 3: Contexto visual + fuente verificada
  const overlay3Path = resolve(workDir, 'overlay3.png');
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '80px 56px 380px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(11,17,32,0.52) 0%, rgba(11,17,32,0.08) 36%, rgba(11,17,32,0.88) 80%, rgba(11,17,32,0.96) 100%)',
        },
        children: [
          watermarkHeader(logoSmallUri, 'VERIFICADO', '3/3'),
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
                backgroundColor: 'rgba(11, 17, 32, 0.90)',
                border: '2px solid rgba(251, 191, 36, 0.25)',
                borderLeft: '10px solid #FBBF24',
                borderRadius: '20px',
                padding: '34px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '23px',
                      fontWeight: 700,
                      color: '#FBBF24',
                      letterSpacing: '0.09em',
                      textTransform: 'uppercase',
                    },
                    children: cleanSatoriText(`Fuente verificada: ${input.sourceName}`),
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: '40px',
                      fontWeight: 700,
                      lineHeight: 1.22,
                      color: '#FFFFFF',
                    },
                    children: cleanSatoriText(input.hook),
                  },
                },
              ],
            },
          },
        ],
      },
    },
    overlay3Path,
    fonts
  );

  // Escena 4: Cortinilla de cierre Cholofino Noticias Cuenca sobre fondo ambiental
  const overlay4Path = resolve(workDir, 'overlay4.png');
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '170px 64px 390px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(11,17,32,0.78) 0%, rgba(11,17,32,0.72) 50%, rgba(11,17,32,0.92) 100%)',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                width: '180px',
                height: '8px',
                borderRadius: '6px',
                backgroundColor: '#FBBF24',
              },
            },
          },
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '26px',
                textAlign: 'center',
              },
              children: [
                ...(logoLargeUri
                  ? [
                      {
                        type: 'img',
                        props: {
                          src: logoLargeUri,
                          width: 260,
                          height: 260,
                          style: {
                            width: '260px',
                            height: '260px',
                            borderRadius: '52px',
                            border: '6px solid #DC2626',
                          },
                        },
                      },
                    ]
                  : []),
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: '72px',
                      fontWeight: 700,
                      color: '#FFFFFF',
                      letterSpacing: '0.03em',
                    },
                    children: 'Cholofino Noticias',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '26px',
                      fontWeight: 700,
                      color: '#FBBF24',
                      letterSpacing: '0.16em',
                      textTransform: 'uppercase',
                    },
                    children: 'CUENCA - AZUAY - ECUADOR',
                  },
                },
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: {
                backgroundColor: '#DC2626',
                color: '#FFFFFF',
                padding: '22px 34px',
                borderRadius: '14px',
                fontSize: '25px',
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
              },
              children: 'NOTA COMPLETA EN EL PRIMER COMENTARIO',
            },
          },
        ],
      },
    },
    overlay4Path,
    fonts
  );

  // 5. Componer MP4 final en FFmpeg con xfade, barra de progreso animada, cintillo TV y karaoke \kf
  const tickerPath = resolve(workDir, 'ticker.png');
  const progressPath = resolve(workDir, 'progress.png');
  await renderTickerStripPng(
    `CHOLOFINO NOTICIAS CUENCA  ·  ${input.zone.toUpperCase()}  ·  FUENTE: ${input.sourceName}  ·  NOTA COMPLETA EN EL PRIMER COMENTARIO`,
    tickerPath,
    fonts
  );
  await renderProgressBarPng(progressPath);

  const outMp4Path = resolve(videosDir, `${input.slug}.mp4`);
  const f1 = Math.max(30, Math.round(d1 * 30));
  const f3 = Math.max(30, Math.round(d3 * 30));
  const fadeOutStart = Math.max(0.5, totalDuration - 1.2).toFixed(2);
  const totalSecStr = totalDuration.toFixed(2);

  const filterComplex = [
    `[0:v]zoompan=z='min(zoom+0.0007,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${f1}:s=1080x1920:fps=30,format=rgba[bg1]`,
    `[bg1][1:v]overlay=0:0,fps=30,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v1]`,
    `[2:v][3:v]overlay=0:0,fps=30,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v2]`,
    `[4:v]zoompan=z='min(zoom+0.0007,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${f3}:s=1080x1920:fps=30,format=rgba[bg3]`,
    `[bg3][5:v]overlay=0:0,fps=30,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v3]`,
    `[6:v][7:v]overlay=0:0,fps=30,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v4]`,
    `[v1][v2]xfade=transition=fade:duration=${xf.toFixed(2)}:offset=${o1.toFixed(2)}[x12]`,
    `[x12][v3]xfade=transition=fade:duration=${xf.toFixed(2)}:offset=${o2.toFixed(2)}[x123]`,
    `[x123][v4]xfade=transition=fade:duration=${xf.toFixed(2)}:offset=${o3.toFixed(2)},drawbox=x=0:y=1852:w=1080:h=68:color=0x0B1120@0.94:t=fill[basev]`,
    `[basev][10:v]overlay=x='1080-mod(t*145,1080+w)':y=1852:shortest=1[tickv]`,
    `[tickv][11:v]overlay=x='-1080+1080*(t/${totalSecStr})':y=0:shortest=1,ass=subtitles.ass[vout]`,
    `[8:a]apad=pad_dur=1.20,atrim=0:${totalSecStr}[speech]`,
    `[9:a]lowpass=f=240,volume=0.015,afade=t=in:st=0:d=1.0,afade=t=out:st=${fadeOutStart}:d=1.2[bed]`,
    `[speech][bed]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`,
  ].join(';');

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      'bg1.jpg',
      '-i',
      'overlay1.png',
      '-loop',
      '1',
      '-t',
      d2.toFixed(2),
      '-i',
      'bg2_blur.jpg',
      '-loop',
      '1',
      '-t',
      d2.toFixed(2),
      '-i',
      'overlay2.png',
      '-i',
      'bg3.jpg',
      '-i',
      'overlay3.png',
      '-loop',
      '1',
      '-t',
      d4.toFixed(2),
      '-i',
      'bg4_blur.jpg',
      '-loop',
      '1',
      '-t',
      d4.toFixed(2),
      '-i',
      'overlay4.png',
      '-i',
      'voice.mp3',
      '-f',
      'lavfi',
      '-t',
      totalSecStr,
      '-i',
      'aevalsrc=0.14*sin(2*PI*110*t)+0.09*sin(2*PI*164.81*t)+0.06*sin(2*PI*220*t):s=24000:c=mono',
      '-loop',
      '1',
      '-t',
      totalSecStr,
      '-i',
      'ticker.png',
      '-loop',
      '1',
      '-t',
      totalSecStr,
      '-i',
      'progress.png',
      '-filter_complex',
      filterComplex,
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '22',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      outMp4Path,
    ],
    {
      cwd: workDir,
      stdio: 'inherit',
    }
  );

  // Limpiar temporales intermedios dejando solo el MP4 final
  rmSync(workDir, { recursive: true, force: true });

  return {
    videoAbsolutePath: outMp4Path,
    durationSeconds: Number(totalDuration.toFixed(2)),
    voice: usedVoiceLabel,
  };
}
