import { ContratoSchema, type Contrato } from '@cholofino/shared';

/**
 * Lee los contratos en la fuente oficial: el portal de datos abiertos del SERCOP (licencia CC BY 3.0 EC).
 * No se copia de Licita.ec: sus términos prohíben la descarga masiva y el uso directo de su API.
 */
export const SERCOP = 'https://datosabiertos.compraspublicas.gob.ec/PLATAFORMA/api';

export interface Hallado {
  ocid: string;
  region: string | null;
  amount: string | null;
}

interface Parte { id?: string; name?: string; address?: { region?: string; locality?: string } }
export interface Registro {
  ocid: string;
  buyer?: { id?: string; name?: string };
  parties?: Parte[];
  tender?: {
    title?: string;
    description?: string;
    procurementMethod?: string;
    procurementMethodDetails?: string;
    numberOfTenderers?: number;
    tenderers?: unknown[];
    lots?: Array<{ value?: { amount?: number } }>;
  };
  awards?: Array<{ id?: string; date?: string; value?: { amount?: number }; suppliers?: Array<{ id?: string; name?: string }> }>;
  contracts?: Array<{ awardID?: string; dateSigned?: string; period?: { endDate?: string } }>;
}

const PROVINCIAS: Record<string, Contrato['provincia']> = { AZUAY: 'Azuay', CANAR: 'Cañar' };
export const provinciaDe = (region: string | null | undefined): Contrato['provincia'] | undefined =>
  PROVINCIAS[(region ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim()];

/** El tercer dígito del RUC dice qué es: 9 empresa, 6 entidad pública, 0 a 5 persona natural. Hay RUC de entidades con un dígito de más. */
export const esPersonaNatural = (idSercop: string | undefined): boolean => !/EC-RUC-\d{2}[69]\d{10,}(?:-|$)/.test(idSercop ?? '');

const MENORES = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'en', 'para', 'por', 'con', 'a']);
const SIGLAS = /^(?:(?:[A-Z]\.){2,}|EP|PVC|TI|AMI|KM|MHZ|EMAC|ETAPA|EMOV|EMUCE|GAD|S\.?A\.?S?\.?|CIA\.?|LTDA\.?|C\.?|IESS|UCUENCA|CELEC|CENTROSUR|[IVX]{2,4})[,.]?$/i;

/** El SERCOP escribe casi todo sin tildes. Solo palabras que no admiten duda y lugares de Azuay y Cañar. */
const TILDES: Record<string, string> = {
  autonomo: 'autónomo', canton: 'cantón', publica: 'pública', electrica: 'eléctrica', transito: 'tránsito', construccion: 'construcción',
  gestion: 'gestión', comunicacion: 'comunicación', vehiculos: 'vehículos', telefonia: 'telefonía', multiples: 'múltiples', plasticos: 'plásticos',
  pucara: 'pucará', giron: 'girón', nabon: 'nabón', enriquez: 'enríquez', sayausi: 'sayausí', biblian: 'biblián', delcañar: 'del Cañar',
};
/** Lugares que en minúsculas se leerían como un error. */
const LUGARES = new Set(
  `azuay cañar cuenca azogues girón gualaceo guachapala paute pucará nabón oña sígsig sigsig chordeleg biblián suscal déleg ponce enríquez camilo
  fernando pijilí sayausí tarqui turi ricaurte llacao nulti machángara molle rosaspamba zhucay tutupali chicán guarainag shumiral pan sevilla
  oro nieves chilpa susudel yaculoma juncal javín paguancay ñuñurco uzhupud yahuarcocha paqui dolorosa moreno mariano`.split(/\s+/)
);
const conTilde = (p: string): string => p.replace(/[\p{L}]+/gu, (x) => TILDES[x] ?? x);
const mayuscula = (p: string): string => p.replace(/^\P{L}*\p{L}/u, (c) => c.toUpperCase());

/** Nombres de entidades y empresas: vienen en mayúsculas. */
export function enMinusculas(texto: string): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (/[a-záéíóúñ]{3}/.test(limpio)) return limpio;
  return limpio
    .split(' ')
    .map((p, i) => {
      const m = conTilde(p.toLowerCase());
      if (SIGLAS.test(p)) return p;
      if (i > 0 && MENORES.has(m)) return m;
      return mayuscula(m);
    })
    .join(' ')
    .replace(/ S a$/, ' S.A.');
}

