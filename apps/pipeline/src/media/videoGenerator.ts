import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const TTS_SCRIPT_PATH = resolve(PIPELINE_ROOT, 'scripts/tts_ecuador.py');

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

interface LoadedFonts {
  serifBold: Buffer;
  sansRegular: Buffer;
  sansBold: Buffer;
}

let cachedFonts: LoadedFonts | null = null;

function loadFonts(): LoadedFonts {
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

function cleanSatoriText(str: string): string {
  return String(str || '')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .trim();
}

async function renderSatoriPng(
  node: Parameters<typeof satori>[0],
  outPath: string,
  fonts: LoadedFonts
): Promise<void> {
  const svg = await satori(node, {
    width: 1080,
    height: 1920,
    fonts: [
      { name: 'Playfair Display', data: fonts.serifBold, weight: 700, style: 'normal' },
      { name: 'Outfit', data: fonts.sansRegular, weight: 400, style: 'normal' },
      { name: 'Outfit', data: fonts.sansBold, weight: 700, style: 'normal' },
    ],
  });
  const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
  await sharp(pngBuf).png({ compressionLevel: 9 }).toFile(outPath);
}

function generateTimedCaptionsAss(
  narration: string,
  durationSeconds: number,
  outAssPath: string
): void {
  const header = `[Script Info]
Title: Cholofino Broadcast Captions
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,48,&H00FFFFFF,&H0000FFFF,&H00000000,&H990B1120,-1,0,0,0,100,100,0,0,3,3,0,2,85,85,270,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const rawWords = narration.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (rawWords.length === 0) {
    writeFileSync(outAssPath, header, 'utf-8');
    return;
  }

  const weights = rawWords.map((w) => {
    let wt = Math.max(2, w.length);
    if (/[.!?]$/.test(w)) wt += 6;
    else if (/[,;:]$/.test(w)) wt += 3;
    return wt;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const usableDuration = Math.max(2, durationSeconds - 0.35);
  let cursor = 0.15;

  function toAssTime(sec: number): string {
    const clamped = Math.max(0, sec);
    const h = Math.floor(clamped / 3600);
    const m = Math.floor((clamped % 3600) / 60);
    const s = Math.floor(clamped % 60);
    const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  const lines: string[] = [];
  for (let i = 0; i < rawWords.length; i += 4) {
    const chunkWords = rawWords.slice(i, i + 4);
    const chunkWeight = weights.slice(i, i + 4).reduce((a, b) => a + b, 0);
    const chunkDur = (chunkWeight / totalWeight) * usableDuration;
    const start = cursor;
    const end = Math.min(durationSeconds, cursor + chunkDur);
    cursor = end;
    const caption = chunkWords.join(' ').replace(/\{|\}/g, '').toUpperCase();
    lines.push(`Dialogue: 0,${toAssTime(start)},${toAssTime(end)},Default,,0,0,0,,${caption}`);
  }

  writeFileSync(outAssPath, header + lines.join('\n') + '\n', 'utf-8');
}

async function synthesizeWithGeminiTts(
  narration: string,
  voiceName: string,
  workDir: string,
  outMp3Path: string
): Promise<boolean> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return false;

  const ttsModels = ['gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];
  const geminiVoice = voiceName === 'es-EC-AndreaNeural' ? 'Aoede' : 'Orus';

  for (const model of ttsModels) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      const prompt = `Lee en español de Ecuador (Cuenca), con voz clara, sobria y ágil de locutor profesional de noticiero: ${narration}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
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
        const rawWav = resolve(workDir, 'raw-gemini.wav');
        writeFileSync(rawWav, audioBuf);
        execFileSync('ffmpeg', ['-y', '-i', rawWav, '-c:a', 'libmp3lame', '-b:a', '128k', outMp3Path], {
          stdio: 'pipe',
        });
        return true;
      }

      if (mime.includes('l16') || mime.includes('pcm')) {
        const rateMatch = mime.match(/rate=(\d+)/);
        const rate = rateMatch?.[1] || '24000';
        const rawPcm = resolve(workDir, 'raw-gemini.pcm');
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
  outMp3Path: string
): void {
  const rawWav = resolve(workDir, 'sapi.wav');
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
  execFileSync('ffmpeg', ['-y', '-i', rawWav, '-c:a', 'libmp3lame', '-b:a', '128k', outMp3Path], {
    stdio: 'pipe',
  });
}

function probeAudioDuration(audioPath: string): number {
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

function watermarkHeader(logoDataUri: string, tagText: string) {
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
              backgroundColor: 'rgba(11, 17, 32, 0.88)',
              padding: '14px 24px',
              borderRadius: '16px',
              border: '2px solid rgba(255,255,255,0.22)',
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
                          fontSize: '15px',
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
            style: {
              backgroundColor: '#B91C1C',
              color: '#FFFFFF',
              padding: '12px 22px',
              borderRadius: '12px',
              fontSize: '24px',
              fontWeight: 700,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
            },
            children: cleanSatoriText(tagText),
          },
        },
      ],
    },
  };
}

