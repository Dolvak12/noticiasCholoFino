import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import YAML from 'yaml';
import { isCrimeOrPoliceNews, quitarDiaEquivocado } from '@cholofino/shared';
import { consejoRespaldado } from './consejo.js';
import { acusacionesSinRespaldo } from './dineroPublico.js';

/**
 * Cómo se escribe una nota de Cholofino. Vive en un solo lugar porque hay varios caminos que
 * redactan (portales, YouTube, tema, reel) y cada uno copiaba sus propios subtítulos de ejemplo.
 */
export const REGLAS_REDACCION = `CÓMO SE ESCRIBE (manda sobre cualquier otra indicación de extensión o estructura):
- Cuenta la novedad en la primera oración: quién hizo qué, dónde y cuándo. La segunda dice qué cambia para la gente.
- Escribe como se lo explicarías a un vecino: verbos concretos y oraciones de menos de 25 palabras. "La EMOV multará", no "se ejecutarán acciones de fiscalización".
- Cada párrafo trae al menos un dato que no salió antes. Si no hay más datos, la nota termina ahí: corta y completa es mejor que larga.
- Cada subtítulo dice algo propio de esta noticia ("Multa de $72 y moto retenida siete días"). Nunca uno que sirva para cualquier nota, como "Qué pasó y a quiénes afecta", "Cifras y datos clave", "Antecedentes y cronología", "Contexto", "Qué implica para la ciudadanía" o "Recomendaciones".
- No escribas lo que falta como si fuera noticia. Un dato pendiente importante se dice una vez, en una oración.
- No expliques motivos, efectos ni reacciones que no estén en el dossier ("una estrategia común para", "genera expectativa", "responde a la presión de gremios").
- "factBox" solo lleva datos que existen. Si no hay cifra, no pongas la fila.
- "citizenImpact" es una acción concreta que sale del dossier: un plazo, un requisito, un horario, un lugar, un teléfono. Si el dossier no da ninguna, omite el campo. No inventes vías alternas, canales, trámites ni consejos de prevención, y no escribas "mantenerse informado".
- "Presunto" va solo con una persona o un delito ("presunto robo"). "Preliminar" va solo con un informe, una cifra o una causa ("según el informe preliminar"). Un derrumbe, un incendio, una lluvia o un cierre ocurrieron: nunca son presuntos ni preliminares.
- Un despacho puede juntar dos noticias en un titular ("Cierre de la vía y colocación de un puente"). Escribe solo la primera. Nunca digas que una causó la otra si el dossier no lo dice.
- El día de la semana y la fecha deben coincidir con el calendario. Si dudas, escribe solo la fecha.
- Frases prohibidas por vacías: "en el marco de", "con el objetivo de garantizar", "de manera específica", "dicha institución", "la medida genera expectativa", "queda sujeto a los boletines oficiales", "se recomienda circular con precaución".`;

const sinTildes = (t: string): string =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const contarPalabras = (t: string): number => t.trim().split(/\s+/).filter(Boolean).length;

/** Extensión según lo que trae el dossier: pedir 420 palabras a un reporte de 80 obliga a rellenar. */
export function extensionSegunDossier(dossier: string): { min: number; max: number; secciones: string } {
  const n = contarPalabras(dossier);
  // El filtro de notas cortas exige 160 palabras y el redactor suele quedarse por debajo de lo pedido.
  if (n < 150)
    return {
      min: 200,
      max: 260,
      secciones: '0 secciones (nota breve directa en 2 a 3 párrafos, sin subtítulos ## de relleno)',
    };
  if (n < 350) return { min: 230, max: 340, secciones: '2 secciones' };
  if (n < 700) return { min: 320, max: 480, secciones: '2 o 3 secciones' };
  return { min: 420, max: 680, secciones: '3 o 4 secciones' };
}

