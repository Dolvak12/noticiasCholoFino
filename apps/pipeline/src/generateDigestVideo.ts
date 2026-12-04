import dotenv from 'dotenv';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, CATEGORY_LABELS, type ArticleFrontmatter } from '@cholofino/shared';
import {
  cleanSatoriText,
  composeBroadcastMp4,
  generateSegmentedCaptionsAss,
  loadFonts,
  probeAudioDuration,
  renderProgressBarPng,
  renderSatoriPng,
  renderTickerStripPng,
  synthesizeSpeechClip,
  watermarkHeader,
  type CaptionSegment,
} from './media/videoGenerator.js';
import { publishVideoToFacebookPage } from './publish/fbPublisher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function toDigestDateStr(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const match = clean.match(/^(.{25,185}?[.!?])(?:\s|$)/);
  return match?.[1] || clean.slice(0, 175);
}

async function main() {
  const files = readdirSync(NEWS_DIR).filter((f) => f.endsWith('.md'));
  const articles: ArticleFrontmatter[] = [];

  for (const f of files) {
    const raw = readFileSync(resolve(NEWS_DIR, f), 'utf-8');
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match?.[1]) continue;
    articles.push(ArticleFrontmatterSchema.parse(YAML.parse(match[1])));
  }

  articles.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  const top3 = articles.slice(0, 3);
  if (top3.length < 3) {
    throw new Error('Se requieren al menos 3 notas publicadas para compilar Cuenca en 60 segundos.');
  }

  const todayStr = toDigestDateStr();
  const slug = `cuenca-en-60-segundos-${todayStr}`;
  const videosDir = resolve(REPO_ROOT, 'apps/pipeline/out/videos');
  const workDir = resolve(REPO_ROOT, 'apps/pipeline/out/tmp-video', slug);
  if (!existsSync(videosDir)) mkdirSync(videosDir, { recursive: true });
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  console.log(`Compilando "Cuenca en 60 segundos" Broadcast Pro con ${top3.length} notas recientes...`);

  const texts = [
    `Cuenca en sesenta segundos. Uno: ${top3[0].title}. ${firstSentence(top3[0].summary)}`,
    `Dos: ${top3[1].title}. ${firstSentence(top3[1].summary)}`,
    `Tres: ${top3[2].title}. ${firstSentence(top3[2].summary)}`,
    'Resumen presentado por Tecñaño Solutions. Esto fue Cholofino Noticias Cuenca. Lee las notas completas en el enlace.',
  ];

  const voice = process.env.TTS_VOICE?.trim() || 'es-EC-LuisNeural';
  const clipFiles: string[] = [];
  const clipDurs: number[] = [];
  let usedVoiceLabel = voice;

  for (let i = 0; i < texts.length; i++) {
    const outClip = resolve(workDir, `seg${i + 1}.mp3`);
    usedVoiceLabel = await synthesizeSpeechClip(texts[i], voice, workDir, `seg${i + 1}`, outClip);
    clipFiles.push(outClip);
    clipDurs.push(probeAudioDuration(outClip));
  }

  // Concatenar los 4 audios con 0.20s de pausa entre bloques
  const combinedVoice = resolve(workDir, 'voice.mp3');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      clipFiles[0],
      '-f',
      'lavfi',
      '-t',
      '0.20',
      '-i',
      'anullsrc=r=24000:cl=mono',
      '-i',
      clipFiles[1],
      '-f',
      'lavfi',
      '-t',
      '0.20',
      '-i',
      'anullsrc=r=24000:cl=mono',
      '-i',
      clipFiles[2],
      '-f',
      'lavfi',
      '-t',
      '0.20',
      '-i',
      'anullsrc=r=24000:cl=mono',
      '-i',
      clipFiles[3],
      '-filter_complex',
      '[0:a]aresample=24000[a0];[2:a]aresample=24000[a2];[4:a]aresample=24000[a4];[6:a]aresample=24000[a6];[a0][1:a][a2][3:a][a4][5:a][a6]concat=n=7:v=0:a=1[aout]',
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
      combinedVoice,
    ],
    { stdio: 'pipe' }
  );

  // Calcular tiempos exactos por bloque para karaoke y xfade
  const gap = 0.2;
  const xf = 0.36;
  const tStarts = [
    0,
    clipDurs[0] + gap,
    clipDurs[0] + gap + clipDurs[1] + gap,
    clipDurs[0] + gap + clipDurs[1] + gap + clipDurs[2] + gap,
  ];

  const captionSegments: CaptionSegment[] = texts.map((t, idx) => ({
    text: t,
    start: tStarts[idx] + (idx === 0 ? 0.08 : 0),
    end: tStarts[idx] + clipDurs[idx],
  }));

  const assFile = resolve(workDir, 'subtitles.ass');
  generateSegmentedCaptionsAss(captionSegments, assFile);

  const d1 = Number((clipDurs[0] + gap + xf).toFixed(2));
  const d2 = Number((clipDurs[1] + gap + xf).toFixed(2));
  const d3 = Number((clipDurs[2] + gap + xf).toFixed(2));
  const d4 = Number((clipDurs[3] + 0.7).toFixed(2));

  const o1 = Number((d1 - xf).toFixed(2));
  const o2 = Number((o1 + d2 - xf).toFixed(2));
  const o3 = Number((o2 + d3 - xf).toFixed(2));
  const totalDuration = Number((o3 + d4).toFixed(2));

  const fonts = loadFonts();
  const logoPath = resolve(WEB_PUBLIC_DIR, 'images/cholofino-logo-512.png');
  let logoSmallUri = '';
  let logoLargeUri = '';
  if (existsSync(logoPath)) {
    const sBuf = await sharp(logoPath).resize(48, 48).png().toBuffer();
    const lBuf = await sharp(logoPath).resize(240, 240).png().toBuffer();
    logoSmallUri = `data:image/png;base64,${sBuf.toString('base64')}`;
    logoLargeUri = `data:image/png;base64,${lBuf.toString('base64')}`;
  }

  // Fondo único limpio por noticia con lower-third cinematográfico
  const fallbackPhoto = resolve(WEB_PUBLIC_DIR, 'images/fallbacks/actualidad.webp');
  for (let i = 0; i < 3; i++) {
    const art = top3[i];
    const rel = (art.mapImage || art.coverImage).replace(/^\//, '');
    const srcPhoto = existsSync(resolve(WEB_PUBLIC_DIR, rel))
      ? resolve(WEB_PUBLIC_DIR, rel)
      : fallbackPhoto;

    await sharp(srcPhoto)
      .resize(1240, 2200, { fit: 'cover', position: 'attention' })
      .jpeg({ quality: 88 })
      .toFile(resolve(workDir, `bg${i + 1}.jpg`));

    const ovPath = resolve(workDir, `overlay${i + 1}.png`);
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
            padding: '68px 48px 360px',
            fontFamily: 'Outfit',
            background:
              'linear-gradient(180deg, rgba(8,13,26,0.52) 0%, rgba(8,13,26,0.02) 30%, rgba(8,13,26,0.10) 56%, rgba(8,13,26,0.88) 82%, rgba(8,13,26,0.96) 100%)',
          },
          children: [
            watermarkHeader(logoSmallUri, 'CUENCA EN 60s', `${i + 1}/3`),
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                  borderLeft: '10px solid #DC2626',
                  paddingLeft: '28px',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        alignSelf: 'flex-start',
                        backgroundColor: '#FBBF24',
                        color: '#080D1A',
                        padding: '7px 16px',
                        borderRadius: '8px',
                        fontSize: '20px',
                        fontWeight: 700,
                        letterSpacing: '0.08em',
                        textTransform: 'uppercase',
                      },
                      children: cleanSatoriText(
                        `CLAVE ${i + 1} · ${CATEGORY_LABELS[art.category]}`
                      ),
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontFamily: 'Playfair Display',
                        fontSize: art.title.length > 80 ? '48px' : '56px',
                        fontWeight: 700,
                        lineHeight: 1.13,
                        color: '#FFFFFF',
                      },
                      children: cleanSatoriText(art.title),
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      ovPath,
      fonts
    );
  }

  const bg4Src = existsSync(resolve(WEB_PUBLIC_DIR, top3[0].coverImage.replace(/^\//, '')))
    ? resolve(WEB_PUBLIC_DIR, top3[0].coverImage.replace(/^\//, ''))
    : fallbackPhoto;

  await sharp(bg4Src)
    .resize(1240, 1920, { fit: 'cover', position: 'attention' })
    .blur(16)
    .modulate({ brightness: 0.26, saturation: 0.85 })
    .jpeg({ quality: 86 })
    .toFile(resolve(workDir, 'bg4_blur.jpg'));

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
          padding: '150px 56px 370px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(8,13,26,0.74) 0%, rgba(8,13,26,0.58) 50%, rgba(8,13,26,0.92) 100%)',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                backgroundColor: 'rgba(249, 115, 22, 0.16)',
                border: '2px solid rgba(251, 191, 36, 0.45)',
                color: '#FBBF24',
                padding: '12px 24px',
                borderRadius: '12px',
                fontSize: '21px',
                fontWeight: 700,
                letterSpacing: '0.08em',
              },
              children: 'PRESENTADO POR TECÑAÑO SOLUTIONS',
            },
          },
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '24px',
                textAlign: 'center',
              },
              children: [
                ...(logoLargeUri
                  ? [
                      {
                        type: 'img',
                        props: {
                          src: logoLargeUri,
                          width: 240,
                          height: 240,
                          style: {
                            width: '240px',
                            height: '240px',
                            borderRadius: '52px',
                            border: '6px solid #FBBF24',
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
                      fontSize: '68px',
                      fontWeight: 700,
                      color: '#FFFFFF',
                    },
                    children: 'Cholofino Noticias',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '25px',
                      fontWeight: 700,
                      color: '#FBBF24',
                      letterSpacing: '0.14em',
                    },
                    children: 'CUENCA EN 60 SEGUNDOS',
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
                padding: '20px 32px',
                borderRadius: '14px',
                fontSize: '24px',
                fontWeight: 700,
              },
              children: 'NOTAS COMPLETAS EN EL ENLACE',
            },
          },
        ],
      },
    },
    resolve(workDir, 'overlay4.png'),
    fonts
  );

  const combinedSources = Array.from(
    new Set(top3.map((a) => a.sourceName))
  ).join(' / ');
  const tickerPath = resolve(workDir, 'ticker.png');
  const progressPath = resolve(workDir, 'progress.png');
  await renderTickerStripPng(
    `CUENCA EN 60 SEGUNDOS  ·  FUENTES: ${combinedSources}  ·  RESUMEN CHOLOFINO NOTICIAS`,
    tickerPath,
    fonts
  );
  await renderProgressBarPng(progressPath);

  const outMp4Path = resolve(videosDir, `${slug}.mp4`);
  composeBroadcastMp4({
    workDir,
    outMp4Path,
    d1,
    d2,
    d3,
    d4,
    xf,
    o1,
    o2,
    o3,
    totalDuration,
    zoomScene2: true,
  });

  rmSync(workDir, { recursive: true, force: true });
  console.log(`✅ Cuenca en 60 segundos listo (${totalDuration}s, voz=${usedVoiceLabel}): ${outMp4Path}`);

  if (!process.argv.includes('--skip-fb')) {
    try {
      const fbRes = await publishVideoToFacebookPage({
        videoPath: outMp4Path,
        title: `Cuenca en 60 segundos · Resumen diario (${todayStr})`,
        description: [
          'Las 3 noticias clave de Cuenca y Ecuador en un minuto:',
          `1) ${top3[0].title}`,
          `2) ${top3[1].title}`,
          `3) ${top3[2].title}`,
          'Presentado por Tecñaño Solutions.',
        ].join('\n'),
        articleUrl: `${(process.env.SITE_URL || 'https://cholofino-noticias.vercel.app').replace(/\/$/, '')}/resumen-diario/`,
        tags: ['CuencaEn60s', 'Cuenca', 'Azuay', 'Ecuador'],
        dryRun: false,
      });
      if (fbRes.published) {
        console.log(
          `[Facebook Video] Enviado a Cholofino Noticias: ${fbRes.videoUrl || fbRes.hostedAssetUrl}`
        );
      } else {
        console.log('[Facebook Video] Sin ZAPIER_VIDEO_WEBHOOK_URL ni FB_PAGE_TOKEN; guardado solo en local.');
      }
    } catch (err) {
      console.warn('[Facebook Video] Error al subir Cuenca en 60 segundos:', (err as Error).message);
    }
  }
}

main().catch((err) => {
  console.error('Error generando Cuenca en 60 segundos:', err);
  process.exit(1);
});
