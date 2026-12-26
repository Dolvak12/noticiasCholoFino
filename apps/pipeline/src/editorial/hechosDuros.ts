import {
  BREAKING_DAILY_OVERFLOW_MAX,
  computeHourlyPacedDailyCap,
  alcanceDe,
  getEcuadorDateKey,
  isForeignCuencaSpainStory,
  isForeignNonEcuadorStory,
  nombraElAustro,
  normalizeForMatch,
  type PublishedIndexLike,
} from '@cholofino/shared';
import { normalizarVuelco } from './vuelcos.js';

/**
 * Accidentes, incendios, muertes, delitos y cierres en Cuenca, Azuay y Cañar.
 * El 21 de diciembre de 2026 las 17 notas del día se agotaron a las 13:21 con temas de rutina y ningún
 * suceso de la tarde salió. Por eso los hechos duros tienen cupos que nadie más puede usar.
 */
export const RESERVA_HECHOS_DUROS = 5;

const AUSTRO =
  /\b(?:cuenca|azuay|canar|azogues|biblian|deleg|la troncal|gualaceo|paute|sigsig|giron|santa isabel|molleturo|ponce enriquez|chordeleg|nabon|sayausi|ricaurte|quingeo|turi|cumbe|challuabamba|el descanso|guangarcucho|gapal|tahual|guachapala|sevilla de oro|totoracocha|yanuncay|monay|sinincay|sidcay|llacao|nulti|chaucha|chiquintad|victoria del portete|austro)\b/i;

const HECHO =
  /\b(?:accidente|siniestro (?:vial|de transito)|choca(?:n|ron)?|choques?|colision(?:an|aron)?|volcamiento|vuelco|se volco|atropell\w*|incendio|explosion|derrumbes?|deslizamientos?|deslaves?|aluvion(?:es)?|desbordamiento|inundacion(?:es)?|via cerrada|cierre (?:vial|de la via)|fallec\w*|muere[n]?|murio|murieron|muerte|muert[oa]s?|cadaver|asesin\w*|homicidio|sicariato|femicidio|balacera|tiroteo|ataque armado|apunal\w*|secuestr\w*|asalt\w*|robo|roban|robaron|extorsion\w*|desaparecid[oa]s?|explot(?:o|a)|se estrell\w*|victimas? mortal(?:es)?|sin vida|persecucion|aprehend\w*|detenid[oa]s?|ahogad[oa]s?|rescat(?:e|an|aron|ad[oa]s?)|herid[oa]s?|balead[oa]s?|a tiros|disparos|arma blanca|machetazos?|cuchilladas?|atentado|rina|ataque sicarial|sicarios?|abuso sexual)\b/i;

// Estadísticas, campañas, simulacros, deportes o trámites que usan las mismas palabras.
const NO_ES_HECHO =
  /\b(?:simulacro|campana|prevencion|(?:control|tala|medida|operativo)s? preventiv[oa]s?|taller|capacita\w*|estadistic\w*|en lo que va d|balance|cifras de|aniversario|homenaje|indulto|proyecto|ordenanza|plan de|liga ?pro|campeones|campeonato|copa|futbol|clasico|gol(?:es)?|pelicula|obra de teatro|recital|abono|seguro|prevenir|recomendaciones|resumen|natural de|pase del nino|desfile|procesion|rescate (?:cultural|patrimonial|de tradiciones|del patrimonio))\b/i;

/** "CrónicaCuenca (ScrapeAtlas) [P0_CRIME_EMERGENCY]" → "CrónicaCuenca"; "W Radio Cuenca (API)" → "W Radio Cuenca". */
export function nombreVisibleFuente(nombre: string): string {
  return nombre.replace(/\s*\((?:ScrapeAtlas|API|RSSHub|WP|RSS)\)/gi, '').replace(/\s*\[P\d[^\]]*\]/g, '').trim();
}

/** Titulares de redes que anuncian urgencia sin decir qué pasó: "URGENTE | Cuenca". */
const SOLO_URGENCIA = /^\W*(?:urgente|ultima hora|alerta|atencion|ahora|de ultimo momento)\b/i;

/** Mira el titular; el resumen ubica el lugar y solo aporta el hecho si el titular es un "urgente" vacío. */
export function esHechoDuro(titulo: string, resumen = ''): boolean {
  const t = normalizarVuelco(normalizeForMatch(titulo));
  const inicio = SOLO_URGENCIA.test(t) ? normalizarVuelco(normalizeForMatch(resumen.slice(0, 160))) : '';
  if (!HECHO.test(`${t} ${inicio}`) || NO_ES_HECHO.test(`${t} ${inicio}`)) return false;
  const donde = `${t} ${normalizeForMatch(resumen.slice(0, 400))}`;
  return AUSTRO.test(donde) || nombraElAustro(donde);
}

/** Lo que tapa una vía o cae del cielo es un hecho duro, pero no violencia: usa los cupos reservados. */
const SIN_VIOLENCIA =
  /\b(?:derrumbes?|deslizamientos?|deslaves?|aluvion(?:es)?|desbordamiento|inundacion(?:es)?|via cerrada|cierre (?:vial|de la via)|rescat(?:e|an|aron|ad[oa]s?))\b/gi;

