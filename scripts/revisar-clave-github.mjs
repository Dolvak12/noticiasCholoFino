#!/usr/bin/env node
/**
 * Dice si GITHUB_TOKEN seguirá sirviendo cuando el repositorio sea privado. Solo lee y nunca muestra la clave.
 * Uso en Oracle: docker exec cholofino-video-worker node scripts/revisar-clave-github.mjs
 */
const repo = process.env.GITHUB_REPO?.trim() || 'Dolvak12/noticiasCholoFino';
const clave = process.env.GITHUB_TOKEN?.trim();

/** Una clave clásica avisa sus permisos en la cabecera; una detallada no la trae y hay que mirarla en GitHub. */
export function veredicto(estado, permisos, puedeEscribir) {
  if (estado !== 200) return { sirve: false, motivo: `GitHub respondió ${estado}: la clave venció o no llega al repositorio` };
  if (!puedeEscribir) return { sirve: false, motivo: 'la clave no puede escribir en el repositorio' };
  if (permisos === null) {
    return { sirve: true, motivo: 'clave detallada: confirmar en GitHub que tiene elegido este repositorio y Contents en lectura y escritura' };
  }
  const lista = permisos.split(',').map((p) => p.trim());
  return lista.includes('repo')
    ? { sirve: true, motivo: 'clave clásica con permiso repo' }
    : { sirve: false, motivo: 'clave clásica sin permiso repo: solo alcanza a repositorios públicos' };
}

if (process.argv[1]?.endsWith('revisar-clave-github.mjs')) {
  if (!clave) {
    console.log('NO SIRVE: falta GITHUB_TOKEN');
    process.exit(1);
  }
  const res = await fetch(`https://api.github.com/repos/${repo}`, {
    headers: { Authorization: `Bearer ${clave}`, Accept: 'application/vnd.github+json', 'User-Agent': 'cholofino-revision' },
  });
  const datos = res.ok ? await res.json() : {};
  const v = veredicto(res.status, res.headers.get('x-oauth-scopes') || null, Boolean(datos.permissions?.push));
  console.log(`${v.sirve ? 'SIRVE' : 'NO SIRVE'}: ${v.motivo}`);
  process.exit(v.sirve ? 0 : 1);
}
