import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';
import type { LugarUbicado } from './lugarDelHecho.js';
import { prepararMapaDeTinta } from './mapaDeTinta.js';
import type { LoadedFonts } from './videoGenerator.js';

/**
 * Una bola de papel cae, rebota y se desenvuelve: adentro viene una foto. Idea del dueño (23 de diciembre de 2026).
 * Es una malla de triángulos en 3D dibujada por código, sin tarjeta gráfica ni servicios externos.
 */

export interface FotoEnPapel {
  path: string;
  /** Qué es y de quién: "Foto de archivo, 2023: Autor · CC BY-SA 4.0". Siempre se ve. */
  credito: string;
  /** Nombre del lugar que muestra. Sin indicarlo se usa el de la nota. */
  lugar?: string;
  /** Rótulo pequeño sobre el nombre. */
  etiqueta?: string;
  /** Mapa que se acerca al lugar mientras el papel está abierto. Sin él se ve la imagen de `path`. */
  mapa?: LugarUbicado;
  /** En una foto vertical de un edificio, se recorta desde arriba. */
  desdeArriba?: boolean;
  /** Vista general de la ciudad: cede el papel si hay una foto de lo que se está diciendo. */
  general?: boolean;
}

const ANCHO = 920;
const ALTO = 610;
const NX = 24;
const NY = 17;
const RADIO = 128;
const CENTRO_Y = 778;
const PISO_Y = 925;
/** El papel se mueve a 12 cuadros por segundo, como animado a mano. */
const FPS_PAPEL = 12;
/** Segundo en que el mapa empieza a acercarse. */
const MAPA_DESDE = 1.05;
/** Se dibuja al doble y se reduce, para que los bordes salgan limpios. */
const S = 2;

type V3 = [number, number, number];

const azar = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const entre = (v: number) => Math.max(0, Math.min(1, v));
const suaviza = (v: number) => entre(v) ** 2 * (3 - 2 * entre(v));

const DOBLECES = Array.from({ length: 11 }, (_, i) => {
  const a = azar(i + 40) * Math.PI;
  return { x: Math.cos(a), y: Math.sin(a), largo: 90 + azar(i + 60) * 190, fase: azar(i + 80) * 300, alto: 0.4 + azar(i + 90) * 0.6 };
});

/** Relieve del papel arrugado: picos y valles rectos, no ondas. */
function relieve(x: number, y: number): number {
  let z = 0;
  for (const d of DOBLECES) {
    const f = (((x * d.x + y * d.y + d.fase) / d.largo) % 1 + 1) % 1;
    z += (Math.abs(f - 0.5) * 4 - 1) * d.alto;
  }
  return z / Math.sqrt(DOBLECES.length);
}

interface Punto {
  u: number;
  v: number;
  plano: V3;
  bola: V3;
  retraso: number;
}

const PUNTOS: Punto[] = [];
for (let j = 0; j <= NY; j++) {
  for (let i = 0; i <= NX; i++) {
    const borde = i === 0 || j === 0 || i === NX || j === NY;
    const k = j * (NX + 1) + i;
    const u = entre((i + (borde ? 0 : (azar(k) - 0.5) * 0.7)) / NX);
    const v = entre((j + (borde ? 0 : (azar(k + 500) - 0.5) * 0.7)) / NY);
    const x = (u - 0.5) * ANCHO;
    const y = (v - 0.5) * ALTO;
    const phi = (u - 0.5) * Math.PI * 1.9;
    const th = (v - 0.5) * Math.PI * 0.96;
    const r = RADIO * (0.7 + azar(k + 900) * 0.32 + relieve(x * 1.6, y * 1.6) * 0.07);
    PUNTOS.push({
      u,
      v,
      plano: [x, y, relieve(x, y)],
      bola: [r * Math.cos(th) * Math.sin(phi), r * Math.sin(th), r * Math.cos(th) * Math.cos(phi)],
      // El centro se abre primero y las puntas al final.
      retraso: 0.34 * Math.min(1, Math.hypot(x / (ANCHO / 2), y / (ALTO / 2)) / 1.3) + azar(k + 1300) * 0.08,
    });
  }
}