/** Cuentas del año, ordenanzas y la Cuenca de España ("provincia de Cuenca" no existe aquí). */
const NO_ES_VIOLENCIA = /\b(?:prohib\w*|regulan?|\d{1,3}\.\d{3}|provincia de cuenca)\b/i;

/** Horas que un hecho violento sigue siendo noticia, aunque haya pasado la medianoche. */
export const HORAS_DEL_PASE = 20;

/**
 * Pase total, por decisión del dueño (25 dic 2026): delitos, muertes, choques e incendios del Austro salen siempre, sin tope
 * diario, sin ritmo por hora y sin gastar el cupo de las demás notas. No quita las protecciones de personas y menores.
 * La zona se pasa solo con la nota ya escrita: la de la fuente no prueba dónde ocurrió.
 */
export function tienePase(nota: { title: string; summary?: string; zone?: string; link?: string }): boolean {
  const { title, summary = '', zone, link = '' } = nota;
  const lugar = /^(?:Cuenca|Azuay|Cañar)$/.test(zone ?? '') ? ` ${zone}.` : '';
  if (!esHechoDuro(title, `${summary.slice(0, 380)}${lugar}`)) return false;
  const t = normalizarVuelco(normalizeForMatch(title));
  const inicio = SOLO_URGENCIA.test(t) ? normalizarVuelco(normalizeForMatch(summary.slice(0, 160))) : '';
  if (!HECHO.test(`${t} ${inicio}`.replace(SIN_VIOLENCIA, ' '))) return false;
  if (NO_ES_VIOLENCIA.test(t) || isForeignCuencaSpainStory(title, summary, link)) return false;
  if (isForeignNonEcuadorStory(title, summary, link) && !nombraOtroLugarDelAustro(title)) return false;
  const { alcance, motivo } = alcanceDe({ title, summary, zone, enlace: link });
  // Girón, Déleg o El Tambo ya los reconoció la lista de lugares; aquí solo se descarta lo que pasó en otra parte.
  return alcance === 'austro' || !/^(?:ocurre en otr[ao] |nada prueba)/.test(motivo);
}

/** Azogues, Gualaceo o Molleturo no se confunden con la Cuenca de España. */
export function nombraOtroLugarDelAustro(titulo: string): boolean {
  return nombraElAustro(normalizeForMatch(titulo).replace(/\bcuenc\w*/gi, ' '));
}

export interface Cupo {
  permitido: boolean;
  publicadas: number;
  tope: number;
}

interface EntradaIndice extends PublishedIndexLike {
  normalizedTitle?: string;
  summary?: string;
}

function esDeHoy(e: EntradaIndice, hoy: string): boolean {
  if (!e || e.isUpdate) return false;
  const fecha = new Date((e.firstPublishedAt || e.publishedAt || '').trim());
  return Number.isNaN(fecha.getTime()) ? Boolean(e.slug?.startsWith(`${hoy}-`)) : getEcuadorDateKey(fecha) === hoy;
}

/**
 * Reparte el tope diario sin subirlo: lo demás no puede ocupar los cupos reservados, y lo que se marca
 * como urgente sin ser un hecho duro avanza con el ritmo del día en lugar de gastarlo todo en la mañana.
 */
export function cupoDelDia(input: {
  entradas: EntradaIndice[];
  topeBase: number;
  duro: boolean;
  /** Hecho violento del Austro: sale siempre. */
  pase?: boolean;
  urgente: boolean;
  conRitmo: boolean;
  nocheRutina?: boolean;
  ahora?: Date;
}): Cupo {
  const ahora = input.ahora ?? new Date();
  const hoy = getEcuadorDateKey(ahora);
  const deHoy = input.entradas.filter((e) => esDeHoy(e, hoy));
  if (input.pase) return { permitido: true, publicadas: deHoy.length, tope: 0 };
  const tituloDe = (e: EntradaIndice) => e.normalizedTitle || (e.slug ?? '').replace(/-/g, ' ');
  // Los sucesos con pase no le quitan el lugar a nadie.
  const conCupo = deHoy.filter((e) => !tienePase({ title: tituloDe(e), summary: e.summary }));
  const publicadas = conCupo.length;
  if (input.topeBase <= 0) return { permitido: true, publicadas, tope: 0 };

  const total = input.topeBase + BREAKING_DAILY_OVERFLOW_MAX;
  const ritmo = (urgente: boolean) =>
    input.conRitmo
      ? computeHourlyPacedDailyCap({
          baseDailyMax: input.topeBase,
          now: ahora,
          isBreakingOrCritical: urgente,
          allowNightRoutine: input.nocheRutina,
        })
      : urgente
        ? total
        : input.topeBase;

  if (input.duro) {
    const tope = Math.min(total, ritmo(true));
    return { permitido: publicadas < tope, publicadas, tope };
  }

  const reserva = Math.min(RESERVA_HECHOS_DUROS, Math.floor(total * 0.3));
  const duras = conCupo.filter((e) => esHechoDuro(tituloDe(e), e.summary)).length;
  const blandas = publicadas - duras;
  const base = ritmo(false);
  const porHora = input.urgente ? (base < 0 ? ritmo(true) : base + BREAKING_DAILY_OVERFLOW_MAX) : base;
  const tope = Math.min(total - reserva, porHora);
  return { permitido: blandas < tope && publicadas < total, publicadas, tope };
}
