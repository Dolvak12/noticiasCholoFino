/**
 * "Se vuelca", "volcar" y "volcado" son la misma noticia que "volcamiento". El 22 de diciembre de 2026 un camión
 * volcado en Tahual (Paute) se habría descartado aunque una página vigilada lo publicara, por la forma del verbo.
 */
const VEHICULO =
  '(?:camion(?:es|eta|etas)?|carros?|autos?|automovil(?:es)?|vehiculos?|bus(?:es)?|busetas?|furgon(?:es|eta|etas)?|trailer(?:es|s)?|tanqueros?|volquetas?|motos?|motocicletas?|taxis?|tractor(?:es)?|cabezal(?:es)?|jeeps?|maquinaria)';
const VERBO = '(?:volc(?:o|ar|aron|ando|ad[oa]s?)|vuelcan?|vuelcos?)';
// "Se vuelcan a las calles" o "volcados en ayudar" hablan de gente, no de un accidente.
const FIGURADO = '(?!\\s+(?:a (?:las calles|la calle|las urnas|los mercados|ayudar|apoyar)|en (?:apoyo|ayuda|solidaridad|ayudar)))';

const VUELCO = [
  new RegExp(`(\\b${VEHICULO}\\b[^.;\\n]{0,45}?)\\b${VERBO}\\b${FIGURADO}`, 'gi'),
  new RegExp(`()\\b${VERBO}\\b(?=\\s+(?:(?:de|un|una|el|la|los|las|dos|tres|otro|otra)\\s+){1,2}(?:\\w+\\s+)?${VEHICULO}\\b)`, 'gi'),
];

/** Recibe texto sin tildes; deja todas las formas como "volcamiento". */
export function normalizarVuelco(texto: string): string {
  return VUELCO.reduce((t, re) => t.replace(re, '$1volcamiento'), texto).replace(/\bvolcamientos\b/gi, 'volcamiento');
}

export function esVuelco(texto: string): boolean {
  const plano = String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /\bvolcamiento\b/.test(normalizarVuelco(plano));
}