const CARAS: Array<[number, number, number]> = [];
for (let j = 0; j < NY; j++) {
  for (let i = 0; i < NX; i++) {
    const a = j * (NX + 1) + i;
    const [b, c, d] = [a + 1, a + NX + 1, a + NX + 2];
    if (azar(a + 77) > 0.5) CARAS.push([a, b, c], [b, d, c]);
    else CARAS.push([a, b, d], [a, d, c]);
  }
}

/** Dónde está y qué tan abierto va el papel en el segundo t. */
export function estadoDelPapel(t: number, fin: number): { abierto: number; y: number; giro: number; escala: number } {
  const cae = 0.34;
  const rebota = 0.24;
  const abre = 0.8;
  const cierra = 0.42;
  if (t > fin - cierra) {
    const f = entre((t - (fin - cierra)) / cierra);
    return { abierto: 1 - f, y: CENTRO_Y + 260 * f ** 3, giro: -1.1 * f, escala: 1 - 0.25 * f };
  }
  if (t < cae) return { abierto: 0, y: -200 + (PISO_Y + 200) * (t / cae) ** 1.7, giro: -3.4 * (1 - t / cae), escala: 1 };
  if (t < cae + rebota) {
    const f = (t - cae) / rebota;
    return { abierto: 0, y: PISO_Y - Math.sin(f * Math.PI) * 90, giro: 0.7 * f, escala: 1 };
  }
  const f = entre((t - cae - rebota) / abre);
  return { abierto: f, y: PISO_Y + (CENTRO_Y - PISO_Y) * suaviza(f * 1.5), giro: 0.7 * (1 - suaviza(f * 1.3)), escala: 1 + Math.max(0, t - cae - rebota - abre) * 0.007 };
}

/** Segundos en que el papel suena: al abrirse y al arrugarse otra vez. */
export const RUIDO_DEL_PAPEL = { abre: 0.5, cierra: 0.42 } as const;

export interface PapelConFoto {
  /** Pinta el papel sobre un cuadro RGBA ya dibujado. */
  pintar(cuadro: Buffer, ancho: number, alto: number, t: number, fin: number): void;
}

/**
 * Memoria de trabajo, una sola para todos los papeles del video: son 42 MB y se dibujan de uno en uno. Con una por papel,
 * dos fotos subían el pico del servidor.
 * `sombra`: cuánto oscurece cada punto del fondo; se calcula una vez por postura.
 */
let mesa: { color: Uint8Array; prof: Float32Array; rgba: Uint8Array; sombra: Float32Array } | undefined;

