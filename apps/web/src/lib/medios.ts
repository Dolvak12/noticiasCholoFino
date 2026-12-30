/** Las fotos, audios y videos viven en un almacén cuya dirección lleva el usuario del dueño. En la web salen por /medios/ (vercel.json). */
// Astro guarda las notas ya leídas: si cambias este archivo, borra node_modules/.astro para ver el efecto.
const ALMACEN = /^https:\/\/cholofino-media-cdn\.[a-z0-9-]+\.workers\.dev\//;

export const direccionPublica = (url: string): string => url.replace(ALMACEN, '/medios/');

export function conMediosPropios<T extends object>(nota: T): T {
  // El video va con la dirección completa: el reproductor y el mapa de videos solo aceptan https.
  return Object.fromEntries(Object.entries(nota).map(([k, v]) => [k, typeof v === 'string' ? (k === 'nativeVideoUrl' ? direccionPublica(v).replace(/^\/medios\//, 'https://cholofino.com/medios/') : direccionPublica(v)) : v])) as T;
}
