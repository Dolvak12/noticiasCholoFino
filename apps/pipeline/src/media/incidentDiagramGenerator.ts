import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';
import { loadBackdropDataUri, truncateAtWordBoundary } from './aiEditorialImageGenerator.js';
import type { LoadedFonts } from './videoGenerator.js';

export type IncidentDiagramArchetype =
  | 'community_lynching'
  | 'moto_robbery'
  | 'homicide_investigation'
  | 'traffic_crash'
  | 'police_operation';

function foldAscii(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeIncidentForClassification(text: string): string {
  return foldAscii(text).replace(/([a-zñ])([013457])([a-zñ])/g, (_m, a: string, d: string, b: string) => {
    const map: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't' };
    return `${a}${map[d] || d}${b}`;
  });
}

/**
 * Classifies high-impact crime/traffic/police stories for a standalone schematic diagram scene
 * (rendered separately from the HD map so maps remain unobstructed).
 */
export function classifyIncidentDiagramArchetype(
  title: string,
  summary = ''
): IncidentDiagramArchetype | null {
  const folded = normalizeIncidentForClassification(`${title} ${summary}`);
  if (
    /\b(linchamiento\w*|linchad[oa]s?|linchar|justicia\s+por\s+mano\s+propia|justicia\s+indigena|quema\s+de\s+vehiculo|incendi(?:an|aron)\s+(?:un\s+|el\s+|dos\s+)?(?:vehiculo|camion|moto|auto)|retenid[oa]s?\s+por\s+(?:moradores|comuneros)|abigeato|cuatrer\w*)\b/i.test(
      folded
    )
  ) {
    return 'community_lynching';
  }
  if (
    /\b(asesinat\w*|homicidi\w*|intento\s+de\s+homicidio|sicariat\w*|femicid\w*|balacer\w*|tiroteo|dinased|levantamiento\s+de\s+cadaver|hallan\s+sin\s+vida|cuerpo\s+sin\s+vida|muerte\s+violenta)\b/i.test(
      folded
    )
  ) {
    return 'homicide_investigation';
  }
  if (/\b(robo[s]?|roba[nr]?|robad[oa]s?|robaron|asalt\w*|arranch\w*|hurto|motochorr\w*)\b/i.test(folded)) {
    return 'moto_robbery';
  }
  if (
    /\b(choque|accidente\s+de\s+transito|siniestro\s+vial|atropell\w*|volcamiento|vuelco)\b/i.test(
      folded
    )
  ) {
    return 'traffic_crash';
  }
  if (
    /\b(allanamiento\w*|operativo\w*|captur\w*|detenid\w*|aprehend\w*|decomis\w*|secuestr\w*|extorsion\w*)\b/i.test(
      folded
    )
  ) {
    return 'police_operation';
  }
  return null;
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildSchematicIllustrationSvg(archetype: IncidentDiagramArchetype): string {
  const gridLines: string[] = [];
  for (let x = 60; x < 760; x += 60) {
    gridLines.push(`<line x1="${x}" y1="0" x2="${x}" y2="430" stroke="#292524" stroke-width="1"/>`);
  }
  for (let y = 60; y < 430; y += 60) {
    gridLines.push(`<line x1="0" y1="${y}" x2="760" y2="${y}" stroke="#292524" stroke-width="1"/>`);
  }

  let graphic = '';
  if (archetype === 'community_lynching') {
    graphic = `
      <!-- Perímetro comunitario en sector rural / barrio -->
      <circle cx="380" cy="215" r="144" fill="#dc2626" fill-opacity="0.11" stroke="#ef4444" stroke-width="2.8" stroke-dasharray="12 8"/>
      <circle cx="380" cy="215" r="88" fill="#f59e0b" fill-opacity="0.10" stroke="#fbbf24" stroke-width="2"/>
      <!-- Horizonte vial andino -->
      <line x1="64" y1="304" x2="696" y2="304" stroke="#57534e" stroke-width="3"/>
      <!-- Siluetas esquemáticas de alerta comunitaria -->
      <circle cx="255" cy="186" r="14" fill="#e7e5e4"/>
      <path d="M232 246 C232 214, 278 214, 278 246 L272 280 L238 280 Z" fill="#d6d3d1"/>
      <circle cx="505" cy="186" r="14" fill="#e7e5e4"/>
      <path d="M482 246 C482 214, 528 214, 528 246 L522 280 L488 280 Z" fill="#d6d3d1"/>
      <!-- Marcador central de incidente comunitario -->
      <circle cx="380" cy="215" r="24" fill="#dc2626" stroke="#f5f5f4" stroke-width="4"/>
      <text x="380" y="224" font-family="Arial, sans-serif" font-size="24" font-weight="bold" fill="#ffffff" text-anchor="middle">!</text>
      <!-- Pasos de respuesta -->
      <rect x="70" y="346" width="192" height="44" rx="8" fill="#1c1917" stroke="#57534e"/>
      <text x="166" y="373" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#f5f5f4" text-anchor="middle">1. ALERTA VECINAL</text>
      <rect x="284" y="346" width="192" height="44" rx="8" fill="#1c1917" stroke="#57534e"/>
      <text x="380" y="373" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#fbbf24" text-anchor="middle">2. CONTENCIÓN</text>
      <rect x="498" y="346" width="192" height="44" rx="8" fill="#1c1917" stroke="#57534e"/>
      <text x="594" y="373" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#f87171" text-anchor="middle">3. OPERATIVO ECU 911</text>
    `;
  } else if (archetype === 'moto_robbery') {
    graphic = `
      <!-- Trajectory road & path -->
      <line x1="70" y1="330" x2="690" y2="330" stroke="#57534e" stroke-width="3"/>
      <path d="M 180 230 C 310 140, 440 140, 560 220" fill="none" stroke="#ef4444" stroke-width="4" stroke-dasharray="10 8"/>
      <polygon points="566,225 546,224 557,207" fill="#ef4444"/>
      <!-- Minimalist motorcycle + rider silhouette -->
      <circle cx="170" cy="295" r="28" fill="none" stroke="#e7e5e4" stroke-width="6"/>
      <circle cx="270" cy="295" r="28" fill="none" stroke="#e7e5e4" stroke-width="6"/>
      <path d="M170 295 L205 245 L252 245 L270 295 M210 245 L230 220 L262 222" fill="none" stroke="#f5f5f4" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="215" cy="186" r="14" fill="#ef4444"/>
      <path d="M196 226 C198 206, 232 206, 234 228 L228 248 L202 248 Z" fill="#f5f5f4"/>
      <!-- Alert radar ring around pedestrian silhouette -->
      <circle cx="575" cy="245" r="64" fill="#ef4444" fill-opacity="0.12" stroke="#ef4444" stroke-width="2.5"/>
      <circle cx="575" cy="196" r="16" fill="#f5f5f4"/>
      <path d="M547 265 C547 230, 603 230, 603 265 L595 315 L555 315 Z" fill="#e7e5e4"/>
      <rect x="470" y="96" width="210" height="36" rx="8" fill="#dc2626"/>
      <text x="575" y="120" font-family="Arial, sans-serif" font-size="16" font-weight="bold" fill="#ffffff" text-anchor="middle">ALERTA EN CALLE</text>
    `;
  } else if (archetype === 'homicide_investigation') {
    graphic = `
      <!-- Acordonamiento y peritaje DINASED -->
      <circle cx="380" cy="220" r="136" fill="#dc2626" fill-opacity="0.10" stroke="#ef4444" stroke-width="3" stroke-dasharray="12 8"/>
      <circle cx="380" cy="220" r="82" fill="#f59e0b" fill-opacity="0.10" stroke="#fbbf24" stroke-width="2"/>
      <!-- Cinta de peritaje -->
      <rect x="90" y="294" width="580" height="34" rx="6" fill="#f59e0b"/>
      <text x="380" y="317" font-family="Arial, sans-serif" font-size="17" font-weight="bold" fill="#0c0a09" text-anchor="middle">PERÍMETRO ACORDONADO · PERITAJE POLICIAL</text>
      <!-- Siluetas esquemáticas de peritos -->
      <circle cx="245" cy="182" r="15" fill="#fbbf24"/>
      <path d="M220 245 C220 212, 270 212, 270 245 L264 275 L226 275 Z" fill="#e7e5e4"/>
      <circle cx="515" cy="182" r="15" fill="#fbbf24"/>
      <path d="M490 245 C490 212, 540 212, 540 245 L534 275 L496 275 Z" fill="#e7e5e4"/>
      <!-- Pin central -->
      <circle cx="380" cy="212" r="18" fill="#dc2626" stroke="#ffffff" stroke-width="4"/>
      <!-- 3 pasos inferiores -->
      <rect x="70" y="352" width="192" height="44" rx="8" fill="#1c1917" stroke="#57534e"/>
      <text x="166" y="379" font-family="Arial, sans-serif" font-size="15" font-weight="bold" fill="#f5f5f4" text-anchor="middle">1. ALERTA ECU 911</text>
      <rect x="284" y="352" width="192" height="44" rx="8" fill="#1c1917" stroke="#57534e"/>
      <text x="380" y="379" font-family="Arial, sans-serif" font-size="15" font-weight="bold" fill="#f5f5f4" text-anchor="middle">2. PERÍMETRO</text>
      <rect x="498" y="352" width="192" height="44" rx="8" fill="#1c1917" stroke="#57534e"/>
      <text x="594" y="379" font-family="Arial, sans-serif" font-size="15" font-weight="bold" fill="#fbbf24" text-anchor="middle">3. INVESTIGACIÓN</text>
    `;
  } else if (archetype === 'traffic_crash') {
    graphic = `
      <!-- Calzada -->
      <rect x="50" y="255" width="660" height="84" rx="10" fill="#1c1917" stroke="#57534e" stroke-width="2"/>
      <line x1="70" y1="297" x2="690" y2="297" stroke="#fbbf24" stroke-width="3" stroke-dasharray="18 14"/>
      <!-- Vehículo 1 -->
      <rect x="135" y="210" width="160" height="58" rx="12" fill="#e7e5e4"/>
      <rect x="162" y="182" width="96" height="32" rx="8" fill="#a8a29e"/>
      <circle cx="172" cy="272" r="18" fill="#141210" stroke="#f5f5f4" stroke-width="4"/>
      <circle cx="258" cy="272" r="18" fill="#141210" stroke="#f5f5f4" stroke-width="4"/>
      <!-- Vehículo 2 -->
      <rect x="445" y="210" width="160" height="58" rx="12" fill="#d6d3d1"/>
      <rect x="476" y="182" width="96" height="32" rx="8" fill="#78716c"/>
      <circle cx="484" cy="272" r="18" fill="#141210" stroke="#f5f5f4" stroke-width="4"/>
      <circle cx="568" cy="272" r="18" fill="#141210" stroke="#f5f5f4" stroke-width="4"/>
      <!-- Punto de impacto y alerta -->
      <circle cx="370" cy="232" r="46" fill="#f59e0b" fill-opacity="0.22" stroke="#f59e0b" stroke-width="3"/>
      <polygon points="370,196 402,250 338,250" fill="#f59e0b"/>
      <text x="370" y="242" font-family="Arial, sans-serif" font-size="24" font-weight="bold" fill="#0c0a09" text-anchor="middle">!</text>
      <text x="380" y="128" font-family="Arial, sans-serif" font-size="17" font-weight="bold" fill="#fbbf24" text-anchor="middle">ATENCIÓN VIAL Y DESVÍOS EN EL SECTOR</text>
    `;
  } else {
    graphic = `
      <!-- Anillos de radar operativo -->
      <circle cx="380" cy="220" r="142" fill="#dc2626" fill-opacity="0.11" stroke="#f59e0b" stroke-width="2.5"/>
      <circle cx="380" cy="220" r="90" fill="#ef4444" fill-opacity="0.12" stroke="#ef4444" stroke-width="2"/>
      <!-- Patrullero esquemático -->
      <rect x="260" y="215" width="240" height="66" rx="14" fill="#e7e5e4"/>
      <rect x="305" y="178" width="144" height="40" rx="10" fill="#991b1b"/>
      <rect x="348" y="162" width="28" height="14" rx="4" fill="#ef4444"/>
      <rect x="378" y="162" width="28" height="14" rx="4" fill="#fbbf24"/>
      <circle cx="310" cy="285" r="22" fill="#141210" stroke="#f5f5f4" stroke-width="5"/>
      <circle cx="450" cy="285" r="22" fill="#141210" stroke="#f5f5f4" stroke-width="5"/>
      <text x="380" y="120" font-family="Arial, sans-serif" font-size="18" font-weight="bold" fill="#fbbf24" text-anchor="middle">OPERATIVO Y CONTROL POLICIAL</text>
    `;
  }

  return `<svg width="760" height="430" xmlns="http://www.w3.org/2000/svg">
    <rect width="760" height="430" rx="18" fill="#141210" stroke="#292524" stroke-width="2"/>
    ${gridLines.join('')}
    ${graphic}
  </svg>`;
}

const ARCHETYPE_METADATA: Record<
  IncidentDiagramArchetype,
  { badge: string; heading: string; accent: string }
> = {
  community_lynching: {
    badge: 'RECONSTRUCCIÓN ESQUEMÁTICA · ALERTA COMUNITARIA',
    heading: 'Incidente comunitario y despliegue policial',
    accent: '#dc2626',
  },
  moto_robbery: {
    badge: 'RECONSTRUCCIÓN ESQUEMÁTICA · ROBO / ASALTO',
    heading: 'Dinámica reportada del asalto',
    accent: '#ef4444',
  },
  homicide_investigation: {
    badge: 'RECONSTRUCCIÓN ESQUEMÁTICA · PERITAJE',
    heading: 'Escena bajo peritaje e investigación',
    accent: '#ef4444',
  },
  traffic_crash: {
    badge: 'RECONSTRUCCIÓN ESQUEMÁTICA · TRÁNSITO',
    heading: 'Punto del siniestro vial',
    accent: '#f59e0b',
  },
  police_operation: {
    badge: 'RECONSTRUCCIÓN ESQUEMÁTICA · OPERATIVO',
    heading: 'Despliegue policial en curso',
    accent: '#dc2626',
  },
};

/**
 * Renders an independent 1080x1920 schematic visual scene for crime/traffic/police reels,
 * leaving y > 1000 dark and clean for dynamic subtitles and avoiding overlap with HD maps.
 */
export async function renderIncidentDiagramScene(input: {
  archetype: IncidentDiagramArchetype;
  title: string;
  locationLabel: string;
  keyPoints?: readonly string[];
  zone: string;
  backgroundPhotoPath?: string;
  outPath: string;
  fonts: LoadedFonts;
}): Promise<string> {
  const dir = dirname(input.outPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  const meta = ARCHETYPE_METADATA[input.archetype];
  const rawSvg = buildSchematicIllustrationSvg(input.archetype);
  const diagramPng = await sharp(Buffer.from(rawSvg)).png().toBuffer();
  const diagramUri = `data:image/png;base64,${diagramPng.toString('base64')}`;
  const backdropUri = await loadBackdropDataUri(input.backgroundPhotoPath);

  const sectorText = truncateAtWordBoundary(input.locationLabel || input.zone || 'Cuenca', 48);
  const summaryLine = truncateAtWordBoundary(input.keyPoints?.[0] || input.title || '', 104);

  const svg = await satori(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          position: 'relative',
          overflow: 'hidden',
          background: 'linear-gradient(180deg, #1c1917 0%, #141210 50%, #0c0a09 100%)',
          color: '#f5f5f4',
          fontFamily: 'Outfit',
          padding: '292px 56px 0',
          boxSizing: 'border-box',
        },
        children: [
          ...(backdropUri
            ? [
                {
                  type: 'img',
                  props: {
                    src: backdropUri,
                    width: 1080,
                    height: 1920,
                    style: {
                      position: 'absolute',
                      top: '0',
                      left: '0',
                      width: '1080px',
                      height: '1920px',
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
                height: '320px',
                background:
                  'linear-gradient(180deg, rgba(12, 10, 9, 0.90) 0%, rgba(12, 10, 9, 0.68) 65%, rgba(12, 10, 9, 0) 100%)',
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
                height: '920px',
                background:
                  'linear-gradient(180deg, rgba(12, 10, 9, 0) 0%, rgba(12, 10, 9, 0.56) 24%, rgba(12, 10, 9, 0.86) 60%, rgba(12, 10, 9, 0.96) 100%)',
              },
            },
          },
          {
            type: 'div',
            props: {
              style: {
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                backgroundColor: 'rgba(20, 18, 16, 0.94)',
                border: '1px solid rgba(255, 255, 255, 0.14)',
                borderTop: `6px solid ${meta.accent}`,
                borderRadius: '6px',
                padding: '24px 32px 26px',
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
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                          },
                          children: [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  width: '4px',
                                  height: '20px',
                                  backgroundColor: meta.accent,
                                },
                              },
                            },
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontSize: '18px',
                                  fontWeight: 900,
                                  letterSpacing: '0.12em',
                                  color: input.archetype === 'traffic_crash' ? '#fbbf24' : '#f87171',
                                },
                                children: `${meta.badge} · ${sectorText.toUpperCase()}`,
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
                            fontSize: '21px',
                            fontWeight: 700,
                            letterSpacing: '0.10em',
                            color: '#f5f5f4',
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
                      fontFamily: 'Playfair Display',
                      fontSize: '33px',
                      fontWeight: 700,
                      lineHeight: 1.14,
                      color: '#ffffff',
                    },
                    children: `${meta.heading} · ${sectorText}`,
                  },
                },
                ...(summaryLine
                  ? [
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '22px',
                            fontWeight: 400,
                            lineHeight: 1.28,
                            color: '#d6d3d1',
                          },
                          children: summaryLine,
                        },
                      },
                    ]
                  : []),
                {
                  type: 'img',
                  props: {
                    src: diagramUri,
                    width: 896,
                    height: 430,
                    style: {
                      width: '896px',
                      height: '430px',
                      marginTop: '4px',
                      borderRadius: '4px',
                    },
                  },
                },
              ],
            },
          },
        ],
      },
    } as unknown as Parameters<typeof satori>[0],
    {
      width: 1080,
      height: 1920,
      fonts: [
        ...(input.fonts.serifBold
          ? [{ name: 'Playfair Display', data: input.fonts.serifBold, weight: 700 as const, style: 'normal' as const }]
          : []),
        { name: 'Outfit', data: input.fonts.sansRegular, weight: 400, style: 'normal' },
        { name: 'Outfit', data: input.fonts.sansBold, weight: 700, style: 'normal' },
        { name: 'Outfit', data: input.fonts.sansBlack, weight: 900, style: 'normal' },
      ],
    }
  );

  const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
  await sharp(pngBuf).jpeg({ quality: 88, mozjpeg: true }).toFile(input.outPath);
  return input.outPath;
}
