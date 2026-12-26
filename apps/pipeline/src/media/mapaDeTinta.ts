import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import { prepararMapaDelPais } from './mapaDelPais.js';
import { mismaCalle, type CalleDelMapa, type LugarUbicado } from './lugarDelHecho.js';
import { HUESO, Lapiz, OCRE, SALVIA, TERRACOTA, TINTA, azar, en, entre, frena, suaviza, type P } from './lapiz.js';
import type { LoadedFonts } from './videoGenerator.js';

/**
 * Un mapa dibujado a mano con las calles de verdad (OpenStreetMap): empieza viendo el barrio y se acerca hasta la esquina.
 * Es dibujo, no imagen: al acercarse sigue nítido y los nombres se leen en un teléfono.
 */

const SIN_FUENTES = { font: { loadSystemFonts: false } };
const TIERRA = '#EFE3C6';
const RIO = '#A9C3C6';
const PARQUE = '#C3CBA4';
const CASA = ['#E9CFA0', '#E3C6A9', '#EAD9B4', '#D9C6A6'] as const;
const GROSOR = [16, 13, 20, 28] as const;

type Rotulo = { svg: string; ancho: number; x: number; y: number; giro: number; principal: boolean };

export async function letrero(texto: string, principal: boolean, fonts: LoadedFonts, tam = principal ? 26 : 19): Promise<{ svg: string; ancho: number }> {
  const ancho = Math.ceil([...texto].reduce((a, c) => a + (/[A-ZÁÉÍÓÚÑmw]/.test(c) ? 0.68 : /[il.,' ]/.test(c) ? 0.32 : 0.55), 0) * tam + 30);
  const svg = await satori(
    { type: 'div', props: { style: { width: `${ancho}px`, height: `${Math.max(40, tam * 1.4)}px`, display: 'flex', alignItems: 'center', justifyContent: 'center', whiteSpace: 'nowrap', fontFamily: 'Outfit', fontSize: `${tam}px`, fontWeight: 700, color: principal ? TINTA : '#6A5D50' }, children: texto } } as unknown as Parameters<typeof satori>[0],
    { width: ancho, height: Math.max(40, tam * 1.4), fonts: [{ name: 'Outfit', data: fonts.sansBold, weight: 700, style: 'normal' }] }
  );
  return { svg: svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, ''), ancho };
}

const abreviar = (s: string) => s.replace(/^Avenida /, 'Av. ').replace(/^Calle /, '');

/** Un sitio recto y despejado para cada nombre, lejos del punto marcado y de los otros nombres. */
function sitioPara(tramos: readonly CalleDelMapa[], principal: boolean, ancho: number, escala: number, w: number, h: number, ocupados: ReadonlyArray<{ x: number; y: number; r: number }>, derecho = false): { x: number; y: number; giro: number } | null {
  let mejor: { x: number; y: number; giro: number; nota: number } | null = null;
  for (const c of tramos) {
    for (let i = 0; i < c.pts.length - 1; i++) {
      const [ax, ay] = c.pts[i]!;
      const [bx, by] = c.pts[i + 1]!;
      const largo = Math.hypot(bx - ax, by - ay) * escala;
      // Un nombre más largo que su calle se saldría de ella.
      if (!principal && largo < ancho * 0.9) continue;
      const pasos = Math.max(1, Math.round(largo / 40));
      for (let k = 0; k <= pasos; k++) {
        const x = w / 2 + (ax + ((bx - ax) * k) / pasos) * escala;
        const y = h / 2 + (ay + ((by - ay) * k) / pasos) * escala;
        const d = Math.hypot(x - w / 2, y - h / 2);
        if (!principal && Math.min(k, pasos - k) * (largo / pasos) < ancho * 0.45) continue;
        let giro = derecho ? 0 : (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
        if (giro > 90) giro -= 180;
        if (giro < -90) giro += 180;
        const [mx, my] = [Math.abs(Math.cos((giro * Math.PI) / 180)) * (ancho / 2) + 10, Math.abs(Math.sin((giro * Math.PI) / 180)) * (ancho / 2) + 12];
        if (x < mx || x > w - mx || y < my || y > h - my || (derecho ? Math.abs(y - h / 2) < 112 : d < ancho / 2 + (principal ? 26 : 74))) continue;
        if (ocupados.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + ancho / 2 - 10)) continue;
        const nota = Math.min(largo, ancho * 1.3) - Math.abs(d - (ancho / 2 + 130)) * 0.5;
        if (!mejor || nota > mejor.nota) mejor = { x, y, giro, nota };
      }
    }
  }
  return mejor;
}

/** Hasta seis lugares dentro del contorno, siempre los mismos para el mismo parque. */
export function arboles(contorno: readonly P[], semilla: number): P[] {
  const [xs, ys] = [contorno.map((p) => p[0]), contorno.map((p) => p[1])];
  const [x0, y0, w, h] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  const dentro = (x: number, y: number) => contorno.reduce((si, [xi, yi], i) => {
    const [xj, yj] = contorno[(i + contorno.length - 1) % contorno.length]!;
    return yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi ? !si : si;
  }, false);
  const sale: P[] = [];
  for (let n = 1; n <= 24 && sale.length < 6; n++) {
    const [x, y] = [x0 + w * ((n * 0.618 + semilla * 0.13) % 1), y0 + h * (0.12 + 0.76 * ((n * 0.755 + semilla * 0.29) % 1))];
    if ([[-12, 0], [12, 0], [0, -14], [0, 12]].every(([a, b]) => dentro(x + a!, y + b!)) && sale.every(([a, b]) => Math.hypot(a - x, b - y) > 30)) sale.push([x, y]);
  }
  return sale;
}

/** Devuelve cómo pintar el mapa en cada momento: `f` va de 0 (el barrio) a 1 (la esquina marcada). */
export async function prepararMapaDeTinta(lugar: LugarUbicado, ancho: number, alto: number, fonts: LoadedFonts): Promise<(f: number) => Uint8Array> {
  if (lugar.pais) return prepararMapaDelPais(lugar.pais, ancho, alto, fonts);
  const lejos = ancho / (lugar.general ? (lugar.anchoM ?? 5000) * 1.4 : 820);
  const cerca = ancho / (lugar.general ? lugar.anchoM ?? 5000 : lugar.exacto ? 330 : 460);
  const esPrincipal = (n: string) => lugar.principales.some((p) => mismaCalle(p, n));

  // Los nombres se colocan una vez, para la vista de cerca.
  const porNombre = new Map<string, CalleDelMapa[]>();
  for (const c of lugar.calles) if (c.nombre) porNombre.set(c.nombre, [...(porNombre.get(c.nombre) ?? []), c]);
  const orden = [...porNombre].sort(([a, x], [b, y]) => Number(esPrincipal(b)) - Number(esPrincipal(a)) || y[0]!.clase - x[0]!.clase || (a < b ? -1 : 1));
  const rotulos: Rotulo[] = [];
  const ocupados: Array<{ x: number; y: number; r: number }> = [];
  for (const [nombre, tramos] of orden) {
    if (rotulos.length >= 7) break;
    const principal = esPrincipal(nombre);
    const l = await letrero(abreviar(nombre), principal, fonts);
    // En una avenida inclinada el nombre no cabe a lo largo: va derecho, como un letrero sobre ella.
    const s = sitioPara(tramos, principal, l.ancho, cerca, ancho, alto, ocupados) ?? (principal ? sitioPara(tramos, principal, l.ancho, cerca, ancho, alto, ocupados, true) : null);
    if (!s) continue;
    rotulos.push({ svg: l.svg, ancho: l.ancho, principal, ...s });
    ocupados.push({ x: s.x, y: s.y, r: l.ancho / 2 });
  }

  // Un par de sitios que la gente reconoce: "frente al parque" ubica más que una coordenada.
  const referencias: Array<{ svg: string; ancho: number; x: number; y: number }> = [];
  for (const s of lugar.general ? [] : lugar.sitios ?? []) {
    if (referencias.length >= 2) break;
    const [x, y] = [ancho / 2 + s.x * cerca, alto / 2 + s.y * cerca];
    const r = await letrero(s.nombre, false, fonts);
    const abajo = y + 26;
    if (Math.hypot(s.x * cerca, s.y * cerca) < 96 || x < r.ancho / 2 + 8 || x > ancho - r.ancho / 2 - 8 || y < 24 || abajo > alto - 62) continue;
    if (ocupados.some((o) => Math.abs(o.x - x) < o.r + r.ancho / 2 && Math.abs(o.y - abajo) < 52)) continue;
    referencias.push({ ...r, x, y });
    ocupados.push({ x, y: abajo, r: r.ancho / 2 });
  }
  // En metros y una sola vez: así cada árbol se queda en su sitio mientras el mapa se acerca.
  const bosques = (lugar.manzana ?? []).map((m, i) => (m.parque ? arboles(m.pts.map(([x, y]): P => [x * cerca, y * cerca]), i).map(([x, y]): P => [x / cerca, y / cerca]) : null));
  const cincuenta = lugar.general ? null : await letrero('50 m', false, fonts);

  return (f) => {
    const l = new Lapiz(0);
    const z = suaviza(entre(f / 0.72));
    // Acercarse parejo a la vista es multiplicar, no sumar.
    const escala = lejos * (cerca / lejos) ** z;
    const k = escala / cerca;
    const grueso = lugar.general ? (0.24 + 0.08 * z) * Math.min(2.4, 5000 / (lugar.anchoM ?? 5000)) : 0.5 + 0.9 * z;
    const pasa = (c: CalleDelMapa): P[] => c.pts.map(([x, y]) => [ancho / 2 + x * escala, alto / 2 + y * escala]);
    const capas = [...lugar.calles].sort((a, b) => a.clase - b.clase || Number(esPrincipal(a.nombre)) - Number(esPrincipal(b.nombre)));
    const trazos = capas.map((c) => ({ c, pts: pasa(c), g: GROSOR[c.clase] * grueso, p: esPrincipal(c.nombre) }));
    const calles = trazos.filter((t) => t.c.clase > 0);
    // De lejos hay cientos de tramos cortos: con el trazo tembloroso parecían gusanos.
    const via = (pts: readonly P[], g: number, color: string) => lugar.general ? `<path d="M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}" fill="none" stroke="${color}" stroke-width="${g.toFixed(1)}" stroke-linejoin="round" stroke-linecap="round"/>` : l.linea(pts, g, color);
    const marca = lugar.general ? 0 : frena((f - 0.72) / 0.2);
    const cae = lugar.general ? 0 : frena((f - 0.3) / 0.3);
    const aro = 66 * (1 - 0.12 * (1 - marca));
    const vuelta = Array.from({ length: 26 }, (_, i): P => { const a = -1.9 + (i / 24) * Math.PI * 2.08; const r = aro * (1 + (azar(i + 3) - 0.5) * 0.06 + i * 0.002); return [ancho / 2 + Math.cos(a) * r * 1.12, alto / 2 + Math.sin(a) * r]; });
    const largo = aro * 7.6;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}"><rect width="${ancho}" height="${alto}" fill="${TIERRA}"/>` +
      (lugar.manzana ?? []).filter((m) => m.parque).map((m) => l.forma(m.pts.map(([x, y]): P => [ancho / 2 + x * escala, alto / 2 + y * escala]), PARQUE, { grosor: m.cortado ? 0 : 3, corrida: 0, fuerza: 1 })).join('') +
      trazos.filter((t) => t.c.clase === 0).map((t) => l.linea(t.pts, t.g * 1.5, RIO, true)).join('') +
      // Las casas de verdad, en tinta fina: la manzana se reconoce de un vistazo.
      (lugar.manzana ?? []).map((m, i) => {
        const puntos = m.pts.map(([x, y]): P => [ancho / 2 + x * escala, alto / 2 + y * escala]);
        // Un parque lleva árboles; una casa, su sombra, para que se levante del papel.
        if (m.parque) return (bosques[i] ?? []).map(([x, y]) => en(ancho / 2 + x * escala, alto / 2 + y * escala, l.linea([[0, 0], [0, 13 * k]], 1.5 + 2.5 * k) + l.circulo(0, -9 * k, 13 * k, '#8FA36B', { grosor: 1 + 2 * k, corrida: 1 }))).join('');
        const traza = `M${puntos.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
        return `<path d="${traza}" transform="translate(${(5 * z).toFixed(1)} ${(8 * z).toFixed(1)})" fill="#B99B74" stroke="${TINTA}" stroke-width="${(1 + z * 1.4).toFixed(1)}" stroke-linejoin="round"/><path d="${traza}" fill="${CASA[i % 4]}" stroke="${TINTA}" stroke-width="${(1 + z * 1.4).toFixed(1)}" stroke-linejoin="round"/>`;
      }).join('') +
      // Primero todos los bordes y luego todos los rellenos: así las esquinas quedan abiertas, como en un mapa.
      calles.map((t) => via(t.pts, t.g + (lugar.general ? 4 : 6), TINTA)).join('') +
      calles.map((t) => via(t.pts, t.g, t.p || (lugar.general && !lugar.principales.length && t.c.clase === 3) ? OCRE : HUESO)).join('') +
      (z > 0.55 ? `<g opacity="${entre((z - 0.55) / 0.35).toFixed(2)}">${rotulos.map((r) => { return en(ancho / 2 + (r.x - ancho / 2) * k, alto / 2 + (r.y - alto / 2) * k, (r.principal ? `<rect x="${-r.ancho / 2 + 4}" y="-19" width="${r.ancho - 8}" height="38" rx="8" fill="${HUESO}" stroke="${TINTA}" stroke-width="3"/>` : `<rect x="${-r.ancho / 2 + 8}" y="-13" width="${r.ancho - 16}" height="26" rx="6" fill="${HUESO}" opacity="0.86"/>`) + `<g transform="translate(${-r.ancho / 2} -20)">${r.svg}</g>`, { giro: r.giro }); }).join('')}</g>` : '') +
      (z > 0.7 ? `<g opacity="${entre((z - 0.7) / 0.25).toFixed(2)}">` + referencias.map((q) => { return en(ancho / 2 + (q.x - ancho / 2) * k, alto / 2 + (q.y - alto / 2) * k, l.circulo(0, 0, 9, SALVIA, { grosor: 4, corrida: 1 }) + `<rect x="${-q.ancho / 2 + 6}" y="13" width="${q.ancho - 12}" height="28" rx="7" fill="${HUESO}" opacity="0.9"/><g transform="translate(${-q.ancho / 2} 7)">${q.svg}</g>`); }).join('') + (cincuenta ? en(26, alto - 24, `<rect x="-12" y="-38" width="${(50 * cerca + 24).toFixed(0)}" height="50" rx="9" fill="${HUESO}" opacity="0.96"/>` + l.linea([[0, -8], [0, 0], [50 * cerca, 0], [50 * cerca, -8]], 5) + `<g transform="translate(${25 * cerca - cincuenta.ancho / 2} -36)">${cincuenta.svg}</g>`) : '') + '</g>' : '') +
      (marca > 0 ? `<path d="M${vuelta.map((p, i) => (i ? `${p[0].toFixed(1)} ${p[1].toFixed(1)} ${((p[0] + (vuelta[i + 1] ?? p)[0]) / 2).toFixed(1)} ${((p[1] + (vuelta[i + 1] ?? p)[1]) / 2).toFixed(1)}` : `${p[0].toFixed(1)} ${p[1].toFixed(1)}Q`)).join(' ')}" fill="none" stroke="${TERRACOTA}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${(largo * marca).toFixed(0)} ${(largo * 2).toFixed(0)}"/>` : '') +
      (cae > 0 ? en(ancho / 2, alto / 2 - (1 - cae) * 190, l.forma([[0, 0], [-30, -48], [-26, -78], [0, -92], [26, -78], [30, -48]], TERRACOTA, { suave: true, grosor: 6 }) + l.circulo(0, -58, 11, HUESO, { grosor: 4 })) : '') +
      '</svg>';
    const { pixels } = new Resvg(svg, SIN_FUENTES).render();
    const rgb = new Uint8Array(ancho * alto * 3);
    for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) { rgb[j] = pixels[i]!; rgb[j + 1] = pixels[i + 1]!; rgb[j + 2] = pixels[i + 2]!; }
    return rgb;
  };
}