/**
 * Renderiza un Reel/Video vertical broadcast 1080x1920 (9:16) con:
 * - Voz neuronal de Ecuador (es-EC-LuisNeural)
 * - 4 escenas (Gancho, En 3 Claves, Contexto + fuente, Cierre Cholofino Noticias Cuenca)
 * - Marca de agua permanente Sombrero Andino Minimal y subtítulos quemados
 */
export async function generateNewsVideo(input: VideoGenerateInput): Promise<VideoGenerateResult> {
  const voice = input.voice || process.env.TTS_VOICE?.trim() || 'es-EC-LuisNeural';
  const videosDir = resolve(input.repoRoot, 'apps/pipeline/out/videos');
  const workDir = resolve(input.repoRoot, 'apps/pipeline/out/tmp-video', input.slug);
  if (!existsSync(videosDir)) mkdirSync(videosDir, { recursive: true });
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const scriptFile = resolve(workDir, 'narration.txt');
  const audioFile = resolve(workDir, 'voice.mp3');
  const srtFile = resolve(workDir, 'voice.srt');
  const assFile = resolve(workDir, 'subtitles.ass');

  writeFileSync(scriptFile, input.narration.trim(), 'utf-8');

  // 1. Sintetizar voz neuronal (Gemini TTS oficial -> fallback edge-tts -> fallback local SAPI5)
  let usedVoiceLabel = voice;
  let audioReady = await synthesizeWithGeminiTts(input.narration.trim(), voice, workDir, audioFile);
  if (audioReady) {
    usedVoiceLabel = 'gemini-tts-ecuador';
  } else {
    try {
      execFileSync(
        'python',
        [
          TTS_SCRIPT_PATH,
          '--text-file',
          scriptFile,
          '--voice',
          voice,
          '--out-audio',
          audioFile,
          '--out-srt',
          srtFile,
        ],
        {
          stdio: 'pipe',
          env: process.env,
        }
      );
      audioReady = existsSync(audioFile);
    } catch {
      synthesizeWithWindowsSapi(scriptFile, workDir, audioFile);
      usedVoiceLabel = 'windows-sapi-es';
      audioReady = existsSync(audioFile);
    }
  }

  if (!audioReady) {
    throw new Error('No se pudo sintetizar la pista de voz');
  }

  const audioDuration = probeAudioDuration(audioFile);
  generateTimedCaptionsAss(input.narration.trim(), audioDuration, assFile);

  // Duraciones calibradas: las primeras 3 escenas cubren la noticia; la 4ta cubre el cierre
  const d4 = 4.5;
  const bodyDuration = Math.max(12, audioDuration - d4 + 0.6);
  const d1 = Number((bodyDuration * 0.28).toFixed(2));
  const d2 = Number((bodyDuration * 0.4).toFixed(2));
  const d3 = Number((bodyDuration - d1 - d2).toFixed(2));
  const totalDuration = d1 + d2 + d3 + d4;

  const fonts = loadFonts();
  const logoPath = resolve(input.webPublicDir, 'images/cholofino-logo-512.png');
  let logoSmallUri = '';
  let logoLargeUri = '';
  if (existsSync(logoPath)) {
    const sBuf = await sharp(logoPath).resize(56, 56).png().toBuffer();
    const lBuf = await sharp(logoPath).resize(280, 280).png().toBuffer();
    logoSmallUri = `data:image/png;base64,${sBuf.toString('base64')}`;
    logoLargeUri = `data:image/png;base64,${lBuf.toString('base64')}`;
  }

  // Preparar fondos 1080x1920 para Ken Burns sin errores de aspect ratio
  const bg1Path = resolve(workDir, 'bg1.jpg');
  const bg3Path = resolve(workDir, 'bg3.jpg');
  await sharp(input.primaryPhotoPath)
    .resize(1240, 2200, { fit: 'cover', position: 'attention' })
    .jpeg({ quality: 88 })
    .toFile(bg1Path);
  await sharp(input.secondaryPhotoPath)
    .resize(1240, 2200, { fit: 'cover', position: 'attention' })
    .jpeg({ quality: 88 })
    .toFile(bg3Path);

  // Escena 1: Overlay transparente (marca de agua + titular gancho)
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
          padding: '84px 56px 430px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(11,17,32,0.55) 0%, rgba(11,17,32,0.05) 30%, rgba(11,17,32,0.86) 80%, rgba(11,17,32,0.96) 100%)',
        },
        children: [
          watermarkHeader(logoSmallUri, `${input.zone} | ${input.badge}`),
          {
            type: 'div',
            props: {
              style: { display: 'flex', flexDirection: 'column', gap: '20px' },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignSelf: 'flex-start',
                      backgroundColor: '#B91C1C',
                      color: '#FFFFFF',
                      padding: '10px 22px',
                      borderRadius: '8px',
                      fontSize: '24px',
                      fontWeight: 700,
                      letterSpacing: '0.08em',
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
                      fontSize: input.title.length > 82 ? '56px' : '64px',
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

  // Escena 2: Placa editorial "EN 3 CLAVES"
  const scene2Path = resolve(workDir, 'scene2.png');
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
          justifyContent: 'space-between',
          backgroundColor: '#0B1120',
          padding: '84px 56px 430px',
          fontFamily: 'Outfit',
        },
        children: [
          watermarkHeader(logoSmallUri, 'EN 3 CLAVES'),
          {
            type: 'div',
            props: {
              style: { display: 'flex', flexDirection: 'column', gap: '28px' },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: '46px',
                      fontWeight: 700,
                      color: '#FBBF24',
                      borderBottom: '4px solid #B91C1C',
                      paddingBottom: '16px',
                    },
                    children: cleanSatoriText('Lo que debes saber hoy'),
                  },
                },
                ...keys.map((pt, idx) => ({
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '22px',
                      backgroundColor: '#111827',
                      border: '2px solid #1E293B',
                      borderLeft: '8px solid #B91C1C',
                      borderRadius: '18px',
                      padding: '28px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '52px',
                            height: '52px',
                            borderRadius: '26px',
                            backgroundColor: '#B91C1C',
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
                            fontSize: '34px',
                            lineHeight: 1.32,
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
    scene2Path,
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
          padding: '84px 56px 430px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(11,17,32,0.5) 0%, rgba(11,17,32,0.08) 35%, rgba(11,17,32,0.88) 82%, rgba(11,17,32,0.96) 100%)',
        },
        children: [
          watermarkHeader(logoSmallUri, 'VERIFICADO'),
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
                backgroundColor: 'rgba(11, 17, 32, 0.88)',
                borderLeft: '10px solid #FBBF24',
                borderRadius: '18px',
                padding: '32px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '24px',
                      fontWeight: 700,
                      color: '#FBBF24',
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                    },
                    children: cleanSatoriText(`Fuente: ${input.sourceName}`),
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: '42px',
                      fontWeight: 700,
                      lineHeight: 1.2,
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

  // Escena 4: Cortinilla de cierre Cholofino Noticias Cuenca
  const scene4Path = resolve(workDir, 'scene4.png');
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
          backgroundColor: '#0B1120',
          padding: '180px 64px 430px',
          fontFamily: 'Outfit',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                width: '180px',
                height: '10px',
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
                gap: '28px',
                textAlign: 'center',
              },
              children: [
                ...(logoLargeUri
                  ? [
                      {
                        type: 'img',
                        props: {
                          src: logoLargeUri,
                          width: 280,
                          height: 280,
                          style: {
                            width: '280px',
                            height: '280px',
                            borderRadius: '56px',
                            border: '6px solid #B91C1C',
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
                      fontSize: '74px',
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
                      fontSize: '28px',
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
                backgroundColor: '#B91C1C',
                color: '#FFFFFF',
                padding: '22px 34px',
                borderRadius: '14px',
                fontSize: '26px',
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
              },
              children: 'LEE LA NOTA COMPLETA EN EL PRIMER COMENTARIO',
            },
          },
        ],
      },
    },
    scene4Path,
    fonts
  );

  // 2. Componer MP4 final en FFmpeg (cwd = workDir para ruta limpia ass=subtitles.ass)
  const outMp4Path = resolve(videosDir, `${input.slug}.mp4`);
  const f1 = Math.max(30, Math.round(d1 * 30));
  const f3 = Math.max(30, Math.round(d3 * 30));

  const filterComplex = [
    `[0:v]zoompan=z='min(zoom+0.0007,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${f1}:s=1080x1920:fps=30,format=rgba[bg1]`,
    `[bg1][1:v]overlay=0:0,setpts=PTS-STARTPTS,format=yuv420p[v1]`,
    `[2:v]scale=1080:1920,fps=30,setpts=PTS-STARTPTS,format=yuv420p[v2]`,
    `[3:v]zoompan=z='min(zoom+0.0007,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${f3}:s=1080x1920:fps=30,format=rgba[bg3]`,
    `[bg3][4:v]overlay=0:0,setpts=PTS-STARTPTS,format=yuv420p[v3]`,
    `[5:v]scale=1080:1920,fps=30,setpts=PTS-STARTPTS,format=yuv420p[v4]`,
    `[v1][v2][v3][v4]concat=n=4:v=1:a=0,ass=subtitles.ass[vout]`,
    `[6:a]apad=pad_dur=${d4.toFixed(2)},atrim=0:${totalDuration.toFixed(2)},loudnorm=I=-16:TP=-1.5:LRA=11[aout]`,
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
      'scene2.png',
      '-i',
      'bg3.jpg',
      '-i',
      'overlay3.png',
      '-loop',
      '1',
      '-t',
      d4.toFixed(2),
      '-i',
      'scene4.png',
      '-i',
      'voice.mp3',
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
