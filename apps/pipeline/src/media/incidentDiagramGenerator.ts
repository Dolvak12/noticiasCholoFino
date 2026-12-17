import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';
import {
  generateShortEditorialPromptText,
  loadBackdropDataUri,
  truncateAtWordBoundary,
} from './aiEditorialImageGenerator.js';
import type { LoadedFonts } from './videoGenerator.js';

export type IncidentDiagramArchetype =
  | 'community_lynching'
  | 'moto_robbery'
  | 'homicide_investigation'
  | 'traffic_crash'
  | 'police_operation'
  | 'fire_rescue'
  | 'road_blockade_landslide'
  | 'jail_riot_turi'
  | 'fraud_scam_commerce'
  | 'citizen_denuncia';

export type StickmanPose =
  | 'alert_crowd'
  | 'vehicle_fire'
  | 'moto_chase'
  | 'pedestrian_alert'
  | 'crime_tape'
  | 'police_patrol'
  | 'ecu911_call'
  | 'car_collision'
  | 'ambulance_aid'
  | 'handcuff_arrest'
  | 'fire_truck'
  | 'landslide_road'
  | 'prison_perimeter'
  | 'shop_scam'
  | 'neighborhood_report';

export interface StickmanStoryboardStep {
  step: 1 | 2 | 3;
  label: string;
  caption: string;
  pose: StickmanPose;
}

const VALID_STICKMAN_POSES = new Set<StickmanPose>([
  'alert_crowd',
  'vehicle_fire',
  'moto_chase',
  'pedestrian_alert',
  'crime_tape',
  'police_patrol',
  'ecu911_call',
  'car_collision',
  'ambulance_aid',
  'handcuff_arrest',
  'fire_truck',
  'landslide_road',
  'prison_perimeter',
  'shop_scam',
  'neighborhood_report',
]);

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
 * Classifies high-impact crime, emergency, infrastructure, or citizen-report stories
 * into one of 10 local Cuenca/Azuay schematic storyboard archetypes.
 */
