import dotenv from 'dotenv';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { evaluatePublicationPolicy } from '@cholofino/shared';
import { loadPublishedIndexEntries } from './editorial/gate.js';
import { composeSocialCaption } from './publish/fbPublisher.js';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');
const STATE_PATH = resolve(REPO_ROOT, 'data/pulse-state.json');

interface PulsePrompt {
  topic: string;
  question: string;
  caption: string;
  hashtags: string;
}

const CUENCA_PULSE_BANK: PulsePrompt[] = [
  {
    topic: 'VIALIDAD Y BACHEO',
    question: '¿Qué calle o avenida de Cuenca necesita bacheo urgente esta semana?',
    caption:
      'Pulso Ciudadano en Cuenca: cuéntanos en qué calle o intersección hay un bache o hundimiento que complique el paso hoy. Leemos los reportes del Austro.',
    hashtags: '#Cuenca #VialidadCuenca #CholofinoNoticias',
  },
  {
    topic: 'TRÁNSITO Y MOVILIDAD',
    question: '¿Cómo estuvo el tráfico hoy en la Ordóñez Lasso, Américas o Remigio Crespo?',
    caption:
      'Reporte ciudadano de movilidad en Cuenca: ¿a qué hora sentiste mayor congestión y en qué tramo?',
    hashtags: '#Cuenca #MovilidadCuenca #CholofinoNoticias',
  },
  {
    topic: 'AGUA Y SERVICIOS',
    question: '¿Tienes alguna fuga de agua o baja presión en tu sector de Cuenca hoy?',
    caption:
      'Pulso de servicios públicos: si en tu barrio hay baja presión o corte imprevisto de agua potable, deja el sector en comentarios para alertar a vecinos.',
    hashtags: '#Cuenca #ETAPA #CholofinoNoticias',
  },
  {
    topic: 'TRANVÍA Y BUSES',
    question: '¿Qué parada o ruta de transporte en Cuenca funciona mejor y cuál necesita ajustes?',
    caption:
      'Hablemos de transporte público en Cuenca: frecuencia, tiempos de espera y conexiones entre buses y Tranvía.',
    hashtags: '#Cuenca #TranviaCuenca #CholofinoNoticias',
  },
  {
    topic: 'VÍA CUENCA–MOLLETURO',
    question: '¿Viajaste recientemente por la Cuenca–Molleturo o la Cuenca–Girón–Pasaje? ¿Cómo viste la vía?',
    caption:
      'Estado de las vías del Azuay con reporte directo de quienes circulan hoy por la carretera.',
    hashtags: '#Azuay #CuencaGuayaquil #CholofinoNoticias',
  },
  {
    topic: 'ENERGÍA Y ALUMBRADO',
    question: '¿En qué calle o parque de Cuenca falta iluminación pública en las noches?',
    caption:
      'Pulso barrial en Cuenca: identifica zonas con luminarias dañadas para visibilizar la necesidad ante las entidades.',
    hashtags: '#Cuenca #Azuay #CholofinoNoticias',
  },
  {
    topic: 'SEGURIDAD BARRIAL',
    question: '¿Qué horario o zona de tu barrio en Cuenca requiere más patrullaje preventivo?',
    caption:
      'Conversamos sobre seguridad ciudadana en Cuenca con aportes concretos de moradores y comerciantes.',
    hashtags: '#Cuenca #SeguridadCuenca #CholofinoNoticias',
  },
  {
    topic: 'COMERCIO LOCAL',
    question: '¿Cuál es ese mercado, hueco gastronómico o emprendimiento de Cuenca que siempre recomiendas?',
    caption:
      'Apoyemos lo nuestro en Cuenca y el Azuay: menciona tu mercado o negocio de barrio favorito.',
    hashtags: '#Cuenca #ComercioLocal #CholofinoNoticias',
  },
  {
    topic: 'PARQUES Y RÍOS',
    question: '¿Qué margen del Tomebamba, Yanuncay o Machángara disfrutas más y qué mantenimiento le falta?',
    caption:
      'Cuidado de los cuatro ríos y áreas verdes de Cuenca: tu opinión como vecino cuenta.',
    hashtags: '#Cuenca #RiosDeCuenca #CholofinoNoticias',
  },
  {
    topic: 'CENTRO HISTÓRICO',
    question: '¿Qué mejora crees prioritaria para caminar más cómodo por el Centro Histórico de Cuenca?',
    caption:
      'Debate ciudadano sobre veredas, estacionamiento, ruido y orden en el Centro Histórico de Cuenca.',
    hashtags: '#Cuenca #CentroHistorico #CholofinoNoticias',
  },
  {
    topic: 'SALUD Y ATENCIÓN',
    question: '¿Cómo ha sido esta semana la atención para turnos o medicinas en centros de salud del Azuay?',
    caption:
      'Pulso ciudadano en salud pública: comparte tu experiencia en IESS o centros del MSP en Cuenca.',
    hashtags: '#Cuenca #Azuay #CholofinoNoticias',
  },
  {
    topic: 'CLIMA Y LLUVIAS',
    question: '¿En qué parroquia de Cuenca está lloviendo fuerte ahora o hay alcantarillas tapadas?',
    caption:
      'Monitoreo ciudadano de lluvias en Cuenca y sus parroquias rurales (Sayausí, Baños, Ricaurte, El Valle, Tarqui).',
    hashtags: '#Cuenca #ClimaCuenca #CholofinoNoticias',
  },
  {
    topic: 'SEMÁFOROS Y SEÑALÉTICA',
    question: '¿Dónde hace falta urgente un semáforo, paso cebra o señalética en Cuenca?',
    caption:
      'Mapa ciudadano de puntos críticos para peatones y conductores en Cuenca.',
    hashtags: '#Cuenca #EMOV #CholofinoNoticias',
  },
  {
    topic: 'FIN DE SEMANA EN AZUAY',
    question: '¿Qué cantón o parroquia del Azuay recomiendas visitar este fin de semana (Gualaceo, Paute, Girón, Cajas)?',
    caption:
      'Rutas, ferias y gastronomía del Azuay recomendadas por la propia comunidad cuencana.',
    hashtags: '#Azuay #TurismoAzuay #CholofinoNoticias',
  },
];

