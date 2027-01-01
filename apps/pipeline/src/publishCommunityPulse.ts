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
import {
  splitBicolorHeadline,
  type EditorialCardVariant,
} from './media/cardGenerator.js';
import { composeSocialCaption } from './publish/fbPublisher.js';
import { metaAuthHeaders, resolveFbGraphVersion } from './publish/metaGraph.js';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');
const STATE_PATH = resolve(REPO_ROOT, 'data/pulse-state.json');

export interface PulsePrompt {
  topic: string;
  question: string;
  caption: string;
  hashtags: string;
}

export const CUENCA_PULSE_BANK: PulsePrompt[] = [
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

const PULSE_ROTATION: readonly EditorialCardVariant[] = [
  'editorial-dark',
  'impact-bicolor',
  'editorial-light',
];

const PULSE_URGENT_TOPIC_RE = /(SEGURIDAD|CLIMA|LLUVIAS|VÍA\s+CUENCA|VIALIDAD|AGUA)/i;
const PULSE_SECURITY_ACCENT_RE = /(SEGURIDAD|CLIMA|LLUVIAS)/i;
const PULSE_LIGHT_TOPIC_RE = /(COMERCIO|PARQUES|CENTRO\s+HISTÓRICO|FIN\s+DE\s+SEMANA)/i;

/**
 * Selecciona la plantilla visual Cholofino (impact-bicolor, editorial-dark o editorial-light)
 * según la urgencia ciudadana del tema o rotación diaria.
 */
export function selectPulseCardVariant(promptIndex: number, topic: string): EditorialCardVariant {
  if (PULSE_URGENT_TOPIC_RE.test(topic)) {
    return 'impact-bicolor';
  }
  if (PULSE_LIGHT_TOPIC_RE.test(topic)) {
    return 'editorial-light';
  }
  const idx = ((Math.trunc(promptIndex) % PULSE_ROTATION.length) + PULSE_ROTATION.length) % PULSE_ROTATION.length;
  return PULSE_ROTATION[idx]!;
}

/**
 * Asigna una fotografía real de Cuenca o Azuay del banco local según el tema del Pulso Ciudadano.
 */
export function selectPulseBackdropFile(topic: string): string {
  if (/(VIALIDAD|TRÁNSITO|TRANVÍA|SEMÁFOROS|CENTRO\s+HISTÓRICO)/i.test(topic)) {
    return 'actualidad.webp';
  }
  if (/(VÍA\s+CUENCA|AGUA|PARQUES|CLIMA|LLUVIAS|FIN\s+DE\s+SEMANA)/i.test(topic)) {
    return 'politica.webp';
  }
  if (/COMERCIO\s+LOCAL/i.test(topic)) {
    return 'cultura.webp';
  }
  return 'negocios.webp';
}

export interface RenderPulseCardOptions {
  variant?: EditorialCardVariant;
  promptIndex?: number;
  webPublicDir?: string;
  dateLabel?: string;
}

export async function renderPulseCard(
  prompt: PulsePrompt,
  outPath: string,
  options: RenderPulseCardOptions = {}
): Promise<{ variant: EditorialCardVariant; backdropFile: string }> {
  const webPublicDir = options.webPublicDir || WEB_PUBLIC_DIR;
  const variant = options.variant || selectPulseCardVariant(options.promptIndex ?? 0, prompt.topic);
  const backdropFile = selectPulseBackdropFile(prompt.topic);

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
    {
      name: 'Outfit',
      data: readFileSync(resolve(outfitPkg, 'files/outfit-latin-900-normal.woff')),
      weight: 900 as const,
      style: 'normal' as const,
    },
  ];

  const logoPath = resolve(webPublicDir, 'images/cholofino-logo-512.png');
  let logoUri = '';
  if (existsSync(logoPath)) {
    const logoBuf = await sharp(logoPath).resize(48, 48).png().toBuffer();
    logoUri = `data:image/png;base64,${logoBuf.toString('base64')}`;
  }

  const backdropPath = resolve(webPublicDir, 'images/fallbacks', backdropFile);
  let backdropUri = '';
  if (existsSync(backdropPath)) {
    const targetHeight = variant === 'editorial-light' ? 1040 : 1350;
    const bgBuf = await sharp(backdropPath)
      .resize(1080, targetHeight, { fit: 'cover', position: 'attention' })
      .jpeg({ quality: 86, mozjpeg: true })
      .toBuffer();
    backdropUri = `data:image/jpeg;base64,${bgBuf.toString('base64')}`;
  }

  const qLen = prompt.question.length;
  const isSecurityTopic = PULSE_SECURITY_ACCENT_RE.test(prompt.topic);
  const impactAccent = isSecurityTopic ? '#ef4444' : '#f59e0b';
  const impactHighlight = isSecurityTopic ? '#fca5a5' : '#fbbf24';
  const lightAccent = isSecurityTopic ? '#dc2626' : '#b45309';

  let tree: Record<string, unknown>;

  if (variant === 'impact-bicolor') {
    const tokens = splitBicolorHeadline(prompt.question);
    const questionSize = qLen > 95 ? 42 : qLen > 74 ? 48 : 54;

    tree = {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1350px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          position: 'relative',
          overflow: 'hidden',
          backgroundColor: '#070b16',
          fontFamily: 'Outfit',
        },
        children: [
          ...(backdropUri
            ? [
                {
                  type: 'img',
                  props: {
                    src: backdropUri,
                    width: 1080,
                    height: 1350,
                    style: {
                      position: 'absolute',
                      top: '0',
                      left: '0',
                      width: '1080px',
                      height: '1350px',
                      objectFit: 'cover',
                    },
                  },
                },
              ]
            : []),
          {
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                top: '0',
                left: '0',
                width: '1080px',
                height: '250px',
                background:
                  'linear-gradient(180deg, rgba(7, 11, 22, 0.78) 0%, rgba(7, 11, 22, 0.30) 58%, rgba(7, 11, 22, 0) 100%)',
              },
            },
          },
          {
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                bottom: '0',
                left: '0',
                width: '1080px',
                height: '900px',
                background:
                  'linear-gradient(180deg, rgba(7, 11, 22, 0) 0%, rgba(7, 11, 22, 0.62) 32%, rgba(7, 11, 22, 0.92) 68%, rgba(7, 11, 22, 0.98) 100%)',
              },
            },
          },
          {
            type: 'div',
            props: {
              style: {
                position: 'relative',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '44px 56px 0',
                width: '1080px',
                boxSizing: 'border-box',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: impactAccent,
                      color: isSecurityTopic ? '#ffffff' : '#090d18',
                      padding: '10px 22px',
                      borderRadius: '10px',
                      fontSize: '20px',
                      fontWeight: 900,
                      letterSpacing: '0.06em',
                      textTransform: 'uppercase',
                    },
                    children: `PULSO CIUDADANO · ${prompt.topic}`,
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      backgroundColor: 'rgba(7, 11, 22, 0.78)',
                      border: '1px solid rgba(255, 255, 255, 0.22)',
                      padding: '8px 18px',
                      borderRadius: '12px',
                    },
                    children: [
                      ...(logoUri
                        ? [
                            {
                              type: 'img',
                              props: {
                                src: logoUri,
                                width: 38,
                                height: 38,
                                style: { width: '38px', height: '38px', borderRadius: '8px' },
                              },
                            },
                          ]
                        : []),
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontFamily: 'Playfair Display',
                            fontSize: '24px',
                            fontWeight: 700,
                            letterSpacing: '0.08em',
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
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                padding: '0 58px 40px',
                gap: '18px',
                width: '1080px',
                boxSizing: 'border-box',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '24px',
                      fontWeight: 700,
                      letterSpacing: '0.20em',
                      color: '#f8fafc',
                      textTransform: 'uppercase',
                    },
                    children: options.dateLabel ? `AZUAY OPINA HOY · ${options.dateLabel}` : 'AZUAY OPINA HOY',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      width: '100%',
                      height: '4px',
                      backgroundColor: impactAccent,
                      borderRadius: '2px',
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'center',
                      alignItems: 'baseline',
                      columnGap: '14px',
                      rowGap: '4px',
                      paddingTop: '4px',
                      paddingBottom: '6px',
                    },
                    children: tokens.map((tok) => ({
                      type: 'span',
                      props: {
                        style: {
                          fontFamily: 'Outfit',
                          fontSize: `${questionSize}px`,
                          fontWeight: 900,
                          lineHeight: 1.09,
                          letterSpacing: '-0.015em',
                          color: tok.highlight ? impactHighlight : '#ffffff',
                          textShadow: '0 4px 18px rgba(0, 0, 0, 0.78)',
                        },
                        children: tok.text,
                      },
                    })),
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: 'rgba(255, 255, 255, 0.12)',
                      border: '1px solid rgba(255, 255, 255, 0.24)',
                      color: '#f8fafc',
                      padding: '12px 26px',
                      borderRadius: '999px',
                      fontSize: '22px',
                      fontWeight: 700,
                    },
                    children: 'Cuéntanos tu reporte en los comentarios',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      width: '100%',
                      borderTop: '1px solid rgba(255, 255, 255, 0.18)',
                      paddingTop: '18px',
                      marginTop: '4px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '18px',
                            fontWeight: 700,
                            letterSpacing: '0.12em',
                            color: '#cbd5e1',
                            textTransform: 'uppercase',
                          },
                          children: 'CHOLOFINO NOTICIAS · CUENCA',
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '23px',
                            fontWeight: 900,
                            letterSpacing: '0.03em',
                            color: '#fbbf24',
                          },
                          children: 'cholofino.com',
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    };
  } else if (variant === 'editorial-light') {
    const questionSize = qLen > 95 ? 44 : qLen > 74 ? 50 : 56;

    tree = {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1350px',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#f7f6f2',
          color: '#0f172a',
          fontFamily: 'Outfit',
          overflow: 'hidden',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                padding: '40px 62px 28px',
                gap: '20px',
                backgroundColor: '#f7f6f2',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '8px',
                    },
                    children: [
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
                                      width: 44,
                                      height: 44,
                                      style: { width: '46px', height: '46px', borderRadius: '10px' },
                                    },
                                  },
                                ]
                              : []),
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontFamily: 'Playfair Display',
                                  fontSize: '34px',
                                  fontWeight: 700,
                                  letterSpacing: '0.10em',
                                  color: '#0f172a',
                                },
                                children: 'CHOLOFINO',
                              },
                            },
                          ],
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '54px',
                            height: '4px',
                            backgroundColor: lightAccent,
                            borderRadius: '2px',
                          },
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
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '16px',
                      paddingTop: '6px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: { display: 'flex', alignItems: 'center', gap: '12px' },
                          children: [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  width: '5px',
                                  height: '26px',
                                  backgroundColor: lightAccent,
                                  borderRadius: '2px',
                                },
                              },
                            },
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontSize: '21px',
                                  fontWeight: 700,
                                  letterSpacing: '0.06em',
                                  color: '#475569',
                                  textTransform: 'uppercase',
                                },
                                children: options.dateLabel ? `AZUAY OPINA HOY · ${options.dateLabel}` : 'AZUAY OPINA HOY',
                              },
                            },
                          ],
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            backgroundColor: lightAccent,
                            color: '#ffffff',
                            padding: '8px 18px',
                            borderRadius: '8px',
                            fontSize: '17px',
                            fontWeight: 700,
                            letterSpacing: '0.07em',
                            textTransform: 'uppercase',
                          },
                          children: `PULSO CIUDADANO · ${prompt.topic}`,
                        },
                      },
                    ],
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: `${questionSize}px`,
                      fontWeight: 700,
                      lineHeight: 1.12,
                      letterSpacing: '-0.015em',
                      color: '#0f172a',
                    },
                    children: prompt.question,
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      fontSize: '22px',
                      fontWeight: 700,
                      color: lightAccent,
                    },
                    children: 'Participa en los comentarios · Tu reporte alerta al barrio',
                  },
                },
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: {
                flex: 1,
                width: '1080px',
                display: 'flex',
                position: 'relative',
                overflow: 'hidden',
                backgroundColor: '#1e293b',
              },
              children: [
                ...(backdropUri
                  ? [
                      {
                        type: 'img',
                        props: {
                          src: backdropUri,
                          width: 1080,
                          height: 1040,
                          style: {
                            position: 'absolute',
                            top: '0',
                            left: '0',
                            width: '1080px',
                            height: '1040px',
                            objectFit: 'cover',
                          },
                        },
                      },
                    ]
                  : []),
                {
                  type: 'div',
                  props: {
                    style: {
                      position: 'absolute',
                      top: '0',
                      left: '0',
                      width: '1080px',
                      height: '74px',
                      background:
                        'linear-gradient(180deg, rgba(247, 246, 242, 1) 0%, rgba(247, 246, 242, 0.55) 45%, rgba(247, 246, 242, 0) 100%)',
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      position: 'absolute',
                      bottom: '0',
                      left: '0',
                      width: '1080px',
                      height: '165px',
                      background:
                        'linear-gradient(180deg, rgba(7, 11, 22, 0) 0%, rgba(7, 11, 22, 0.30) 42%, rgba(7, 11, 22, 0.76) 76%, rgba(7, 11, 22, 0.92) 100%)',
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      position: 'absolute',
                      bottom: '28px',
                      left: '62px',
                      right: '62px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '18px',
                            fontWeight: 700,
                            letterSpacing: '0.12em',
                            color: '#e2e8f0',
                            textTransform: 'uppercase',
                          },
                          children: 'CHOLOFINO NOTICIAS · CUENCA',
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '23px',
                            fontWeight: 900,
                            letterSpacing: '0.03em',
                            color: '#fbbf24',
                          },
                          children: 'cholofino.com',
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    };
  } else {
    // 'editorial-dark'
    const questionSize = qLen > 95 ? 46 : qLen > 74 ? 52 : 58;

    tree = {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1350px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          position: 'relative',
          overflow: 'hidden',
          backgroundColor: '#070b16',
          color: '#f8fafc',
          fontFamily: 'Outfit',
        },
        children: [
          ...(backdropUri
            ? [
                {
                  type: 'img',
                  props: {
                    src: backdropUri,
                    width: 1080,
                    height: 1350,
                    style: {
                      position: 'absolute',
                      top: '0',
                      left: '0',
                      width: '1080px',
                      height: '1350px',
                      objectFit: 'cover',
                    },
                  },
                },
              ]
            : []),
          {
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                top: '0',
                left: '0',
                width: '1080px',
                height: '260px',
                background:
                  'linear-gradient(180deg, rgba(7, 11, 22, 0.84) 0%, rgba(7, 11, 22, 0.36) 55%, rgba(7, 11, 22, 0) 100%)',
              },
            },
          },
          {
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                bottom: '0',
                left: '0',
                width: '1080px',
                height: '860px',
                background:
                  'linear-gradient(180deg, rgba(7, 11, 22, 0) 0%, rgba(7, 11, 22, 0.56) 32%, rgba(7, 11, 22, 0.92) 68%, rgba(7, 11, 22, 0.98) 100%)',
              },
            },
          },
          {
            type: 'div',
            props: {
              style: {
                position: 'relative',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '44px 62px 0',
                width: '1080px',
                boxSizing: 'border-box',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: '#dc2626',
                      color: '#ffffff',
                      padding: '10px 22px',
                      borderRadius: '10px',
                      fontSize: '20px',
                      fontWeight: 700,
                      letterSpacing: '0.07em',
                      textTransform: 'uppercase',
                    },
                    children: `PULSO CIUDADANO · ${prompt.topic}`,
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      backgroundColor: 'rgba(7, 11, 22, 0.78)',
                      border: '1px solid rgba(255, 255, 255, 0.22)',
                      padding: '8px 18px',
                      borderRadius: '12px',
                    },
                    children: [
                      ...(logoUri
                        ? [
                            {
                              type: 'img',
                              props: {
                                src: logoUri,
                                width: 38,
                                height: 38,
                                style: { width: '38px', height: '38px', borderRadius: '8px' },
                              },
                            },
                          ]
                        : []),
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontFamily: 'Playfair Display',
                            fontSize: '24px',
                            fontWeight: 700,
                            letterSpacing: '0.08em',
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
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                padding: '0 62px 42px',
                gap: '20px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '14px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '6px',
                            height: '28px',
                            backgroundColor: '#fbbf24',
                            borderRadius: '3px',
                          },
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '23px',
                            fontWeight: 700,
                            color: '#fbbf24',
                            letterSpacing: '0.10em',
                            textTransform: 'uppercase',
                          },
                          children: options.dateLabel
                            ? `CUENCA Y AZUAY OPINAN HOY · ${options.dateLabel}`
                            : 'CUENCA Y AZUAY OPINAN HOY',
                        },
                      },
                    ],
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: `${questionSize}px`,
                      fontWeight: 700,
                      lineHeight: 1.13,
                      letterSpacing: '-0.015em',
                      color: '#ffffff',
                      textShadow: '0 4px 18px rgba(0, 0, 0, 0.70)',
                    },
                    children: prompt.question,
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '25px',
                      fontWeight: 400,
                      lineHeight: 1.38,
                      color: '#cbd5e1',
                    },
                    children: 'Tu reporte ayuda a alertar a más vecinos en Cuenca y Azuay.',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: 'rgba(251, 191, 36, 0.16)',
                      border: '1px solid rgba(251, 191, 36, 0.55)',
                      color: '#fde68a',
                      padding: '15px 26px',
                      borderRadius: '12px',
                      fontSize: '23px',
                      fontWeight: 700,
                    },
                    children: 'Deja tu opinión en comentarios',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      borderTop: '1px solid rgba(255, 255, 255, 0.18)',
                      paddingTop: '18px',
                      marginTop: '4px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '18px',
                            fontWeight: 700,
                            letterSpacing: '0.12em',
                            color: '#94a3b8',
                            textTransform: 'uppercase',
                          },
                          children: 'CHOLOFINO NOTICIAS · AZUAY',
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '23px',
                            fontWeight: 900,
                            letterSpacing: '0.03em',
                            color: '#fbbf24',
                          },
                          children: 'cholofino.com',
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    };
  }

  const svg = await satori(tree as unknown as Parameters<typeof satori>[0], {
    width: 1080,
    height: 1350,
    fonts,
  });

  const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
  await sharp(pngBuf).jpeg({ quality: 88, mozjpeg: true }).toFile(outPath);

  return { variant, backdropFile };
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true';
  const force = argv.includes('--force') || process.env.npm_config_force === 'true';
  const variantArg =
    argv.find((a) => a.startsWith('--variant='))?.split('=')[1] ||
    process.env.npm_config_variant;
  const requestedVariant: EditorialCardVariant | undefined =
    variantArg === 'editorial-dark' || variantArg === 'impact-bicolor' || variantArg === 'editorial-light'
      ? variantArg
      : undefined;
  const indexArgRaw =
    argv.find((a) => a.startsWith('--index='))?.split('=')[1] ||
    process.env.npm_config_index;
  const requestedIndex = indexArgRaw !== undefined ? Number.parseInt(indexArgRaw, 10) : Number.NaN;

  const todayEc = getEcuadorDateKey();
  const state = loadState();

  if (!dryRun && !force && state.lastDate === todayEc) {
    console.log(`[Pulso Ciudadano] Ya se publicó la pregunta diaria de hoy (${todayEc}). Omitiendo.`);
    return;
  }

  const nextIndex = Number.isFinite(requestedIndex)
    ? ((requestedIndex % CUENCA_PULSE_BANK.length) + CUENCA_PULSE_BANK.length) % CUENCA_PULSE_BANK.length
    : typeof state.lastIndex === 'number'
      ? (state.lastIndex + 1) % CUENCA_PULSE_BANK.length
      : 0;
  const prompt = CUENCA_PULSE_BANK[nextIndex]!;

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

  const rendered = await renderPulseCard(prompt, cardPath, {
    variant: requestedVariant,
    promptIndex: nextIndex,
  });
  console.log(
    `[Pulso Ciudadano] Tarjeta renderizada (${prompt.topic} · ${rendered.variant} · ${rendered.backdropFile}): ${cardPath}`
  );

  if (dryRun) {
    console.log('[Pulso Ciudadano] DRY-RUN OK:', JSON.stringify(prompt, null, 2));
    return;
  }

  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = resolveFbGraphVersion();
  const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '');

  if (!pageId || !pageToken) {
    console.log('[Pulso Ciudadano] Sin FB_PAGE_ID/FB_PAGE_TOKEN; tarjeta lista en local.');
    return;
  }

  if (!force) {
    try {
      const checkRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/posts?fields=created_time,message&limit=8`,
        { headers: metaAuthHeaders(pageToken), signal: AbortSignal.timeout(8000) }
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

const isDirectRun = Boolean(
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
);

if (isDirectRun) {
  main().catch((err) => {
    console.error('[Pulso Ciudadano] Error:', err);
    process.exit(1);
  });
}