export function classifyIncidentDiagramArchetype(
  title: string,
  summary = ''
): IncidentDiagramArchetype | null {
  const folded = normalizeIncidentForClassification(`${title} ${summary}`);
  if (
    /\b(carcel\s+de\s+turi|crs\s+turi|amotinamient\w*|fuga\s+de\s+reos|privad[oa]s?\s+de\s+libertad|\bppl\b|preso\s+hallado)\b/i.test(
      folded
    )
  ) {
    return 'jail_riot_turi';
  }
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
  if (/\b(incendio\w*|bomberos|fuego\s+estructural|fuga\s+de\s+gas|explosi[oó]n\w*|en\s+llamas)\b/i.test(folded)) {
    return 'fire_rescue';
  }
  if (
    /\b(deslizamient\w*|derrumbe\w*|socav[oó]n\w*|cierre\s+vial|via\s+cerrada|aluvion\w*|desbordamient\w*|inundacion\s+vial)\b/i.test(
      folded
    )
  ) {
    return 'road_blockade_landslide';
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
  if (/\b(estafa\w*|billetes\s+falsos|modalidad\s+de\s+descuido|clonaci[oó]n|fraude\s+comercial)\b/i.test(folded)) {
    return 'fraud_scam_commerce';
  }
  if (
    /\b(denuncia\s+ciudadana|denuncia\s+vecinal|alerta\s+vecinal|bache\s+peligroso|luminaria\s+danada|fuga\s+de\s+agua\s+potable)\b/i.test(
      folded
    )
  ) {
    return 'citizen_denuncia';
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

function stickFigure(
  cx: number,
  topY: number,
  options?: {
    ink?: string;
    armLeft?: [number, number];
    armRight?: [number, number];
    legLeft?: [number, number];
    legRight?: [number, number];
    tiltX?: number;
  }
): string {
  const ink = options?.ink || '#18181b';
  const tilt = options?.tiltX ?? 0;
  const shoulderY = topY + 24;
  const hipY = topY + 58;
  const hipX = cx + tilt;
  const lArm = options?.armLeft || [cx - 18, shoulderY + 18];
  const rArm = options?.armRight || [cx + 18, shoulderY + 18];
  const lLeg = options?.legLeft || [hipX - 15, hipY + 30];
  const rLeg = options?.legRight || [hipX + 15, hipY + 30];
  const footMidX = Math.round((lLeg[0] + rLeg[0]) / 2);
  const footY = Math.min(162, Math.max(lLeg[1], rLeg[1]) + 2);

  return `
    <ellipse cx="${footMidX}" cy="${footY}" rx="17" ry="3.5" fill="#18181b" fill-opacity="0.11"/>
    <circle cx="${cx}" cy="${topY + 10}" r="11" fill="#fffdf9" stroke="${ink}" stroke-width="5"/>
    <line x1="${cx}" y1="${topY + 21}" x2="${hipX}" y2="${hipY}" stroke="${ink}" stroke-width="5.5" stroke-linecap="round"/>
    <polyline points="${lArm[0]},${lArm[1]} ${cx},${shoulderY + 2} ${rArm[0]},${rArm[1]}" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="${lLeg[0]},${lLeg[1]} ${hipX},${hipY} ${rLeg[0]},${rLeg[1]}" fill="none" stroke="${ink}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
  `;
}

/**
 * Renders a standalone 224x176 crisp stickman scene vector SVG (zero embedded text,
 * font-independent across Linux/Windows) over a warm Cuenca Andean architectural backdrop.
 */
export function renderStickmanPoseSvg(pose: StickmanPose, accent = '#dc2626'): string {
  const stageBg = `
    <rect width="224" height="176" rx="12" fill="#fbf7f0" stroke="#e4d9c9" stroke-width="2"/>
    <path d="M4 114 Q42 78 88 102 Q138 66 184 96 L220 84 L220 128 L4 128 Z" fill="#efe7da"/>
    <path d="M18 128 L18 98 L44 90 L70 98 L70 128 M152 128 L152 96 L176 86 L200 96 L200 128 M96 128 L96 100 Q112 88 128 100 L128 128" fill="#e5dac8"/>
    <rect x="6" y="128" width="212" height="42" rx="6" fill="#ebe3d5"/>
    <line x1="16" y1="154" x2="208" y2="154" stroke="#9c9388" stroke-width="2.5" stroke-linecap="round"/>
    <line x1="28" y1="141" x2="64" y2="141" stroke="#cfc5b6" stroke-width="2" stroke-dasharray="10 8" stroke-linecap="round"/>
    <line x1="148" y1="141" x2="196" y2="141" stroke="#cfc5b6" stroke-width="2" stroke-dasharray="10 8" stroke-linecap="round"/>
  `;

  let art = '';
  switch (pose) {
    case 'alert_crowd':
      art = `
        <circle cx="112" cy="40" r="24" fill="${accent}" fill-opacity="0.14" stroke="${accent}" stroke-width="2.5" stroke-dasharray="6 4"/>
        <polygon points="112,24 123,46 101,46" fill="${accent}"/>
        ${stickFigure(64, 64, { armLeft: [46, 72], armRight: [84, 70] })}
        ${stickFigure(160, 64, { armLeft: [140, 70], armRight: [178, 72] })}
        <path d="M88 118 L136 118" stroke="${accent}" stroke-width="3.5" stroke-dasharray="6 4"/>
      `;
      break;
    case 'vehicle_fire':
      art = `
        <rect x="64" y="106" width="96" height="36" rx="8" fill="#292524"/>
        <rect x="82" y="84" width="56" height="24" rx="6" fill="#44403c"/>
        <circle cx="88" cy="144" r="11" fill="#faf7f2" stroke="#18181b" stroke-width="4.5"/>
        <circle cx="136" cy="144" r="11" fill="#faf7f2" stroke="#18181b" stroke-width="4.5"/>
        <path d="M98 82 C92 58, 114 48, 110 28 C126 42, 136 62, 126 82 Z" fill="${accent}"/>
        <path d="M107 82 C104 68, 116 62, 115 48 C122 58, 126 70, 119 82 Z" fill="#fbbf24"/>
        ${stickFigure(34, 66, { armRight: [54, 72] })}
      `;
      break;
    case 'moto_chase':
      art = `
        <path d="M36 44 C82 22, 134 24, 178 46" fill="none" stroke="${accent}" stroke-width="3.5" stroke-dasharray="7 5"/>
        <polygon points="184,49 169,48 176,37" fill="${accent}"/>
        <circle cx="54" cy="138" r="16" fill="none" stroke="#18181b" stroke-width="5"/>
        <circle cx="110" cy="138" r="16" fill="none" stroke="#18181b" stroke-width="5"/>
        <path d="M54 138 L76 110 L102 110 L110 138 M80 110 L92 94 L108 96" fill="none" stroke="#18181b" stroke-width="5" stroke-linecap="round"/>
        ${stickFigure(78, 56, { tiltX: 8, armRight: [104, 88], legLeft: [66, 126], legRight: [88, 126] })}
        ${stickFigure(176, 62, { tiltX: 10, armLeft: [158, 72], armRight: [194, 70], legLeft: [164, 152], legRight: [194, 148] })}
      `;
      break;
    case 'pedestrian_alert':
      art = `
        <circle cx="112" cy="84" r="46" fill="${accent}" fill-opacity="0.10" stroke="${accent}" stroke-width="2.5" stroke-dasharray="6 5"/>
        ${stickFigure(92, 62, { armLeft: [70, 62], armRight: [114, 64] })}
        <rect x="132" y="88" width="22" height="36" rx="4" fill="#18181b"/>
        <rect x="136" y="94" width="14" height="22" rx="2" fill="#fbbf24"/>
        <path d="M162 96 Q176 106 162 116" fill="none" stroke="${accent}" stroke-width="3.5" stroke-linecap="round"/>
        <path d="M170 88 Q190 106 170 124" fill="none" stroke="${accent}" stroke-width="3.5" stroke-linecap="round"/>
      `;
      break;
    case 'crime_tape':
      art = `
        <rect x="22" y="100" width="180" height="20" rx="4" fill="#fbbf24" stroke="#18181b" stroke-width="2"/>
        <path d="M36 100 L48 120 M68 100 L80 120 M100 100 L112 120 M132 100 L144 120 M164 100 L176 120" stroke="#18181b" stroke-width="3.5"/>
        ${stickFigure(66, 50, { armRight: [88, 86] })}
        ${stickFigure(158, 50, { armLeft: [136, 86] })}
        <polygon points="112,132 122,152 102,152" fill="${accent}"/>
      `;
      break;
    case 'police_patrol':
      art = `
        <rect x="44" y="102" width="136" height="38" rx="9" fill="#18181b"/>
        <rect x="68" y="76" width="84" height="28" rx="7" fill="#44403c"/>
        <rect x="92" y="64" width="18" height="10" rx="3" fill="${accent}"/>
        <rect x="112" y="64" width="18" height="10" rx="3" fill="#fbbf24"/>
        <circle cx="74" cy="142" r="13" fill="#faf7f2" stroke="#18181b" stroke-width="4.5"/>
        <circle cx="150" cy="142" r="13" fill="#faf7f2" stroke="#18181b" stroke-width="4.5"/>
        <path d="M98 48 Q112 34 126 48" fill="none" stroke="${accent}" stroke-width="3.5" stroke-linecap="round"/>
      `;
      break;
    case 'ecu911_call':
      art = `
        ${stickFigure(68, 60, { armRight: [94, 72] })}
        <rect x="92" y="66" width="14" height="22" rx="3" fill="#18181b"/>
        <path d="M116 66 C138 50, 152 50, 174 66" fill="none" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
        <polygon points="178,69 164,68 171,57" fill="${accent}"/>
        <circle cx="164" cy="108" r="28" fill="${accent}" fill-opacity="0.14" stroke="${accent}" stroke-width="3"/>
        <rect x="150" y="96" width="28" height="22" rx="5" fill="#18181b"/>
        <rect x="158" y="88" width="12" height="7" rx="2" fill="${accent}"/>
      `;
      break;
    case 'car_collision':
      art = `
        <rect x="20" y="108" width="76" height="32" rx="8" fill="#292524" transform="rotate(-6 58 124)"/>
        <rect x="128" y="108" width="76" height="32" rx="8" fill="#44403c" transform="rotate(6 166 124)"/>
        <circle cx="40" cy="142" r="10" fill="#faf7f2" stroke="#18181b" stroke-width="4"/>
        <circle cx="78" cy="142" r="10" fill="#faf7f2" stroke="#18181b" stroke-width="4"/>
        <circle cx="146" cy="142" r="10" fill="#faf7f2" stroke="#18181b" stroke-width="4"/>
        <circle cx="184" cy="142" r="10" fill="#faf7f2" stroke="#18181b" stroke-width="4"/>
        <polygon points="112,50 132,88 92,88" fill="#fbbf24" stroke="#18181b" stroke-width="2.5"/>
        <line x1="112" y1="62" x2="112" y2="75" stroke="#18181b" stroke-width="4" stroke-linecap="round"/>
        <circle cx="112" cy="82" r="2.5" fill="#18181b"/>
      `;
      break;
    case 'ambulance_aid':
      art = `
        <rect x="50" y="84" width="124" height="56" rx="10" fill="#ffffff" stroke="#18181b" stroke-width="4"/>
        <rect x="132" y="94" width="32" height="22" rx="4" fill="#e7e5e4"/>
        <rect x="86" y="98" width="8" height="24" fill="${accent}"/>
        <rect x="78" y="106" width="24" height="8" fill="${accent}"/>
        <rect x="96" y="72" width="18" height="10" rx="3" fill="${accent}"/>
        <circle cx="78" cy="142" r="12" fill="#faf7f2" stroke="#18181b" stroke-width="4.5"/>
        <circle cx="146" cy="142" r="12" fill="#faf7f2" stroke="#18181b" stroke-width="4.5"/>
      `;
      break;
    case 'handcuff_arrest':
      art = `
        ${stickFigure(76, 60, { armRight: [106, 94] })}
        ${stickFigure(148, 62, { armLeft: [118, 96], armRight: [134, 102] })}
        <circle cx="112" cy="96" r="7" fill="none" stroke="${accent}" stroke-width="3.5"/>
        <circle cx="124" cy="98" r="7" fill="none" stroke="${accent}" stroke-width="3.5"/>
      `;
      break;
    case 'fire_truck':
      art = `
        <rect x="42" y="92" width="140" height="48" rx="9" fill="${accent}"/>
        <rect x="136" y="100" width="34" height="20" rx="4" fill="#faf7f2"/>
        <line x1="56" y1="84" x2="146" y2="54" stroke="#18181b" stroke-width="6" stroke-linecap="round"/>
        <path d="M150 54 Q176 42 192 66" fill="none" stroke="#d97706" stroke-width="4" stroke-dasharray="5 4"/>
        <circle cx="74" cy="142" r="12" fill="#faf7f2" stroke="#18181b" stroke-width="4.5"/>
        <circle cx="150" cy="142" r="12" fill="#faf7f2" stroke="#18181b" stroke-width="4.5"/>
      `;
      break;
    case 'landslide_road':
      art = `
        <path d="M18 46 L94 148 L18 148 Z" fill="#57534e"/>
        <circle cx="96" cy="134" r="14" fill="#44403c"/>
        <circle cx="120" cy="140" r="11" fill="#78716c"/>
        <polygon points="154,68 182,114 126,114" fill="#fbbf24" stroke="#18181b" stroke-width="3"/>
        <line x1="154" y1="82" x2="154" y2="98" stroke="#18181b" stroke-width="4" stroke-linecap="round"/>
        <circle cx="154" cy="105" r="2.5" fill="#18181b"/>
        <path d="M138 134 H192" stroke="${accent}" stroke-width="4" stroke-dasharray="8 5"/>
      `;
      break;
    case 'prison_perimeter':
      art = `
        <rect x="52" y="64" width="120" height="86" rx="6" fill="none" stroke="#18181b" stroke-width="4.5"/>
        <line x1="76" y1="64" x2="76" y2="150" stroke="#44403c" stroke-width="4"/>
        <line x1="100" y1="64" x2="100" y2="150" stroke="#44403c" stroke-width="4"/>
        <line x1="124" y1="64" x2="124" y2="150" stroke="#44403c" stroke-width="4"/>
        <line x1="148" y1="64" x2="148" y2="150" stroke="#44403c" stroke-width="4"/>
        <circle cx="112" cy="40" r="12" fill="${accent}"/>
        <path d="M84 40 Q112 18 140 40" fill="none" stroke="${accent}" stroke-width="3.5" stroke-dasharray="6 4"/>
      `;
      break;
    case 'shop_scam':
      art = `
        <rect x="44" y="96" width="136" height="10" rx="3" fill="#44403c"/>
        ${stickFigure(76, 56, { armRight: [104, 86] })}
        ${stickFigure(148, 56, { armLeft: [120, 86] })}
        <rect x="100" y="76" width="24" height="14" rx="2" fill="#fbbf24" stroke="#18181b" stroke-width="2"/>
        <circle cx="112" cy="83" r="3" fill="${accent}"/>
      `;
      break;
    case 'neighborhood_report':
    default:
      art = `
        ${stickFigure(74, 62, { armRight: [104, 72] })}
        <rect x="96" y="68" width="18" height="28" rx="4" fill="#18181b"/>
        <path d="M156 54 C140 54, 128 66, 128 82 C128 102, 156 128, 156 128 C156 128, 184 102, 184 82 C184 66, 172 54, 156 54 Z" fill="${accent}"/>
        <circle cx="156" cy="82" r="9" fill="#faf7f2"/>
        <path d="M118 82 H126" stroke="${accent}" stroke-width="3.5" stroke-dasharray="4 3"/>
      `;
      break;
  }

  return `<svg width="224" height="176" viewBox="0 0 224 176" xmlns="http://www.w3.org/2000/svg">${stageBg}${art}</svg>`;
}

/**
 * Builds a complete 896x452 SVG storyboard diagram (used as clean vector fallback/export)
 * containing 3 chronological stickman steps.
 */
export function buildStickmanStoryboardSvg(
  steps: readonly StickmanStoryboardStep[],
  accent = '#dc2626',
  activeStep: 1 | 2 | 3 = 3
): string {
  const safeSteps = steps.slice(0, 3);
  const panels = safeSteps
    .map((item, idx) => {
      const x = 22 + idx * 296;
      const isActive = item.step === activeStep;
      const opacity = item.step > activeStep ? '0.35' : '1';
      const borderColor = isActive ? accent : '#d6d3d1';
      const innerPose = renderStickmanPoseSvg(item.pose, accent)
        .replace(/^<svg[^>]*>/, '')
        .replace(/<\/svg>$/, '');
      const arrow =
        idx < 2
          ? `<path d="M${x + 266} 226 H${x + 286}" stroke="${accent}" stroke-width="4" stroke-linecap="round"/><polygon points="${x + 291},226 ${x + 280},219 ${x + 280},233" fill="${accent}"/>`
          : '';
      return `
        <g opacity="${opacity}">
          <rect x="${x}" y="20" width="260" height="412" rx="16" fill="#faf7f2" stroke="${borderColor}" stroke-width="${isActive ? 4 : 2}"/>
          <circle cx="${x + 28}" cy="46" r="14" fill="${accent}"/>
          <text x="${x + 28}" y="51" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#ffffff" text-anchor="middle">${item.step}</text>
          <text x="${x + 50}" y="51" font-family="Arial, sans-serif" font-size="13" font-weight="bold" fill="#1c1917">${escapeXml(truncateAtWordBoundary(item.label, 20).toUpperCase())}</text>
          <g transform="translate(${x + 18}, 74)">${innerPose}</g>
          <text x="${x + 130}" y="314" font-family="Arial, sans-serif" font-size="15" font-weight="bold" fill="#292524" text-anchor="middle">${escapeXml(truncateAtWordBoundary(item.caption, 42))}</text>
        </g>
        ${arrow}
      `;
    })
    .join('');

  return `<svg width="896" height="452" viewBox="0 0 896 452" xmlns="http://www.w3.org/2000/svg">
    <rect width="896" height="452" rx="18" fill="#141210" stroke="#292524" stroke-width="2"/>
    ${panels}
  </svg>`;
}

export function getDefaultStickmanSteps(
  archetype: IncidentDiagramArchetype,
  locationLabel?: string
): StickmanStoryboardStep[] {
  const sector = truncateAtWordBoundary(locationLabel || 'Cuenca', 22);
  switch (archetype) {
    case 'community_lynching':
      return [
        { step: 1, label: 'Alerta vecinal', caption: `Moradores interceptan presunto delito en ${sector}`, pose: 'alert_crowd' },
        { step: 2, label: 'Tensión en vía', caption: 'Comunidad retiene vehículo y activa alarma', pose: 'vehicle_fire' },
        { step: 3, label: 'Llegada ECU 911', caption: 'Policía retoma control e inicia diligencias', pose: 'police_patrol' },
      ];
    case 'moto_robbery':
      return [
        { step: 1, label: 'Acecho en moto', caption: `Sospechosos circulan por calle de ${sector}`, pose: 'moto_chase' },
        { step: 2, label: 'Asalto reportado', caption: 'Víctima alerta a vecinos y cámaras del sector', pose: 'pedestrian_alert' },
        { step: 3, label: 'Operativo zonal', caption: 'Patrulleros rastrean ruta de escape', pose: 'police_patrol' },
      ];
    case 'homicide_investigation':
      return [
        { step: 1, label: 'Aviso al 911', caption: `Ciudadanos reportan emergencia en ${sector}`, pose: 'ecu911_call' },
        { step: 2, label: 'Perímetro', caption: 'Policía acordona escena sin paso vehicular', pose: 'crime_tape' },
        { step: 3, label: 'Peritaje DINASED', caption: 'Unidades recogen indicios y testimonios', pose: 'police_patrol' },
      ];
    case 'traffic_crash':
      return [
        { step: 1, label: 'Impacto vial', caption: `Siniestro entre vehículos en ${sector}`, pose: 'car_collision' },
        { step: 2, label: 'Auxilio médico', caption: 'Paramédicos atienden heridos en la calzada', pose: 'ambulance_aid' },
        { step: 3, label: 'Desvío EMOV', caption: 'Agentes habilitan ruta alterna en la zona', pose: 'crime_tape' },
      ];
    case 'fire_rescue':
      return [
        { step: 1, label: 'Foco de humo', caption: `Vecinos alertan llamas o fuga en ${sector}`, pose: 'ecu911_call' },
        { step: 2, label: 'Control bomberos', caption: 'Cuerpo de Bomberos contiene la emergencia', pose: 'fire_truck' },
        { step: 3, label: 'Zona asegurada', caption: 'Equipos verifican estructura sin riesgos', pose: 'ambulance_aid' },
      ];
    case 'road_blockade_landslide':
      return [
        { step: 1, label: 'Afectación vial', caption: `Lluvias o derrumbe cubren vía en ${sector}`, pose: 'landslide_road' },
        { step: 2, label: 'Paso restringido', caption: 'Autoridades colocan señalización preventiva', pose: 'crime_tape' },
        { step: 3, label: 'Maquinaria vial', caption: 'Equipos trabajan para despejar carriles', pose: 'neighborhood_report' },
      ];
    case 'jail_riot_turi':
      return [
        { step: 1, label: 'Alerta interna', caption: 'Reportan incidente dentro del centro Turi', pose: 'prison_perimeter' },
        { step: 2, label: 'Cerco externo', caption: 'Policía y FF.AA. refuerzan anillo de control', pose: 'police_patrol' },
        { step: 3, label: 'Verificación', caption: 'Autoridades mantienen vigilancia en el sector', pose: 'crime_tape' },
      ];
    case 'fraud_scam_commerce':
      return [
        { step: 1, label: 'Abordaje local', caption: `Sujetos engañan en comercio de ${sector}`, pose: 'shop_scam' },
        { step: 2, label: 'Alerta ciudadana', caption: 'Comerciantes revisan cámaras y billetes', pose: 'pedestrian_alert' },
        { step: 3, label: 'Denuncia formal', caption: 'Policía recopila pistas para identificarlos', pose: 'ecu911_call' },
      ];
    case 'citizen_denuncia':
      return [
        { step: 1, label: 'Reporte vecino', caption: `Morador registra falla o riesgo en ${sector}`, pose: 'neighborhood_report' },
        { step: 2, label: 'Validación mapa', caption: 'Otros vecinos confirman afectación real', pose: 'alert_crowd' },
        { step: 3, label: 'Gestión pública', caption: 'Aviso exige respuesta municipal oportuna', pose: 'ecu911_call' },
      ];
    case 'police_operation':
    default:
      return [
        { step: 1, label: 'Seguimiento', caption: `Investigación previa en sector ${sector}`, pose: 'ecu911_call' },
        { step: 2, label: 'Intervención', caption: 'Patrulleros y agentes ejecutan operativo', pose: 'police_patrol' },
        { step: 3, label: 'Aprehensión', caption: 'Sospechosos e indicios quedan bajo orden judicial', pose: 'handcuff_arrest' },
      ];
  }
}

/**
 * Asks the active free LLM chain for a 3-step chronological stickman storyboard
 * grounded in the specific headline and location, falling back cleanly offline.
 */
export async function planStickmanStoryboardSteps(input: {
  archetype: IncidentDiagramArchetype;
  title: string;
  summary?: string;
  locationLabel?: string;
  keyPoints?: readonly string[];
}): Promise<StickmanStoryboardStep[]> {
  const fallback = getDefaultStickmanSteps(input.archetype, input.locationLabel);
  const validPoses = Array.from(VALID_STICKMAN_POSES).join(', ');
  const prompt = `Headline: ${input.title}
Summary: ${(input.summary || '').slice(0, 260)}
Location: ${input.locationLabel || 'Cuenca, Ecuador'}
Key facts: ${(input.keyPoints || []).slice(0, 2).join(' | ')}

Create a neutral 3-step chronological visual storyboard in Spanish for a stickman explanatory card ("Reconstrucción ilustrativa").
Rules:
- Zero personal names, zero plates, zero gore/graphic violence.
- Output strictly a JSON array of 3 objects: [{"label":"2-3 words max 20 chars","caption":"max 48 chars in Spanish","pose":"ONE_VALID_POSE"}]
- Valid poses: ${validPoses}
Output ONLY raw JSON.`;

  const raw = await generateShortEditorialPromptText(prompt, 0.25, 280);
  if (!raw) return fallback;

  try {
    const cleaned = raw.replace(/^```json\s*|^```\s*|```\s*$/gi, '').trim();
    const match = cleaned.match(/\[[\s\S]*\]/);
    if (!match) return fallback;
    const parsed = JSON.parse(match[0]) as Array<{ label?: string; caption?: string; pose?: string }>;
    if (!Array.isArray(parsed) || parsed.length < 3) return fallback;

    const steps: StickmanStoryboardStep[] = [];
    for (let i = 0; i < 3; i += 1) {
      const row = parsed[i];
      const def = fallback[i]!;
      const poseRaw = String(row?.pose || '').trim() as StickmanPose;
      const pose = VALID_STICKMAN_POSES.has(poseRaw) ? poseRaw : def.pose;
      const label = truncateAtWordBoundary(String(row?.label || '').trim(), 20) || def.label;
      const caption = truncateAtWordBoundary(String(row?.caption || '').trim(), 48) || def.caption;
      steps.push({
        step: (i + 1) as 1 | 2 | 3,
        label,
        caption,
        pose,
      });
    }
    return steps;
  } catch {
    return fallback;
  }
}

const ARCHETYPE_METADATA: Record<
  IncidentDiagramArchetype,
  { badge: string; heading: string; accent: string }
> = {
  community_lynching: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · ALERTA COMUNITARIA',
    heading: 'Secuencia comunitaria y despliegue ECU 911',
    accent: '#dc2626',
  },
  moto_robbery: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · ROBO / ASALTO',
    heading: 'Dinámica reportada del asalto',
    accent: '#ef4444',
  },
  homicide_investigation: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · PERITAJE',
    heading: 'Escena bajo peritaje e investigación',
    accent: '#ef4444',
  },
  traffic_crash: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · TRÁNSITO',
    heading: 'Atención vial y desvíos en el sector',
    accent: '#f59e0b',
  },
  police_operation: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · OPERATIVO',
    heading: 'Secuencia del operativo policial',
    accent: '#dc2626',
  },
  fire_rescue: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · BOMBEROS',
    heading: 'Respuesta ante emergencia e incendio',
    accent: '#d97706',
  },
  road_blockade_landslide: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · CIERRE VIAL',
    heading: 'Estado vial y desvíos preventivos',
    accent: '#f59e0b',
  },
  jail_riot_turi: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · SEGURIDAD TURI',
    heading: 'Control perimetral en el centro Turi',
    accent: '#dc2626',
  },
  fraud_scam_commerce: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · PREVENCIÓN',
    heading: 'Alerta preventiva ante modalidad de engaño',
    accent: '#d97706',
  },
  citizen_denuncia: {
    badge: 'RECONSTRUCCIÓN ILUSTRATIVA · DENUNCIA VECINAL',
    heading: 'Reporte comunitario geolocalizado',
    accent: '#dc2626',
  },
};

/**
 * Renders an independent 1080x1920 stickman storyboard visual scene for Reels,
 * keeping y > 960 dark and clean for subtitles and avoiding overlap with HD maps.
 */
export async function renderIncidentDiagramScene(input: {
  archetype: IncidentDiagramArchetype;
  title: string;
  locationLabel: string;
  keyPoints?: readonly string[];
  zone: string;
  backgroundPhotoPath?: string;
  steps?: readonly StickmanStoryboardStep[];
  activeStep?: 1 | 2 | 3;
  outPath: string;
  fonts: LoadedFonts;
}): Promise<string> {
  const dir = dirname(input.outPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  const meta = ARCHETYPE_METADATA[input.archetype];
  const steps =
    input.steps && input.steps.length === 3
      ? input.steps
      : getDefaultStickmanSteps(input.archetype, input.locationLabel || input.zone);
  const activeStep: 1 | 2 | 3 = input.activeStep || 3;
  const activeStepObj = steps[activeStep - 1] || steps[0]!;

  const heroPoseSvg = renderStickmanPoseSvg(activeStepObj.pose, meta.accent);
  const heroPng = await sharp(Buffer.from(heroPoseSvg), { density: 192 })
    .resize(400, 314, { fit: 'contain', background: { r: 251, g: 247, b: 240, alpha: 0 } })
    .png()
    .toBuffer();
  const heroPoseUri = `data:image/png;base64,${heroPng.toString('base64')}`;

  const backdropUri = await loadBackdropDataUri(input.backgroundPhotoPath);
  const sectorText = truncateAtWordBoundary(input.locationLabel || input.zone || 'Cuenca', 48);
  const summaryLine = truncateAtWordBoundary(input.keyPoints?.[0] || input.title || '', 104);
  const stepTitle = truncateAtWordBoundary(activeStepObj.label, 24).toUpperCase();
  const stepNarrative = truncateAtWordBoundary(activeStepObj.caption, 86);

  const timelineNodes: Array<Record<string, unknown>> = [];
  steps.forEach((step, idx) => {
    const isCurrent = step.step === activeStep;
    const isCompleted = step.step < activeStep;
    const isFuture = step.step > activeStep;
    timelineNodes.push({
      type: 'div',
      props: {
        style: {
          flex: 1,
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          gap: '10px',
          backgroundColor: isCurrent ? '#faf7f2' : isCompleted ? '#292524' : 'rgba(41, 37, 36, 0.55)',
          borderRadius: '12px',
          padding: '10px 12px',
          border: isCurrent
            ? `3px solid ${meta.accent}`
            : isCompleted
              ? '1.5px solid #57534e'
              : '1.5px solid rgba(255, 255, 255, 0.12)',
          opacity: isFuture ? 0.52 : 1,
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                width: '32px',
                height: '32px',
                borderRadius: '999px',
                backgroundColor: isCurrent ? meta.accent : isCompleted ? '#57534e' : '#44403c',
                color: '#ffffff',
                fontSize: '16px',
                fontWeight: 900,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              },
              children: String(step.step),
            },
          },
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '15px',
                      fontWeight: 900,
                      letterSpacing: '0.04em',
                      color: isCurrent ? '#1c1917' : '#f5f5f4',
                      textTransform: 'uppercase',
                    },
                    children: truncateAtWordBoundary(step.label, 18),
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '13px',
                      fontWeight: 700,
                      color: isCurrent ? meta.accent : '#a8a29e',
                    },
                    children: isCurrent ? 'EN ESCENA' : isCompleted ? 'REGISTRADO' : 'SIGUIENTE',
                  },
                },
              ],
            },
          },
        ],
      },
    });
    if (idx < 2) {
      timelineNodes.push({
        type: 'div',
        props: {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '24px',
          },
          children: [
            {
              type: 'svg',
              props: {
                width: 18,
                height: 18,
                viewBox: '0 0 18 18',
                fill: 'none',
                children: [
                  {
                    type: 'path',
                    props: {
                      d: 'M3 9H14M10 5L14 9L10 13',
                      stroke: meta.accent,
                      strokeWidth: 2.5,
                      strokeLinecap: 'round',
                      strokeLinejoin: 'round',
                    },
                  },
                ],
              },
            },
          ],
        },
      });
    }
  });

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
          padding: '248px 48px 0',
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
                height: '960px',
                background:
                  'linear-gradient(180deg, rgba(12, 10, 9, 0) 0%, rgba(12, 10, 9, 0.62) 22%, rgba(12, 10, 9, 0.90) 58%, rgba(12, 10, 9, 0.98) 100%)',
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
                gap: '12px',
                backgroundColor: 'rgba(20, 18, 16, 0.95)',
                border: '1px solid rgba(255, 255, 255, 0.16)',
                borderTop: `6px solid ${meta.accent}`,
                borderRadius: '14px',
                padding: '20px 24px 22px',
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
                                  fontSize: '17px',
                                  fontWeight: 900,
                                  letterSpacing: '0.10em',
                                  color: input.archetype === 'traffic_crash' || input.archetype === 'road_blockade_landslide' ? '#fbbf24' : '#f87171',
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
                      fontSize: '30px',
                      fontWeight: 700,
                      lineHeight: 1.14,
                      color: '#ffffff',
                    },
                    children: `${meta.heading} · ${sectorText}`,
                  },
                },
                // Hero Active-Step Spotlight Card
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: '22px',
                      backgroundColor: '#faf7f2',
                      borderRadius: '14px',
                      border: `3px solid ${meta.accent}`,
                      padding: '16px 20px',
                    },
                    children: [
                      {
                        type: 'img',
                        props: {
                          src: heroPoseUri,
                          width: 400,
                          height: 314,
                          style: {
                            width: '400px',
                            height: '314px',
                            borderRadius: '10px',
                            objectFit: 'contain',
                            flexShrink: 0,
                          },
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'center',
                            gap: '10px',
                            flex: 1,
                          },
                          children: [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  display: 'flex',
                                  alignSelf: 'flex-start',
                                  backgroundColor: meta.accent,
                                  color: '#ffffff',
                                  fontSize: '15px',
                                  fontWeight: 900,
                                  letterSpacing: '0.08em',
                                  padding: '5px 12px',
                                  borderRadius: '999px',
                                },
                                children: `PASO ${activeStep} DE 3`,
                              },
                            },
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontSize: '28px',
                                  fontWeight: 900,
                                  lineHeight: 1.12,
                                  color: '#1c1917',
                                },
                                children: stepTitle,
                              },
                            },
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontSize: '23px',
                                  fontWeight: 700,
                                  lineHeight: 1.26,
                                  color: '#292524',
                                },
                                children: stepNarrative,
                              },
                            },
                            ...(summaryLine
                              ? [
                                  {
                                    type: 'div',
                                    props: {
                                      style: {
                                        fontSize: '17px',
                                        fontWeight: 400,
                                        lineHeight: 1.26,
                                        color: '#57534e',
                                        borderTop: '1px solid #d6d3d1',
                                        paddingTop: '8px',
                                      },
                                      children: summaryLine,
                                    },
                                  },
                                ]
                              : []),
                          ],
                        },
                      },
                    ],
                  },
                },
                // 3-Step Timeline Progress Strip
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'row',
                      alignItems: 'stretch',
                      width: '100%',
                    },
                    children: timelineNodes,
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

export type IncidentScenographyStyle = 'stickman-v3' | 'ai-diorama' | 'tactical-dossier';
export type IncidentDioramaArtStyle = 'vox-isometric' | 'woodcut-noir' | 'architectural-cutaway';

const VALID_SCENOGRAPHY_STYLES = new Set<IncidentScenographyStyle>([
  'stickman-v3',
  'ai-diorama',
  'tactical-dossier',
]);

const DIORAMA_ART_STYLES: readonly IncidentDioramaArtStyle[] = [
  'vox-isometric',
  'woodcut-noir',
  'architectural-cutaway',
];

function fnv1aHash32(raw: string): number {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Selects which visual scenography style an incident Reel uses (`stickman-v3`, `ai-diorama`,
 * or `tactical-dossier`), preventing monotonic stickman repetition and rotating away from the
 * last two used styles when all candidates are available.
 */
export function selectIncidentScenographyStyle(input: {
  slug: string;
  archetype: IncidentDiagramArchetype;
  hasAiImageProvider: boolean;
  keyPointCount: number;
  recentStyles?: readonly IncidentScenographyStyle[];
}): IncidentScenographyStyle {
  const pool: IncidentScenographyStyle[] = ['stickman-v3'];
  if (input.hasAiImageProvider) pool.push('ai-diorama');
  if (input.keyPointCount >= 2) pool.push('tactical-dossier');

  let idx = fnv1aHash32(`${input.slug}::${input.archetype}`) % pool.length;

  if (pool.length > 1 && input.recentStyles && input.recentStyles.length > 0) {
    const recent = input.recentStyles.filter((s) => pool.includes(s));
    const lastStyle = recent[recent.length - 1];
    if (pool.length >= 3 && recent.length >= 2) {
      const prevTwo = new Set(recent.slice(-2));
      if (prevTwo.has(pool[idx]!)) {
        const fresh = pool.find((s) => !prevTwo.has(s));
        if (fresh) return fresh;
      }
    }
    if (lastStyle && pool[idx] === lastStyle) {
      idx = (idx + 1) % pool.length;
    }
  }

  return pool[idx]!;
}

/**
 * Rotates art direction for AI editorial dioramas so consecutive AI scenes look varied.
 */
export function selectIncidentDioramaArtStyle(
  slug: string,
  archetype: IncidentDiagramArchetype
): IncidentDioramaArtStyle {
  const idx = fnv1aHash32(`${slug}::${archetype}::diorama`) % DIORAMA_ART_STYLES.length;
  return DIORAMA_ART_STYLES[idx]!;
}

function defaultScenographyHistoryPath(customPath?: string): string {
  return customPath || resolve(tmpdir(), 'cholofino-scenography-style-history.json');
}

export function readRecentScenographyStyles(statePath?: string): IncidentScenographyStyle[] {
  const target = defaultScenographyHistoryPath(statePath);
  try {
    if (!existsSync(target)) return [];
    const parsed = JSON.parse(readFileSync(target, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is IncidentScenographyStyle => VALID_SCENOGRAPHY_STYLES.has(s as IncidentScenographyStyle))
      .slice(-6);
  } catch {
    return [];
  }
}

export function recordScenographyStyle(style: IncidentScenographyStyle, statePath?: string): void {
  const target = defaultScenographyHistoryPath(statePath);
  try {
    const prev = readRecentScenographyStyles(target);
    const next = [...prev, style].slice(-6);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, JSON.stringify(next), 'utf8');
  } catch {
    // Historial best-effort en tmpdir; nunca bloquea el render
  }
}