interface PulseState {
  lastDate?: string;
  lastIndex?: number;
}

function loadState(): PulseState {
  if (!existsSync(STATE_PATH)) return {};
  try {
    return JSON.parse(readFileSync(STATE_PATH, 'utf-8')) as PulseState;
  } catch {
    return {};
  }
}

function saveState(state: PulseState): void {
  const dir = dirname(STATE_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf-8');
}

function getEcuadorDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

async function renderPulseCard(prompt: PulsePrompt, outPath: string): Promise<void> {
  const playfairPkg = dirname(require.resolve('@fontsource/playfair-display/package.json'));
  const outfitPkg = dirname(require.resolve('@fontsource/outfit/package.json'));

  const fonts = [
    {
      name: 'Playfair Display',
      data: readFileSync(resolve(playfairPkg, 'files/playfair-display-latin-700-normal.woff')),
      weight: 700 as const,
      style: 'normal' as const,
    },
    {
      name: 'Outfit',
      data: readFileSync(resolve(outfitPkg, 'files/outfit-latin-400-normal.woff')),
      weight: 400 as const,
      style: 'normal' as const,
    },
    {
      name: 'Outfit',
      data: readFileSync(resolve(outfitPkg, 'files/outfit-latin-700-normal.woff')),
      weight: 700 as const,
      style: 'normal' as const,
    },
  ];

  const logoPath = resolve(WEB_PUBLIC_DIR, 'images/cholofino-logo-512.png');
  let logoUri = '';
  if (existsSync(logoPath)) {
    const logoBuf = await sharp(logoPath).resize(48, 48).png().toBuffer();
    logoUri = `data:image/png;base64,${logoBuf.toString('base64')}`;
  }

  const svg = await satori(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1350px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '68px 64px 62px',
          background: 'linear-gradient(155deg, #0b1120 0%, #172554 58%, #0b1120 100%)',
          color: '#f8fafc',
          fontFamily: 'Outfit',
          borderTop: '14px solid #fbbf24',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: '#dc2626',
                      color: '#ffffff',
                      padding: '10px 22px',
                      borderRadius: '8px',
                      fontSize: '22px',
                      fontWeight: 700,
                      letterSpacing: '0.07em',
                    },
                    children: `PULSO CIUDADANO · ${prompt.topic}`,
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: { display: 'flex', alignItems: 'center', gap: '12px' },
                    children: [
                      ...(logoUri
                        ? [
                            {
                              type: 'img',
                              props: {
                                src: logoUri,
                                width: 48,
                                height: 48,
                                style: { width: '48px', height: '48px', borderRadius: '10px' },
                              },
                            },
                          ]
                        : []),
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontFamily: 'Playfair Display',
                            fontSize: '28px',
                            fontWeight: 700,
                            color: '#ffffff',
                          },
                          children: 'CHOLOFINO',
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
                display: 'flex',
                flexDirection: 'column',
                gap: '26px',
                borderLeft: '10px solid #fbbf24',
                paddingLeft: '32px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '24px',
                      fontWeight: 700,
                      color: '#fbbf24',
                      letterSpacing: '0.09em',
                      textTransform: 'uppercase',
                    },
                    children: 'CUENCA Y AZUAY OPINAN HOY',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: prompt.question.length > 90 ? '58px' : '66px',
                      fontWeight: 700,
                      lineHeight: 1.15,
                      color: '#ffffff',
                    },
                    children: prompt.question,
                  },
                },
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: { fontSize: '23px', color: '#cbd5e1', fontWeight: 400 },
                    children: 'Tu reporte ayuda a alertar a más vecinos en Cuenca y Azuay.',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: '#fbbf24',
                      color: '#0b1120',
                      padding: '22px 28px',
                      borderRadius: '12px',
                      fontSize: '25px',
                      fontWeight: 700,
                      textAlign: 'center',
                    },
                    children: 'Cuéntanos en los comentarios · Cholofino Noticias Cuenca',
                  },
                },
              ],
            },
          },
        ],
      },
    },
    { width: 1080, height: 1350, fonts }
  );

  const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
  await sharp(pngBuf).jpeg({ quality: 86, mozjpeg: true }).toFile(outPath);
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true';
  const force = argv.includes('--force') || process.env.npm_config_force === 'true';

  const todayEc = getEcuadorDateKey();
  const state = loadState();

  if (!dryRun && !force && state.lastDate === todayEc) {
    console.log(`[Pulso Ciudadano] Ya se publicó la pregunta diaria de hoy (${todayEc}). Omitiendo.`);
    return;
  }

  const nextIndex =
    typeof state.lastIndex === 'number'
      ? (state.lastIndex + 1) % CUENCA_PULSE_BANK.length
      : 0;
  const prompt = CUENCA_PULSE_BANK[nextIndex];

  const rawMaxDaily = process.env.MAX_DAILY_ARTICLES || '8';
  const maxDailyArticles =
    rawMaxDaily.trim() === '0' ? 0 : Math.max(1, Number.parseInt(rawMaxDaily, 10) || 8);
  const policy = evaluatePublicationPolicy({
    title: prompt.topic,
    summary: `${prompt.question} ${prompt.caption}`,
    indexEntries: loadPublishedIndexEntries(REPO_ROOT),
    maxDailyArticles,
    allowAutoCrimePublish: process.env.ALLOW_AUTO_CRIME_PUBLISH === 'true',
    forceDailyLimit: dryRun || force || process.env.FORCE_DAILY_LIMIT === 'true',
  });
  if (!policy.allowed && !dryRun) {
    console.log(
      `[Pulso Ciudadano] Omitido por política editorial (${policy.reason}: ${policy.publishedToday}/${policy.maxDaily}).`
    );
    return;
  }

  const outDir = resolve(REPO_ROOT, 'apps/pipeline/out');
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const cardPath = resolve(outDir, 'community-pulse-latest.jpg');

  await renderPulseCard(prompt, cardPath);
  console.log(`[Pulso Ciudadano] Tarjeta renderizada (${prompt.topic}): ${cardPath}`);

  if (dryRun) {
    console.log('[Pulso Ciudadano] DRY-RUN OK:', JSON.stringify(prompt, null, 2));
    return;
  }

  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = process.env.FB_GRAPH_VERSION?.trim() || 'v22.0';
  const siteUrl = (process.env.SITE_URL || 'https://cholofino-noticias.vercel.app').replace(/\/$/, '');

  if (!pageId || !pageToken) {
    console.log('[Pulso Ciudadano] Sin FB_PAGE_ID/FB_PAGE_TOKEN; tarjeta lista en local.');
    return;
  }

  if (!force) {
    try {
      const checkRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/posts?fields=created_time,message&limit=8&access_token=${encodeURIComponent(pageToken)}`,
        { signal: AbortSignal.timeout(8000) }
      );
      if (checkRes.ok) {
        const checkJson = (await checkRes.json()) as {
          data?: Array<{ created_time?: string; message?: string }>;
        };
        const alreadyPostedToday = (checkJson.data || []).some((p) => {
          if (!p.created_time || !p.message) return false;
          const postDay = getEcuadorDateKey(new Date(p.created_time));
          if (postDay !== todayEc) return false;
          return (
            p.message.includes('#CholofinoNoticias') &&
            !/^https?:\/\//i.test(p.message.trim()) &&
            (/Pulso|Reporte ciudadano|Hablemos de|Estado de las v[ií]as|Apoyemos lo nuestro|Debate ciudadano|Mapa ciudadano|Cuidado de los cuatro|Conversamos sobre|Monitoreo ciudadano|Rutas, ferias/i.test(
              p.message
            ) ||
              p.message.includes(prompt.caption.slice(0, 26)))
          );
        });
        if (alreadyPostedToday) {
          console.log(`[Pulso Ciudadano] Ya existe un pulso publicado hoy en Facebook (${todayEc}). Guardando estado.`);
          saveState({ lastDate: todayEc, lastIndex: nextIndex });
          return;
        }
      }
    } catch {
      // Continuar si el chequeo previo a Meta falla temporalmente
    }
  }

  const imgBytes = readFileSync(cardPath);
  const pulseCaption = composeSocialCaption(
    prompt.caption,
    `${siteUrl}/cuenca-hoy/`,
    prompt.hashtags,
    prompt.topic
  );
  const form = new FormData();
  form.append('source', new Blob([imgBytes], { type: 'image/jpeg' }), 'pulso-cuenca.jpg');
  form.append('caption', pulseCaption);
  form.append('access_token', pageToken);

  const photoRes = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/photos`,
    { method: 'POST', signal: AbortSignal.timeout(20000), body: form }
  );
  if (!photoRes.ok) {
    throw new Error(`Meta /photos HTTP ${photoRes.status}: ${await photoRes.text()}`);
  }
  const photoJson = (await photoRes.json()) as { id?: string; post_id?: string };
  const targetPostId = photoJson.post_id || photoJson.id;

  if (targetPostId) {
    const commentForm = new URLSearchParams();
    commentForm.set(
      'message',
      `📍 Revisa el tablero de vías, agua y luz de Cuenca hoy y más noticias en: ${siteUrl}/cuenca-hoy/ — también puedes enviarnos tu foto o reporte por Messenger o Telegram.`
    );
    commentForm.set('access_token', pageToken);
    await fetch(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(targetPostId)}/comments`,
      { method: 'POST', signal: AbortSignal.timeout(10000), body: commentForm }
    ).catch(() => {});
  }

  saveState({ lastDate: todayEc, lastIndex: nextIndex });
  console.log(`[Pulso Ciudadano] Publicado en Facebook (${targetPostId}) para ${todayEc}`);
}

main().catch((err) => {
  console.error('[Pulso Ciudadano] Error:', err);
  process.exit(1);
});