const VACIAS = new Set(
  'cuenca azuay ecuador para como segun sobre entre desde hasta este esta estos estas tras ante durante luego anuncia anuncio informa nueva nuevo nuevos ciudad provincia centro historico avenida sector'.split(
    ' '
  )
);

export function raices(texto: string): Set<string> {
  return new Set(
    sinTildes(texto)
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !VACIAS.has(w))
      .map((w) => (w.startsWith('moto') ? 'moto' : w.slice(0, 6)))
  );
}

export interface Antecedente {
  slug: string;
  fecha: string;
  title: string;
  summary: string;
  keyPoints: string[];
}

interface AntecedenteCacheEntry extends Antecedente {
  publishedAtMs: number;
  suTitulo: Set<string>;
  suTexto: Set<string>;
}

interface AntecedentesCache {
  dir: string;
  signature: string;
  items: AntecedenteCacheEntry[];
}

let antecedentesCache: AntecedentesCache | null = null;

export function limpiarCacheAntecedentes(): void {
  antecedentesCache = null;
}

/** Lee únicamente el bloque YAML inicial (--- ... ---) para evitar cargar el cuerpo completo en RAM. */
function leerFrontmatterRapido(filePath: string): string {
  const MAX_HEADER_BYTES = 16 * 1024;
  const buf = Buffer.alloc(MAX_HEADER_BYTES);
  let fd: number | null = null;
  try {
    fd = openSync(filePath, 'r');
    const bytesRead = readSync(fd, buf, 0, MAX_HEADER_BYTES, 0);
    if (bytesRead <= 0) return '';
    const head = buf.subarray(0, bytesRead).toString('utf-8');
    if (!head.startsWith('---')) return '';
    const match = head.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    return match?.[1] ?? '';
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function cargarAntecedentesDesdeDisco(dir: string): AntecedenteCacheEntry[] {
  const archivos = readdirSync(dir).filter((f) => f.endsWith('.md'));
  let maxMtimeMs = 0;
  let totalSize = 0;
  const metas: Array<{ filePath: string; mtimeMs: number; size: number }> = [];

  for (const archivo of archivos) {
    const filePath = resolve(dir, archivo);
    try {
      const st = statSync(filePath);
      if (st.mtimeMs > maxMtimeMs) maxMtimeMs = st.mtimeMs;
      totalSize += st.size;
      metas.push({ filePath, mtimeMs: st.mtimeMs, size: st.size });
    } catch {
      // Un archivo borrado durante el barrido se ignora.
    }
  }

  const signature = `${metas.length}:${maxMtimeMs}:${totalSize}`;
  if (antecedentesCache && antecedentesCache.dir === dir && antecedentesCache.signature === signature) {
    return antecedentesCache.items;
  }

  const items: AntecedenteCacheEntry[] = [];
  for (const meta of metas) {
    try {
      const yamlBlock = leerFrontmatterRapido(meta.filePath);
      if (!yamlBlock) continue;
      const fm = YAML.parse(yamlBlock) as Record<string, unknown>;
      const fecha = new Date(String(fm.publishedAt ?? ''));
      const publishedAtMs = fecha.getTime();
      if (!Number.isFinite(publishedAtMs)) continue;
      const title = String(fm.title ?? '');
      const summary = String(fm.summary ?? '');
      // Un suceso anterior no es contexto: mezclarlo podría atribuirle a alguien un hecho ajeno.
      if (isCrimeOrPoliceNews(title, summary)) continue;
      const keyPoints = Array.isArray(fm.keyPoints) ? fm.keyPoints.map(String).slice(0, 4) : [];
      items.push({
        slug: String(fm.slug ?? ''),
        fecha: fecha.toISOString().slice(0, 10),
        title,
        summary,
        keyPoints,
        publishedAtMs,
        suTitulo: raices(title),
        suTexto: raices([title, summary, ...keyPoints].join(' ')),
      });
    } catch {
      // Una nota ilegible no detiene la redacción.
    }
  }

  antecedentesCache = { dir, signature, items };
  return items;
}

const RAICES_SOLO_GEO = new Set([
  'santa',
  'isabel',
  'gualac',
  'paute',
  'sigsig',
  'giron',
  'azogue',
  'biblia',
  'tronca',
  'deleg',
  'nabon',
  'chorde',
  'pucara',
  'fernan',
  'sayaus',
  'ricaur',
  'sininc',
  'mollet',
  'tarqui',
  'banos',
  'valle',
  'sidcay',
  'turi',
  'canar',
  'tambo',
  'suscal',
  'paccha',
  'llacao',
  'cumbe',
  'nulti',
  'chiqui',
  'checa',
]);

const CRIMEN_VIOLENTO_O_POLICIAL_RE =
  /\b(asesinat|homicidi|muerte\s+violenta|sicariat|fallecid|cadaver|robo|asalto|secuestro|detenid|capturad|balead|dispar|ataque\s+armad|sospechos|delincuent)\b/i;

/** Notas propias de los últimos días sobre lo mismo, para no contradecirlas ni olvidar lo que ya se contó. */
export function buscarAntecedentes(
  repoRoot: string,
  nota: { title: string; summary?: string },
  opciones: { ahora?: Date; dias?: number; maximo?: number; minimo?: number } = {}
): Antecedente[] {
  const incomingNorm = sinTildes(`${nota.title ?? ''} ${nota.summary ?? ''}`);
  // No inyectar antecedentes políticos, mineros o institucionales dentro de sucesos violentos o robos.
  if (CRIMEN_VIOLENTO_O_POLICIAL_RE.test(incomingNorm)) return [];

  const dir = resolve(repoRoot, 'apps/web/src/content/news');
  if (!existsSync(dir)) return [];
  const ahora = (opciones.ahora ?? new Date()).getTime();
  const limite = (opciones.dias ?? 45) * 86_400_000;
  const titulo = raices(nota.title);
  const todo = raices(`${nota.title} ${nota.summary ?? ''}`);
  const tituloTematico = [...titulo].filter((w) => !RAICES_SOLO_GEO.has(w));
  if (todo.size === 0 || tituloTematico.length === 0) return [];

  const todos = cargarAntecedentesDesdeDisco(dir);
  const recientes = todos.filter((r) => {
    const edad = ahora - r.publishedAtMs;
    return Number.isFinite(edad) && edad >= 0 && edad <= limite;
  });

  // Una palabra que sale en pocas notas ("ordenanza", "moto") pesa más que una que sale en todas ("controles").
  const peso = (w: string): number =>
    Math.log((recientes.length + 1) / (1 + recientes.filter((r) => r.suTexto.has(w)).length)) + 0.3;
  return recientes
    .map(({ suTitulo, suTexto, publishedAtMs: _omit, ...resto }) => {
      const comunes = [...todo].filter((w) => suTexto.has(w));
      const comunesTematicos = comunes.filter((w) => !RAICES_SOLO_GEO.has(w));
      const temaComun = tituloTematico.some((w) => suTitulo.has(w));
      const puntos = comunes.reduce((n, w) => n + peso(w) * (suTitulo.has(w) && titulo.has(w) ? 1.5 : 1), 0);
      return { resto, puntos: temaComun && comunes.length >= 3 && comunesTematicos.length >= 2 ? puntos : 0 };
    })
    .filter((c) => c.puntos >= (opciones.minimo ?? 15))
    .sort((a, b) => b.puntos - a.puntos || b.resto.fecha.localeCompare(a.resto.fecha))
    .slice(0, opciones.maximo ?? 3)
    .map((c) => c.resto);
}

export function bloqueAntecedentes(lista: Antecedente[]): string {
  if (lista.length === 0) return '';
  const notas = lista
    .map((a) => `- [${a.fecha}] ${a.title}. ${a.summary}${a.keyPoints.length ? ` Datos: ${a.keyPoints.join(' | ')}` : ''}`)
    .join('\n');
  return `
LO QUE CHOLOFINO YA PUBLICÓ (puede ser de otro hecho parecido: úsalo solo si trata de lo mismo):
${notas}
- Si es el mismo tema, da en una oración el antecedente necesario para entender la novedad, con su fecha.
- No lo contradigas. Si el dossier trae un dato distinto y más reciente, di qué cambió.
- Si hay una norma o prohibición vigente, dila con claridad: ningún consejo puede invitar a incumplirla.`;
}

const SUBTITULO_GENERICO =
  /^(?:que paso y a quien|las? cifras? y (?:datos|alcances)|cifras y (?:datos|alcances)|antecedentes y (?:cronologia|contexto)|plazos,? (?:multas )?o medidas|los hechos principales|contexto y (?:datos|antecedentes|seguimiento|verificacion)|contexto$|que implica para|implicaciones para la ciudadania|recomendaciones y que debe|puntos clave de la transmision|detalles? del operativo y presencia)/;

const RELLENO = [
  /queda(?:ra|n|ran)? sujet[oa]s? a (?:los )?(?:boletines|comunicados)/,
  /genera(?:n)? (?:gran )?expectativa/,
  /se recomienda circular con precaucion/,
  /evitar contratiempos en los tiempos/,
  /deben ajustarse a los requerimientos/,
  /(?:es|resulta) clave para recuperar la confianza/,
  /en cumplimiento de las facultades/,
  /responde a las directrices operativas/,
  /forma(?:n)? parte de las estrategias recurrentes/,
  /consolidandose como un espacio/,
  /no incluye un desglose/,
  /se espera que en los proximos dias se publiquen/,
];

const DATO_VACIO =
  /^(?:pendiente|sin (?:detalle|cifra|dato|especificar|informacion)|por confirmar|no (?:especific|detall|dispon|inform|precis)|anuncio reciente|inicio operativo|en ejecucion y|en verificacion|n\/?a\b)/;

const OCURRIO = '(?:derrumbes?|deslizamientos?|deslaves?|lluvias?|inundaci(?:ón|ones)|incendios?|cierres?|choques?|volcamientos?|complicaciones|daños|equipos|deslizamientos? de material)';
const DUDA_ABSURDA = [
  new RegExp(`\\b(${OCURRIO})\\s+(?:preliminar(?:es)?|presunt[oa]s?)(?![\\p{L}])`, 'giu'),
  new RegExp(`(?<![\\p{L}])(?:presunt[oa]s?|preliminar(?:es)?)\\s+(${OCURRIO})(?![\\p{L}])(?!\\s+(?:provocad|intencional))`, 'giu'),
];

/** Quita la duda de lo que sí ocurrió ("derrumbes preliminares"); la deja en personas, delitos, causas y cifras. */
export function quitarDudaAbsurda(t: string): string {
  return DUDA_ABSURDA.reduce((x, re) => x.replace(re, '$1'), quitarDiaEquivocado(t))
    .replace(/\s+de (?:manera|forma) preliminar(?=[\s,.;])/gi, '')
    .replace(/\bun estimado preliminar de (?=\d)/gi, 'unos ')
    .replace(/^\p{Ll}/u, (c) => (/^\p{Lu}/u.test(t) ? c.toUpperCase() : c));
}

interface NotaRedactada {
  title?: string;
  summary?: string;
  keyPoints?: string[];
  fbCaption?: string;
  bodyParagraphs: string[];
  sections?: Array<{ heading: string; paragraphs: string[] }>;
  factBox?: Array<{ label: string; value: string }>;
  citizenImpact?: string;
}

const oraciones = (p: string): string[] => p.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡"“])/).filter(Boolean);
const esRelleno = (s: string): boolean => RELLENO.some((re) => re.test(sinTildes(s)));

/** Qué corregir, en palabras que el redactor pueda aplicar. No cambia el puntaje ni la compuerta de sucesos. */
export function hallazgosDeRedaccion(nota: NotaRedactada): string[] {
  const salida: string[] = [];
  for (const s of nota.sections ?? []) {
    if (SUBTITULO_GENERICO.test(sinTildes(s.heading).trim())) {
      salida.push(`Subtítulo de plantilla: "${s.heading}". Cámbialo por el dato principal de esa sección.`);
    }
  }
  for (const p of [...nota.bodyParagraphs, ...(nota.sections ?? []).flatMap((s) => s.paragraphs)]) {
    for (const o of oraciones(p)) {
      if (quitarDudaAbsurda(o) !== o) salida.push(`Duda mal puesta: "${o.slice(0, 110)}". Eso sí ocurrió.`);
      if (esRelleno(o)) salida.push(`Frase vacía: "${o.slice(0, 110)}". Quítala o pon un dato.`);
    }
  }
  for (const f of nota.factBox ?? []) {
    if (DATO_VACIO.test(sinTildes(f.value).trim())) salida.push(`Ficha sin dato: "${f.label}: ${f.value}". Quita la fila.`);
  }
  for (const o of acusacionesSinRespaldo({ title: '', summary: '', ...nota })) {
    salida.push(`Acusación sin respaldo: "${o.slice(0, 110)}". Di quién lo afirma en esa misma oración o quítala.`);
  }
  return salida;
}

/** Limpieza segura: solo quita. Conserva los mínimos que exige el esquema (2 fichas, un párrafo por sección). */
export function pulirNota<T extends NotaRedactada>(nota: T): T {
  const limpiar = (p: string): string => {
    const buenas = oraciones(quitarDudaAbsurda(p)).filter((o) => !esRelleno(o));
    const texto = buenas.join(' ');
    return texto.length >= 40 ? texto : p;
  };
  const fichas = nota.factBox?.map((f) => ({ ...f, value: quitarDiaEquivocado(f.value) })).filter((f) => !DATO_VACIO.test(sinTildes(f.value).trim()));
  const { citizenImpact, ...resto } = nota;
  const consejo = consejoRespaldado(
    citizenImpact,
    [
      nota.title,
      nota.summary,
      ...(nota.keyPoints ?? []),
      ...nota.bodyParagraphs,
      ...(nota.sections ?? []).flatMap((s) => [s.heading, ...s.paragraphs]),
      ...(nota.factBox ?? []).map((f) => `${f.label}: ${f.value}`),
    ].join('. ')
  );
  return {
    ...(resto as T),
    ...(consejo ? { citizenImpact: consejo } : {}),
    ...(nota.title ? { title: quitarDudaAbsurda(nota.title) } : {}),
    ...(nota.summary ? { summary: quitarDudaAbsurda(nota.summary) } : {}),
    ...(nota.keyPoints ? { keyPoints: nota.keyPoints.map(quitarDudaAbsurda) } : {}),
    ...(nota.fbCaption ? { fbCaption: quitarDudaAbsurda(nota.fbCaption) } : {}),
    bodyParagraphs: nota.bodyParagraphs.map(limpiar),
    ...(nota.sections ? { sections: nota.sections.map((s) => ({ ...s, heading: quitarDudaAbsurda(s.heading), paragraphs: s.paragraphs.map(limpiar) })) } : {}),
    ...(nota.factBox ? { factBox: fichas && fichas.length >= 2 ? fichas : nota.factBox } : {}),
  };
}

/** Dos párrafos dicen lo mismo si comparten casi todas sus palabras de peso. */
export function dicenLoMismo(a: string, b: string): boolean {
  const x = raices(a);
  const y = raices(b);
  const menor = Math.min(x.size, y.size);
  if (menor < 4) return sinTildes(a).trim() === sinTildes(b).trim();
  return [...x].filter((w) => y.has(w)).length / menor >= 0.6;
}
