#!/usr/bin/env node
/**
 * Une lo que dos servidores (Oracle y el respaldo de GitLab) guardaron a la vez, sin perder nada ni republicar.
 * Git lo llama en cada choque: node fusionar-estado.mjs %O %A %B %P  (base, lado A, lado B, ruta). Deja el resultado en A.
 * Al rebasar, A es lo que ya está en GitHub y B el trabajo local. Si algo no se entiende sale con error y el choque queda a la vista.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual as igual } from 'node:util';

/** Publicado gana siempre: así una noticia no sale dos veces en Facebook. */
const ESTADOS = ['pending', 'failed', 'posted_needs_comment', 'posted_needs_story', 'done'];

const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const clave = (x) =>
  esObjeto(x) ? (x.urlHash ?? x.id ?? x.key ?? x.reelId ?? x.slug ?? x.item?.link ?? x.link ?? x.titulo) : typeof x === 'object' ? undefined : `=${x}`;
const cuando = (x) => (esObjeto(x) ? Date.parse(x.updatedAt ?? x.dispatchedAt ?? '') || 0 : 0);

export function fusionar(base, a, b, prefiere = 'a') {
  if (igual(a, b) || igual(b, base)) return a;
  if (igual(a, base)) return b;
  if (Array.isArray(a) && Array.isArray(b)) return fusionarListas(Array.isArray(base) ? base : [], a, b, prefiere);
  if (esObjeto(a) && esObjeto(b)) {
    const gana = cuando(a) === cuando(b) ? prefiere : cuando(b) > cuando(a) ? 'b' : 'a';
    const raiz = esObjeto(base) ? base : {};
    const sale = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const [enA, enB, enBase] = [k in a, k in b, k in raiz];
      if (enA && enB) {
        sale[k] =
          k === 'status' && ESTADOS.includes(a[k]) && ESTADOS.includes(b[k]) && a[k] !== b[k]
            ? ESTADOS[Math.max(ESTADOS.indexOf(a[k]), ESTADOS.indexOf(b[k]))]
            : fusionar(raiz[k], a[k], b[k], gana);
      }
      // Lo que un lado quitó a propósito no vuelve; lo que agregó se queda.
      else if (!enBase || !igual(enA ? a[k] : b[k], raiz[k])) sale[k] = enA ? a[k] : b[k];
    }
    return sale;
  }
  return prefiere === 'b' ? b : a;
}

function fusionarListas(base, a, b, prefiere) {
  const mapa = (l) => new Map(l.map((x) => [clave(x), x]));
  const [mb, ma, mB] = [mapa(base), mapa(a), mapa(b)];
  const sinClave = [base, a, b].some((l) => l.some((x) => clave(x) === undefined));
  if (sinClave || ma.size !== a.length || mB.size !== b.length) return prefiere === 'b' ? b : a;
  const sale = [];
  for (const k of new Set([...ma.keys(), ...mB.keys()])) {
    if (ma.has(k) && mB.has(k)) sale.push(fusionar(mb.get(k), ma.get(k), mB.get(k), prefiere));
    else if (!mb.has(k)) sale.push(ma.get(k) ?? mB.get(k));
    // Un lado la quitó de la lista. Si el otro la cambió mientras tanto, se conserva.
    else if (!igual(ma.get(k) ?? mB.get(k), mb.get(k))) sale.push(ma.get(k) ?? mB.get(k));
  }
  return sale;
}

const partir = (t) => t.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);

async function fusionarNota(base, a, b) {
  const { parse, stringify } = await import('yaml');
  const [pa, pb, p0] = [partir(a), partir(b), partir(base)];
  if (!pa || !pb) throw new Error('la nota no tiene cabecera');
  const [da, db, d0] = [parse(pa[1]), parse(pb[1]), p0 ? parse(p0[1]) : {}];
  // Los dos servidores escribieron la misma noticia: queda la que ya está publicada, con lo que solo tenga la otra.
  const datos = p0 ? fusionar(d0, da, db) : { ...db, ...da };
  const nueva = Date.parse(db.updatedAt ?? '') > (Date.parse(da.updatedAt ?? '') || 0);
  const cuerpo = !p0 || pb[2] === p0[2] ? pa[2] : pa[2] === p0[2] || nueva ? pb[2] : pa[2];
  if (igual(datos, da) && cuerpo === pa[2]) return a;
  const cabecera = igual(datos, db) ? pb[1] : igual(datos, da) ? pa[1] : stringify(datos, { lineWidth: 0 }).trimEnd();
  return `---\n${cabecera}\n---\n${cuerpo}`;
}

export async function fusionarArchivo(rutaBase, rutaA, rutaB, nombre) {
  // Imágenes y audios de la misma noticia: vale el que ya está publicado.
  if (!/\.(json|md)$/.test(nombre)) return;
  const [base, a, b] = [rutaBase, rutaA, rutaB].map((r) => readFileSync(r, 'utf8'));
  if (nombre.endsWith('.md')) return writeFileSync(rutaA, await fusionarNota(base, a, b));
  writeFileSync(rutaA, `${JSON.stringify(fusionar(base.trim() ? JSON.parse(base) : undefined, JSON.parse(a), JSON.parse(b)), null, 2)}\n`);
}

if (process.argv[1]?.endsWith('fusionar-estado.mjs')) {
  const [base, a, b, nombre] = process.argv.slice(2);
  fusionarArchivo(base, a, b, nombre).then(
    () => console.log(`[Fusión] ${nombre}: unido.`),
    (err) => {
      console.error(`[Fusión] ${nombre}: ${err.message}`);
      process.exit(1);
    }
  );
}