const oracion = (t: string): string => {
  const limpio = t.replace(/\s+/g, ' ').trim();
  if (/[a-záéíóúñ]{3}/.test(limpio)) return limpio;
  const palabras = limpio.split(' ').map((p) => {
    if (SIGLAS.test(p.replace(/[^\p{L}.]/gu, '')) && p.length > 1) return p;
    const m = conTilde(p.toLowerCase());
    return LUGARES.has(m.replace(/[^\p{L}]/gu, '')) ? mayuscula(m) : m;
  });
  return mayuscula(palabras.join(' '))
    .replace(/\bsan (\p{L})/gu, (_, c: string) => `San ${c.toUpperCase()}`)
    .replace(/\bsanta (\p{L})/gu, (_, c: string) => `Santa ${c.toUpperCase()}`);
};
const dia = (f: string | undefined): string | undefined => f?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
const suma = (n: Array<number | undefined>): number => Math.round(n.reduce<number>((a, b) => a + (b ?? 0), 0) * 100) / 100;

/** Convierte el registro oficial en una ficha. Sin adjudicación con monto no hay ficha: anunciar no es gastar. */
export function fichaDe(r: Registro): Contrato | null {
  const t = r.tender ?? {};
  const comprador = r.parties?.find((p) => p.id === r.buyer?.id);
  const provincia = provinciaDe(comprador?.address?.region);
  const awards = (r.awards ?? []).filter((a) => (a.value?.amount ?? 0) > 0);
  const adjudicado = suma(awards.map((a) => a.value?.amount));
  const fechaAdjudicacion = awards.map((a) => dia(a.date)).filter(Boolean).sort().at(-1);
  if (!provincia || adjudicado <= 0 || !fechaAdjudicacion) return null;

  const proveedores = new Map(awards.flatMap((a) => a.suppliers ?? []).map((s) => [s.id, s]));
  const unico = proveedores.size === 1 ? [...proveedores.values()][0]! : undefined;
  const contrato = r.contracts?.length === 1 ? r.contracts[0]! : undefined;
  const referencial = suma((t.lots ?? []).map((l) => l.value?.amount));
  const participantes = t.numberOfTenderers ?? t.tenderers?.length ?? 0;
  const ficha = ContratoSchema.safeParse({
    ocid: r.ocid,
    // "SIE-ETAPA-2026-01-312203": lo último es un número interno, no parte del código que se busca en el portal.
    codigo: (t.title ?? r.ocid.replace(/^ocds-[a-z0-9]+-/, '')).replace(/-\d+$/, ''),
    objeto: oracion(t.description ?? '').slice(0, 600),
    entidad: enMinusculas(r.buyer?.name ?? ''),
    canton: enMinusculas(comprador?.address?.locality ?? ''),
    provincia,
    tipo: t.procurementMethodDetails ?? 'Sin detalle',
    modalidad: t.procurementMethod === 'open' ? 'abierta' : t.procurementMethod === 'direct' ? 'directa' : 'otra',
    adjudicado,
    fechaAdjudicacion,
    ...(referencial > 0 ? { referencial } : {}),
    ...(unico?.name && !esPersonaNatural(unico.id) ? { proveedor: enMinusculas(unico.name) } : {}),
    ...(participantes > 0 ? { participantes } : {}),
    ...(dia(contrato?.dateSigned) ? { firmado: dia(contrato?.dateSigned) } : {}),
    ...(dia(contrato?.period?.endDate) ? { terminaPlazo: dia(contrato?.period?.endDate) } : {}),
  });
  return ficha.success ? ficha.data : null;
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** El portal corta con 429 si se le pide de prisa (visto el 29 dic 2026 con tres pedidos a la vez). Siempre de uno en uno. */
const PAUSA_MS = 2500;
const PAUSA_POR_LIMITE_MS = 45_000;

async function pedir<T>(ruta: string): Promise<T> {
  for (let intento = 1; ; intento++) {
    await espera(PAUSA_MS);
    try {
      const res = await fetch(`${SERCOP}/${ruta}`, { signal: AbortSignal.timeout(90_000), headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      if (intento >= 5) throw err;
      await espera((err as Error).message === 'HTTP 429' ? PAUSA_POR_LIMITE_MS * intento : 5000 * intento);
    }
  }
}

/** Todo lo que el buscador oficial devuelve para una palabra. Pide de a una página, sin apurar al portal. */
export async function buscar(anio: number, palabra: string): Promise<Hallado[]> {
  const salida: Hallado[] = [];
  for (let pagina = 1, total = 1; pagina <= total; pagina++) {
    const r = await pedir<{ pages: number; data: Hallado[] }>(
      `search_ocds?year=${anio}&page=${pagina}&search=${encodeURIComponent(palabra)}`
    );
    total = r.pages;
    salida.push(...r.data);
  }
  return salida;
}

export async function registro(ocid: string): Promise<Registro | null> {
  const r = await pedir<{ releases?: Registro[] }>(`record?ocid=${encodeURIComponent(ocid)}`);
  return r.releases?.[0] ?? null;
}
