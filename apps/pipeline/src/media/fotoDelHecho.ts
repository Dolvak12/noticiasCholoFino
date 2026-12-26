import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';
import type { FotoEnPapel } from './papelArrugado.js';
import { callCloudflareVisionQa, callGeminiVision, callSecondaryVisionQa } from './visionQa.js';

/**
 * Foto del suceso para el papel arrugado. Solo de instituciones públicas que la publicaron con su boletín, siempre con crédito.
 * Las de otros medios no se copian: tienen dueño. Y ninguna sale sin que un revisor de imagen confirme que no muestra
 * caras, heridos, detenidos, menores ni placas. Si no hay revisor disponible, no hay foto.
 */

const INSTITUCIONES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|\.)ecu911\.gob\.ec$/, 'ECU 911'],
  [/(^|\.)bomberos(cuenca)?\.gob\.ec$/, 'Cuerpo de Bomberos de Cuenca'],
  [/(^|\.)emov\.gob\.ec$/, 'EMOV EP'],
  [/(^|\.)gestionderiesgos\.gob\.ec$/, 'Gestión de Riesgos'],
  [/(^|\.)obraspublicas\.gob\.ec$/, 'Ministerio de Obras Públicas'],
  [/(^|\.)cuenca\.gob\.ec$/, 'Municipio de Cuenca'],
  [/(^|\.)azuay\.gob\.ec$/, 'Prefectura del Azuay'],
  [/(^|\.)etapa\.net\.ec$/, 'ETAPA EP'],
  [/(^|\.)centrosur\.gob\.ec$/, 'Centrosur'],
];

/** Quién publicó la foto, o vacío si no es una institución de la lista. */
export function institucionDe(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? INSTITUCIONES.find(([re]) => re.test(u.hostname.toLowerCase()))?.[1] ?? '' : '';
  } catch {
    return '';
  }
}

export const preguntaDeRevision = (titulo: string): string =>
  `Eres editor gráfico de un diario de Cuenca, Ecuador. La imagen la publicó una institución pública y quiere acompañar esta noticia: "${titulo}". Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Responde SI únicamente si es una fotografía real del hecho o de su atención (vehículos, vía, fuego, derrumbe, agua, equipos de rescate trabajando, lugar) y pertinente al titular. Responde NO si se reconoce la cara de cualquier persona, si aparece una persona herida, fallecida, detenida o esposada, un menor de edad, sangre, una placa de vehículo o un documento legible, un arma, si es un afiche, captura de pantalla, logo o foto con texto grande, si es una foto genérica o de archivo, o si tienes cualquier duda.`;

export type Revisor = (img: Buffer, pregunta: string) => Promise<{ text: string } | null>;

export const REVISORES: readonly Revisor[] = [callGeminiVision, (i, p) => callCloudflareVisionQa(i, p, 32), (i, p) => callSecondaryVisionQa(i, p, 32)];

/** Solo un "SI" claro deja pasar. Un "NO" es definitivo: no se pregunta a otro hasta que alguien diga que sí. */
export async function laAprueba(img: Buffer, titulo: string, revisores: readonly Revisor[] = REVISORES): Promise<boolean> {
  const chica = await sharp(img).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 84 }).toBuffer();
  for (const r of revisores) {
    const texto = (await r(chica, preguntaDeRevision(titulo)).catch(() => null))?.text.trim() ?? '';
    if (/^S[IÍ]\b/i.test(texto)) return true;
    if (/^NO\b/i.test(texto)) return false;
  }
  return false;
}

export async function buscarFotoDelHecho(input: { urls: readonly string[]; titulo: string; workDir: string; revisores?: readonly Revisor[] }): Promise<FotoEnPapel | undefined> {
  for (const url of input.urls.slice(0, 4)) {
    const quien = institucionDe(url);
    if (!quien) continue;
    try {
      const r = await fetch(url, { headers: { 'User-Agent': BOT_USER_AGENT, Accept: 'image/*' }, signal: AbortSignal.timeout(9000) });
      if (!r.ok || !/^image\/(jpeg|png|webp)/i.test(r.headers.get('content-type') ?? '')) continue;
      // La dirección final también tiene que ser de la institución.
      if (r.url && !institucionDe(r.url)) continue;
      const img = Buffer.from(await r.arrayBuffer());
      if (img.byteLength > 8 * 1024 * 1024) continue;
      const { width = 0, height = 1 } = await sharp(img).metadata();
      if (width < 800 || width / height < 1.15 || width / height > 2.2) continue;
      if (!(await laAprueba(img, input.titulo, input.revisores))) continue;
      const path = resolve(input.workDir, 'foto-del-hecho.jpg');
      writeFileSync(path, await sharp(img).rotate().jpeg({ quality: 92 }).toBuffer());
      return { path, credito: `Foto: ${quien}`, etiqueta: 'FOTO DEL HECHO' };
    } catch {
      // Se prueba la siguiente.
    }
  }
  return undefined;
}
