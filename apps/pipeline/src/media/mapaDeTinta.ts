import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import { mismaCalle, type CalleDelMapa, type LugarUbicado } from './lugarDelHecho.js';
import { HUESO, Lapiz, OCRE, TERRACOTA, TINTA, azar, en, entre, frena, suaviza, type P } from './lapiz.js';
import type { LoadedFonts } from './videoGenerator.js';

/**
 * Un mapa dibujado a mano con las calles de verdad (OpenStreetMap): empieza viendo el barrio y se acerca hasta la esquina.
 * Es dibujo, no imagen: al acercarse sigue nítido y los nombres se leen en un teléfono.
 */

const SIN_FUENTES = { font: { loadSystemFonts: false } };
const TIERRA = '#EFE3C6';
const RIO = '#A9C3C6';
const GROSOR = [16, 13, 20, 28] as const;

type Rotulo = { svg: string; ancho: number; x: number; y: number; giro: number; principal: boolean };

async function letrero(texto: string, principal: boolean, fonts: LoadedFonts): Promise<{ svg: string; ancho: number }> {
  const tam = principal ? 26 : 19;
  const ancho = Math.ceil(texto.length * tam * 0.55 + 30);
  const svg = await satori(
    { type: 'div', props: { style: { width: `${ancho}px`, height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Outfit', fontSize: `${tam}px`, fontWeight: 700, color: principal ? TINTA : '#6A5D50' }, children: texto } } as unknown as Parameters<typeof satori>[0],
    { width: ancho, height: 40, fonts: [{ name: 'Outfit', data: fonts.sansBold, weight: 700, style: 'normal' }] }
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

/** Devuelve cómo pintar el mapa en cada momento: `f` va de 0 (el barrio) a 1 (la esquina marcada). */
export async function prepararMapaDeTinta(lugar: LugarUbicado, ancho: number, alto: number, fonts: LoadedFonts): Promise<(f: number) => Uint8Array> {
  const lejos = ancho / (lugar.general ? 7000 : 820);
  const cerca = ancho / (lugar.general ? 5000 : lugar.exacto ? 330 : 460);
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

  return (f) => {
    const l = new Lapiz(0);
    const z = suaviza(entre(f / 0.72));
    // Acercarse parejo a la vista es multiplicar, no sumar.
    const escala = lejos * (cerca / lejos) ** z;
    const grueso = lugar.general ? 0.42 + 0.1 * z : 0.5 + 0.9 * z;
    const pasa = (c: CalleDelMapa): P[] => c.pts.map(([x, y]) => [ancho / 2 + x * escala, alto / 2 + y * escala]);
    const capas = [...lugar.calles].sort((a, b) => a.clase - b.clase || Number(esPrincipal(a.nombre)) - Number(esPrincipal(b.nombre)));
    const trazos = capas.map((c) => ({ c, pts: pasa(c), g: GROSOR[c.clase] * grueso, p: esPrincipal(c.nombre) }));
    const calles = trazos.filter((t) => t.c.clase > 0);
    const marca = lugar.general ? 0 : frena((f - 0.72) / 0.2);
    const cae = lugar.general ? 0 : frena((f - 0.3) / 0.3);
    const aro = 66 * (1 - 0.12 * (1 - marca));
    const vuelta = Array.from({ length: 26 }, (_, i): P => { const a = -1.9 + (i / 24) * Math.PI * 2.08; const r = aro * (1 + (azar(i + 3) - 0.5) * 0.06 + i * 0.002); return [ancho / 2 + Math.cos(a) * r * 1.12, alto / 2 + Math.sin(a) * r]; });
    const largo = aro * 7.6;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}"><rect width="${ancho}" height="${alto}" fill="${TIERRA}"/>` +
      trazos.filter((t) => t.c.clase === 0).map((t) => l.linea(t.pts, t.g * 1.5, RIO, true)).join('') +
      // Primero todos los bordes y luego todos los rellenos: así las esquinas quedan abiertas, como en un mapa.
      calles.map((t) => l.linea(t.pts, t.g + 6, TINTA)).join('') +
      calles.map((t) => l.linea(t.pts, t.g, t.p ? OCRE : HUESO)).join('') +
      (z > 0.55 ? `<g opacity="${entre((z - 0.55) / 0.35).toFixed(2)}">${rotulos.map((r) => { const k = escala / cerca; return en(ancho / 2 + (r.x - ancho / 2) * k, alto / 2 + (r.y - alto / 2) * k, (r.principal ? `<rect x="${-r.ancho / 2 + 4}" y="-19" width="${r.ancho - 8}" height="38" rx="8" fill="${HUESO}" stroke="${TINTA}" stroke-width="3"/>` : `<rect x="${-r.ancho / 2 + 8}" y="-13" width="${r.ancho - 16}" height="26" rx="6" fill="${HUESO}" opacity="0.86"/>`) + `<g transform="translate(${-r.ancho / 2} -20)">${r.svg}</g>`, { giro: r.giro }); }).join('')}</g>` : '') +
      (marca > 0 ? `<path d="M${vuelta.map((p, i) => (i ? `${p[0].toFixed(1)} ${p[1].toFixed(1)} ${((p[0] + (vuelta[i + 1] ?? p)[0]) / 2).toFixed(1)} ${((p[1] + (vuelta[i + 1] ?? p)[1]) / 2).toFixed(1)}` : `${p[0].toFixed(1)} ${p[1].toFixed(1)}Q`)).join(' ')}" fill="none" stroke="${TERRACOTA}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${(largo * marca).toFixed(0)} ${(largo * 2).toFixed(0)}"/>` : '') +
      (cae > 0 ? en(ancho / 2, alto / 2 - (1 - cae) * 190, l.forma([[0, 0], [-30, -48], [-26, -78], [0, -92], [26, -78], [30, -48]], TERRACOTA, { suave: true, grosor: 6 }) + l.circulo(0, -58, 11, HUESO, { grosor: 4 })) : '') +
      '</svg>';
    const { pixels } = new Resvg(svg, SIN_FUENTES).render();
    const rgb = new Uint8Array(ancho * alto * 3);
    for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) { rgb[j] = pixels[i]!; rgb[j + 1] = pixels[i + 1]!; rgb[j + 2] = pixels[i + 2]!; }
    return rgb;
  };
}