export async function prepararPapel(foto: FotoEnPapel, fonts: LoadedFonts): Promise<PapelConFoto> {
  const margen = 26;
  const pie = 46;
  const [tw, th] = [ANCHO, ALTO];
  const credito = await satori(
    {
      type: 'div',
      props: {
        style: { width: `${tw}px`, height: `${pie}px`, display: 'flex', alignItems: 'center', paddingLeft: `${margen}px`, fontFamily: 'Outfit', fontSize: '23px', fontWeight: 700, color: '#4A413A' },
        children: foto.credito.slice(0, 78),
      },
    } as unknown as Parameters<typeof satori>[0],
    { width: tw, height: pie, fonts: [{ name: 'Outfit', data: fonts.sansBold, weight: 700, style: 'normal' }] }
  );
  const [iw, ih] = [tw - margen * 2, th - margen - pie];
  const mapa = foto.mapa ? await prepararMapaDeTinta(foto.mapa, iw, ih, fonts) : null;
  // La foto llega con un poco de aire para acercarse despacio: una imagen quieta parece pegada.
  const AIRE = 1.1;
  const [gw, gh] = [Math.round(iw * AIRE), Math.round(ih * AIRE)];
  const grande = mapa ? null : await sharp(foto.path).rotate().resize(gw, gh, { fit: 'cover', ...(foto.desdeArriba ? { position: 'top' } : {}) }).removeAlpha().raw().toBuffer();
  const imagen = mapa
    ? await sharp(mapa(0), { raw: { width: iw, height: ih, channels: 3 } }).png().toBuffer()
    : await sharp(grande!, { raw: { width: gw, height: gh, channels: 3 } }).resize(iw, ih).png().toBuffer();
  const tex = await sharp({ create: { width: tw, height: th, channels: 3, background: '#FBF7EC' } })
    .composite([
      { input: imagen, left: margen, top: margen },
      { input: new Resvg(credito).render().asPng(), left: 0, top: th - pie },
    ])
    .removeAlpha()
    .raw()
    .toBuffer();

  // El lienzo cubre todo el recorrido del papel; más ancho que la hoja porque al abrirse se estira.
  const cw = 1080;
  const cAlto = 1080;
  const { color, prof, rgba, sombra } = (mesa ??= {
    color: new Uint8Array(cw * S * cAlto * S * 3),
    prof: new Float32Array(cw * S * cAlto * S),
    rgba: new Uint8Array(cw * cAlto * 4),
    sombra: new Float32Array(cw * cAlto),
  });
  let clavePintada = '';
  let avance = 0;
  /** Acercamiento suave de la foto, por interpolación: nunca se amplía más allá de su tamaño real. */
  const sale = mapa ? new Uint8Array(0) : new Uint8Array(iw * ih * 3);
  const acercarFoto = (f: number): Uint8Array => {
    const k = AIRE + (1 - AIRE) * suaviza(f);
    const [x0, y0] = [(gw - iw * k) / 2, (gh - ih * k) / 2];
    for (let y = 0, o = 0; y < ih; y++) {
      const fy = Math.min(gh - 1.001, y0 + y * k);
      const iy = fy | 0;
      const dy = fy - iy;
      for (let x = 0; x < iw; x++) {
        const fx = Math.min(gw - 1.001, x0 + x * k);
        const ix = fx | 0;
        const dx = fx - ix;
        const p = (iy * gw + ix) * 3;
        const q = p + gw * 3;
        for (let c = 0; c < 3; c++, o++) sale[o] = (grande![p + c]! * (1 - dx) + grande![p + 3 + c]! * dx) * (1 - dy) + (grande![q + c]! * (1 - dx) + grande![q + 3 + c]! * dx) * dy;
      }
    }
    return sale;
  };
  /** El mapa avanza desde que el papel está casi abierto hasta poco antes de arrugarse. */
  const moverMapa = (t: number, fin: number): void => {
    const f = mapa ? entre((t - MAPA_DESDE) / Math.max(0.9, Math.min(1.9, fin - 0.42 - 0.75 - MAPA_DESDE))) : entre((t - MAPA_DESDE) / Math.max(1, fin - 0.42 - MAPA_DESDE));
    if (f === avance) return;
    avance = f;
    const pintado = mapa ? mapa(f) : acercarFoto(f);
    for (let y = 0; y < ih; y++) tex.set(pintado.subarray(y * iw * 3, (y + 1) * iw * 3), ((y + margen) * tw + margen) * 3);
  };

  // Cuentas simples y sin crear objetos por punto: el servidor tiene un solo procesador.
  const dibujar = (t: number, fin: number): void => {
    const e = estadoDelPapel(t, fin);
    prof.fill(-1e9);
    const [sg, cg] = [Math.sin(e.giro), Math.cos(e.giro)];
    const abiertos = PUNTOS.map((p) => suaviza(e.abierto * 1.42 - p.retraso));
    const pos = PUNTOS.map((p, i): V3 => {
      const f = abiertos[i]!;
      // A media apertura los dobleces son hondos; ya abierto quedan las marcas.
      const z = p.plano[2] * (8 + 74 * (1 - f) * Math.min(1, f * 3));
      const encoge = 1 - 0.16 * (1 - f);
      const x = p.bola[0] * (1 - f) + p.plano[0] * f * encoge;
      const y = p.bola[1] * (1 - f) + p.plano[1] * f * encoge;
      const w = p.bola[2] * (1 - f) + z * f;
      return [(x * cg - y * sg) * e.escala, (x * sg + y * cg) * e.escala, w * e.escala];
    });
    const pantalla = pos.map(([x, y, z]): V3 => {
      const k = 1 + z / 1900;
      return [(540 + x * k) * S, (e.y - (CENTRO_Y - cAlto / 2) + y * k) * S, z];
    });
    const [WW, HH] = [cw * S, cAlto * S];
    const contraste = 0.95 - 0.42 * suaviza(e.abierto * 1.15);
    for (const [a, b, c] of CARAS) {
      const [A, B, C] = [pantalla[a]!, pantalla[b]!, pantalla[c]!];
      const [pa, pb, pc] = [pos[a]!, pos[b]!, pos[c]!];
      const n: V3 = [
        (pb[1] - pa[1]) * (pc[2] - pa[2]) - (pb[2] - pa[2]) * (pc[1] - pa[1]),
        (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2]),
        (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]),
      ];
      const largo = Math.hypot(...n) || 1;
      const reves = n[2] < 0;
      const q = reves ? -1 : 1;
      const luz = ((n[0] * -0.46 + n[1] * -0.56 + n[2] * 0.69) / largo) * q;
      const luzCara = Math.max(0.42, Math.min(1.12, 1 + (luz - 0.69) * contraste));
      const area = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]);
      if (Math.abs(area) < 0.5) continue;
      const x0 = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0])));
      const x1 = Math.min(WW - 1, Math.ceil(Math.max(A[0], B[0], C[0])));
      const y0 = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1])));
      const y1 = Math.min(HH - 1, Math.ceil(Math.max(A[1], B[1], C[1])));
      const [ta, tb, tc] = [PUNTOS[a]!, PUNTOS[b]!, PUNTOS[c]!];
      const [ax, ay, az] = A;
      const [bx, by, bz] = [B[0] - ax, B[1] - ay, B[2]];
      const [cx, cy, cz] = [C[0] - ax, C[1] - ay, C[2]];
      const [fa, fb, fc] = [abiertos[a]!, abiertos[b]!, abiertos[c]!];
      for (let y = y0; y <= y1; y++) {
        const py = y - ay;
        for (let x = x0; x <= x1; x++) {
          const px = x - ax;
          const w1 = (px * cy - cx * py) / area;
          if (w1 < -0.001) continue;
          const w2 = (bx * py - px * by) / area;
          const w0 = 1 - w1 - w2;
          if (w0 < -0.001 || w2 < -0.001) continue;
          const z = az * w0 + bz * w1 + cz * w2;
          const k = y * WW + x;
          if (z <= prof[k]!) continue;
          prof[k] = z;
          let r = 250;
          let g = 245;
          let bl = 232;
          if (!reves) {
            // Por fuera de la bola se ve el papel; la foto aparece cuando esa parte se abre.
            const v = suaviza((fa * w0 + fb * w1 + fc * w2 - 0.04) / 0.3);
            if (v > 0) {
              const fx = Math.max(0, Math.min(tw - 1.001, (ta.u * w0 + tb.u * w1 + tc.u * w2) * tw - 0.5));
              const fy = Math.max(0, Math.min(th - 1.001, (ta.v * w0 + tb.v * w1 + tc.v * w2) * th - 0.5));
              const ix = Math.floor(fx);
              const iy = Math.floor(fy);
              const dx = fx - ix;
              const dy = fy - iy;
              const o = (iy * tw + ix) * 3;
              const q = o + tw * 3;
              const p00 = (1 - dx) * (1 - dy);
              const p10 = dx * (1 - dy);
              const p01 = (1 - dx) * dy;
              const p11 = dx * dy;
              r += (tex[o]! * p00 + tex[o + 3]! * p10 + tex[q]! * p01 + tex[q + 3]! * p11 - r) * v;
              g += (tex[o + 1]! * p00 + tex[o + 4]! * p10 + tex[q + 1]! * p01 + tex[q + 4]! * p11 - g) * v;
              bl += (tex[o + 2]! * p00 + tex[o + 5]! * p10 + tex[q + 2]! * p01 + tex[q + 5]! * p11 - bl) * v;
            }
          }
          color[k * 3] = Math.min(255, r * luzCara);
          color[k * 3 + 1] = Math.min(255, g * luzCara);
          color[k * 3 + 2] = Math.min(255, bl * luzCara);
        }
      }
    }
    rgba.fill(0);
    for (let y = 0; y < cAlto; y++) {
      for (let x = 0; x < cw; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let n = 0;
        const k0 = y * S * WW + x * S;
        for (let sy = 0; sy < S; sy++) {
          for (let sx = 0; sx < S; sx++) {
            const k = k0 + sy * WW + sx;
            if (prof[k]! <= -1e8) continue;
            r += color[k * 3]!;
            g += color[k * 3 + 1]!;
            b += color[k * 3 + 2]!;
            n++;
          }
        }
        if (!n) continue;
        const o = (y * cw + x) * 4;
        rgba[o] = r / n;
        rgba[o + 1] = g / n;
        rgba[o + 2] = b / n;
        rgba[o + 3] = (n * 255) / (S * S);
      }
    }
    sombrear();
  };

  /** Sombra suave: la silueta corrida, promediada en una cuadrícula gruesa. */
  const sombrear = (): void => {
    const paso = 12;
    const [w, h] = [cw / paso, cAlto / paso];
    let s = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) s[y * w + x] = rgba[((y * paso + 6) * cw + x * paso + 6) * 4 + 3]! / 255;
    for (let v = 0; v < 2; v++) {
      const d = new Float32Array(w * h);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        let q = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) q += s[(y + j) * w + x + i]!;
        d[y * w + x] = q / 9;
      }
      s = d;
    }
    for (let y = 0; y < cAlto; y++) {
      const fy = Math.max(0, Math.min(h - 1.01, (y - 20) / paso - 0.5));
      const iy = Math.floor(fy);
      const dy = fy - iy;
      for (let x = 0; x < cw; x++) {
        const fx = Math.max(0, Math.min(w - 1.01, (x - 14) / paso - 0.5));
        const ix = Math.floor(fx);
        const dx = fx - ix;
        const i = iy * w + ix;
        sombra[y * cw + x] = 1 - 0.36 * ((s[i]! * (1 - dx) + s[i + 1]! * dx) * (1 - dy) + (s[i + w]! * (1 - dx) + s[i + w + 1]! * dx) * dy);
      }
    }
  };

  return {
    pintar(cuadro, ancho, alto, t, fin) {
      const paso = Math.floor(t * FPS_PAPEL + 1e-6) / FPS_PAPEL;
      const clave = `${paso.toFixed(3)}/${fin}`;
      if (clavePintada !== clave) {
        moverMapa(paso, fin);
        dibujar(paso, fin);
      }
      clavePintada = clave;
      const y0 = CENTRO_Y - cAlto / 2;
      for (let y = Math.max(0, -y0); y < cAlto && y + y0 < alto; y++) {
        for (let x = 0; x < cw && x < ancho; x++) {
          const k = y * cw + x;
          const o = ((y + y0) * ancho + x) * 4;
          const p = k * 4;
          const opaco = rgba[p + 3]!;
          if (opaco === 255) {
            cuadro[o] = rgba[p]!;
            cuadro[o + 1] = rgba[p + 1]!;
            cuadro[o + 2] = rgba[p + 2]!;
            continue;
          }
          const f = sombra[k]!;
          if (opaco === 0 && f === 1) continue;
          const a = opaco / 255;
          const g = f * (1 - a);
          cuadro[o] = cuadro[o]! * g + rgba[p]! * a;
          cuadro[o + 1] = cuadro[o + 1]! * g + rgba[p + 1]! * a;
          cuadro[o + 2] = cuadro[o + 2]! * g + rgba[p + 2]! * a;
        }
      }
    },
  };
}
