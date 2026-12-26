import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RUIDO_DEL_PAPEL } from './papelArrugado.js';
import type { PlanoDibujado } from './reelDibujado.js';

/**
 * Sonido de los videos dibujados: la voz, el ruido de cada dibujo y, donde no resta seriedad, música propia.
 * Todo se genera aquí, sin archivos de terceros, y se trabaja sin comprimir hasta el video final.
 */

export const HZ = 48000;

type Estilo = 'city' | 'sports' | 'culture';
export type TonoMusical = Estilo | 'breaking' | 'duelo';

interface Pista {
  izq: Float32Array;
  der: Float32Array;
}

const nuevaPista = (n: number): Pista => ({ izq: new Float32Array(n), der: new Float32Array(n) });

/** Azar repetible: el mismo video suena siempre igual. */
export function dado(semilla: number): () => number {
  let s = semilla >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export function semillaDe(texto: string): number {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) h = Math.imul(h ^ texto.charCodeAt(i), 16777619) >>> 0;
  return h;
}

const nota = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function sumar(pista: Pista, son: Float32Array, enSeg: number, fuerza: number, lado = 0): void {
  const desde = Math.max(0, Math.round(enSeg * HZ));
  const [gi, gd] = [fuerza * Math.cos(((lado + 1) * Math.PI) / 4) * Math.SQRT2, fuerza * Math.sin(((lado + 1) * Math.PI) / 4) * Math.SQRT2];
  const n = Math.min(son.length, pista.izq.length - desde);
  for (let i = 0; i < n; i++) {
    pista.izq[desde + i]! += son[i]! * gi;
    pista.der[desde + i]! += son[i]! * gd;
  }
}

/** Cuerda pulsada, tipo guitarra: ruido que da vueltas en un lazo y se va apagando. */
export function cuerda(f: number, dura: number, brillo: number, azar: () => number): Float32Array {
  const n = Math.round(dura * HZ);
  const sale = new Float32Array(n);
  const largo = HZ / f - 0.5;
  const m = Math.floor(largo);
  const resto = largo - m;
  const lazo = new Float32Array(m + 1);
  let suave = 0;
  for (let i = 0; i <= m; i++) {
    suave += (azar() * 2 - 1 - suave) * brillo;
    lazo[i] = suave;
  }
  // Se pulsa cerca de la boca de la guitarra: eso quita el sonido a lata.
  const pua = Math.max(1, Math.round(m * 0.18));
  const pulsada = lazo.map((x, i) => x - lazo[(i + pua) % (m + 1)]!);
  const pierde = 0.5 ** (1 / (f * Math.min(1.1, dura * 0.45)));
  let previa = 0;
  for (let i = 0, k = 0; i < n; i++, k = (k + 1) % (m + 1)) {
    const a = pulsada[k]!;
    const b = pulsada[(k + 1) % (m + 1)]!;
    const x = a * resto + b * (1 - resto);
    sale[i] = a * Math.min(1, (n - i) / 2400);
    pulsada[k] = ((x + previa) / 2) * pierde;
    previa = x;
  }
  return sale;
}

/** Colchón de voces suaves que entran y salen despacio. */
function colchon(notas: readonly number[], dura: number): Float32Array {
  const n = Math.round(dura * HZ);
  const sale = new Float32Array(n);
  const sube = Math.min(0.9, dura * 0.35) * HZ;
  for (const [i, m] of notas.entries()) {
    for (const desafina of [-0.05, 0.05]) {
      const w = (2 * Math.PI * nota(m + desafina)) / HZ;
      for (let k = 0; k < n; k++) {
        const e = Math.min(1, k / sube, (n - k) / sube);
        const p = w * k + i;
        sale[k]! += (Math.sin(p) + 0.28 * Math.sin(2 * p) + 0.1 * Math.sin(3 * p)) * e * e * (3 - 2 * e);
      }
    }
  }
  return sale.map((x) => x / (notas.length * 2));
}

function bajo(f: number, dura: number): Float32Array {
  const n = Math.round(dura * HZ);
  return Float32Array.from({ length: n }, (_, i) => {
    const t = i / HZ;
    const e = Math.min(1, t / 0.008) * Math.exp(-2.6 * t) * Math.min(1, (n - i) / 1200);
    // Los armónicos dejan oír el bajo en el parlante de un celular.
    return (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(4 * Math.PI * f * t) + 0.22 * Math.sin(6 * Math.PI * f * t)) * e;
  });
}

function bombo(): Float32Array {
  let fase = 0;
  return Float32Array.from({ length: Math.round(0.32 * HZ) }, (_, i) => {
    const t = i / HZ;
    fase += (2 * Math.PI * (58 + 90 * Math.exp(-28 * t))) / HZ;
    return Math.sin(fase) * Math.exp(-11 * t) * Math.min(1, t / 0.002);
  });
}

/** Ruido entre dos frecuencias, con la forma que se le pida. */
function ruido(dura: number, grave: number, agudo: number, azar: () => number, forma: (t: number) => number): Float32Array {
  const n = Math.round(dura * HZ);
  const sale = new Float32Array(n);
  const a = 1 - Math.exp((-2 * Math.PI * agudo) / HZ);
  const g = 1 - Math.exp((-2 * Math.PI * grave) / HZ);
  let [l1, l2, h1, h2] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    l1 += (azar() * 2 - 1 - l1) * a;
    l2 += (l1 - l2) * a;
    h1 += (l2 - h1) * g;
    h2 += (l2 - h1 - h2) * g;
    sale[i] = (l2 - h1 - h2) * forma(i / HZ);
  }
  return sale;
}

function campana(f: number, dura: number): Float32Array {
  return Float32Array.from({ length: Math.round(dura * HZ) }, (_, i) => {
    const t = i / HZ;
    return (Math.sin(2 * Math.PI * f * t) * Math.exp(-5 * t) + 0.35 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-13 * t)) * Math.min(1, t / 0.003);
  });
}

const juntar = (partes: ReadonlyArray<readonly [Float32Array, number, number]>): Float32Array => {
  const n = Math.max(...partes.map(([s, en]) => s.length + Math.round(en * HZ)));
  const sale = new Float32Array(n);
  for (const [s, en, g] of partes) for (let i = 0, d = Math.round(en * HZ); i < s.length; i++) sale[d + i]! += s[i]! * g;
  return sale;
};

/** Crujido del papel: chasquidos cortos y secos. */
export function crujido(segundos: number, azar: () => number = dado(7)): Float32Array {
  const n = Math.round(segundos * HZ);
  const sale = new Float32Array(n);
  for (let k = 0; k < segundos * 95; k++) {
    const desde = Math.floor(azar() * n);
    const fuerza = (0.15 + azar() ** 3) * Math.sin(Math.PI * (desde / n)) ** 0.6;
    const largo = 80 + Math.floor(azar() * 520);
    let suave = 0;
    let previo = 0;
    for (let i = 0; i < largo && desde + i < n; i++) {
      suave += (azar() * 2 - 1 - suave) * 0.62;
      sale[desde + i]! += (suave - previo * 0.8) * fuerza * Math.exp((-5 * i) / largo);
      previo = suave;
    }
  }
  return sale;
}

/** Ruidos de un dibujo: cuándo suenan dentro de su plano y con qué fuerza. Los segundos son los mismos del dibujo. */
function ruidosDelPlano(p: PlanoDibujado, azar: () => number): Array<readonly [Float32Array, number, number]> {
  const entre = (t: number, a: number, b: number, borde: number) => Math.max(0, Math.min(1, (t - a) / borde, (b - t) / borde));
  // Las escenas armadas suenan según el gesto, no según quién lo hace.
  switch (p.escena.split(':').filter((_, i) => i % 2 === 0).slice(0, 2).join(':') || p.escena) {
    case 'papel':
      return [
        [crujido(0.85, azar), RUIDO_DEL_PAPEL.abre, 0.5],
        [crujido(0.45, azar), Math.max(0, p.durationSec - RUIDO_DEL_PAPEL.cierra), 0.42],
      ];
    case 'grafiti':
      return [
        // La bolita dentro de la lata, y luego el aerosol mientras avanza el trazo.
        ...[0, 0.09, 0.17].map((en) => [juntar([[campana(2350, 0.07), 0, 0.5], [campana(3710, 0.05), 0, 0.4]]), en, 0.16] as const),
        [ruido(1.55, 2600, 11000, azar, (t) => entre(t, 0, 1.55, 0.05) * (0.78 + 0.22 * Math.sin(t * 11))), 0.26, 0.5],
      ];
    case 'limpieza': {
      const dura = Math.max(1, Math.min(p.durationSec - 0.5, Math.max(2, p.durationSec - 0.4)));
      return [[ruido(dura, 900, 5200, azar, (t) => entre(t, 0, dura, 0.12) * Math.abs(Math.sin(Math.PI * 2.6 * t)) ** 1.6), 0.3, 0.42]];
    }
    case 'reportar':
      return [
        [ruido(0.05, 700, 5000, azar, (t) => Math.exp(-90 * t)), 0.95, 0.9],
        [juntar([[campana(1318.5, 0.5), 0, 0.8], [campana(1975.5, 0.8), 0.11, 1]]), 1.36, 0.16],
      ];
    case 'lluvia': {
      const dura = Math.min(p.durationSec, 4);
      return [[ruido(dura, 1200, 9000, azar, (t) => entre(t, 0, dura, 0.5) * (0.75 + 0.25 * azar())), 0, 0.2]];
    }
    case 'rio': {
      const dura = Math.min(p.durationSec, 4);
      return [[ruido(dura, 350, 2600, azar, (t) => entre(t, 0, dura, 0.6) * (0.7 + 0.3 * Math.sin(t * 5 + Math.sin(t * 13)))), 0, 0.3]];
    }
    case 'tranvia':
      // La campana del tranvía, dos veces.
      return [0.15, 0.6].map((en) => [juntar([[campana(1047, 0.7), 0, 0.8], [campana(2094, 0.4), 0, 0.3]]), en, 0.13] as const);
    case 'navidad':
      return [0.1, 0.35, 0.6].map((en) => [juntar([[campana(3136, 0.25), 0, 0.5], [campana(3951, 0.2), 0.01, 0.4]]), en, 0.08] as const);
    case 'ebrio':
      // La botella choca con algo y el líquido se mueve.
      return [
        ...[0.35, 1.5, 3.2].filter((en) => en < p.durationSec - 0.4).map((en, i) => [juntar([[campana(1870 + i * 90, 0.16), 0, 0.7], [campana(2790 + i * 60, 0.1), 0.012, 0.4]]), en, 0.11] as const),
        [ruido(0.5, 300, 1500, azar, (t) => entre(t, 0, 0.5, 0.08) * Math.abs(Math.sin(t * 26))), Math.min(2.7, p.durationSec * 0.6), 0.32],
      ];
    case 'premio':
    case 'gente:celebra': {
      // Aplausos.
      const dura = Math.min(p.durationSec - 0.3, 2.6);
      return Array.from({ length: Math.floor(dura * 26) }, (_, i) => [ruido(0.03, 900, 5200, azar, (t) => Math.exp(-130 * t)), 0.25 + (i / 26) + azar() * 0.03, 0.1 + azar() * 0.16] as const);
    }
    case 'barrido': {
      const dura = Math.max(1, p.durationSec - 0.4);
      return [[ruido(dura, 1400, 7000, azar, (t) => entre(t, 0, dura, 0.1) * Math.max(0, Math.sin(t * 5.4)) ** 1.4), 0.1, 0.34]];
    }
    case 'cuadrilla':
      return [0.8, 1.38, 1.97, 2.56, 3.15].filter((en) => en < p.durationSec - 0.2).map((en) => [juntar([[ruido(0.07, 250, 2200, azar, (t) => Math.exp(-60 * t)), 0, 1], [campana(1240, 0.12), 0, 0.12]]), en, 0.4] as const);
    case 'llamada-falsa':
      return [0.1, 0.62].map((en) => [juntar([0, 0.05, 0.1, 0.15, 0.2, 0.25].map((d) => [campana(d % 0.1 < 0.01 ? 1480 : 1760, 0.06), d, 0.5] as const)), en, 0.12] as const);
    default:
      // Trazo de lápiz: el dibujo nuevo "se dibuja".
      return [[ruido(0.34, 1500, 7000, azar, (t) => Math.sin((Math.PI * t) / 0.34) * (0.55 + 0.45 * Math.sin(2 * Math.PI * 17 * t))), 0.02, 0.26]];
  }
}

const TONOS: Record<Estilo, { bpm: number; acordes: ReadonlyArray<readonly [number, 'M' | 'm']>; golpes: 'suave' | 'marcado' }> = {
  city: { bpm: 94, acordes: [[55, 'M'], [52, 'm'], [48, 'M'], [50, 'M']], golpes: 'suave' },
  culture: { bpm: 88, acordes: [[57, 'm'], [48, 'M'], [55, 'M'], [52, 'm']], golpes: 'suave' },
  sports: { bpm: 112, acordes: [[57, 'm'], [53, 'M'], [48, 'M'], [55, 'M']], golpes: 'marcado' },
};

const DIBUJOS_DE_PUNTEO = [
  [0, 2, 3, 2, 4, 2, 3, 2],
  [0, 3, 2, 4, 1, 3, 2, 3],
  [0, 2, 4, 3, 0, 2, 3, 4],
] as const;

/** Música completa del largo del video: compases enteros y un acorde final que resuelve con la marca. */
export function componerMusica(input: { duracion: number; tono: Estilo; semilla: number }): Pista {
  const { bpm, acordes, golpes } = TONOS[input.tono];
  const azar = dado(input.semilla);
  const sube = Math.floor(azar() * 6) - 2;
  const patron = DIBUJOS_DE_PUNTEO[Math.floor(azar() * DIBUJOS_DE_PUNTEO.length)]!;
  const n = Math.ceil(input.duracion * HZ);
  const cuerdas = nuevaPista(n);
  const base = nuevaPista(n);
  // El último acorde suena libre dos segundos; antes van compases completos, ajustando apenas la velocidad.
  const cola = Math.min(2.2, input.duracion * 0.25);
  const compases = Math.max(1, Math.round((input.duracion - cola) / (240 / bpm)));
  const compas = (input.duracion - cola) / compases;
  const corchea = compas / 8;
  const golpe = bombo();
  for (let c = 0; c <= compases; c++) {
    const ultimo = c === compases;
    const [raiz, modo] = acordes[ultimo ? 0 : c % acordes.length]!;
    const en = c * compas;
    const r = raiz + sube;
    const voces = [r, r + 7, r + 12, r + (modo === 'M' ? 16 : 15), r + 19];
    const dura = ultimo ? cola : compas;
    sumar(base, colchon([r + 12, voces[3]!, r + 19], Math.min(dura + 0.7, input.duracion - en)), en, 0.12);
    const grave = nota(r - 12 < 38 ? r : r - 12);
    sumar(base, bajo(grave, Math.min(dura, 1.8)), en, 0.19);
    if (ultimo) {
      for (const [i, v] of voces.entries()) sumar(cuerdas, cuerda(nota(v), cola, 0.5, azar), en + i * 0.028, 0.32, (i - 2) * 0.22);
      break;
    }
    sumar(base, bajo(grave, compas * 0.4), en + corchea * 5, 0.13);
    for (let i = 0; i < 8; i++) {
      const v = voces[patron[i]!]! + (input.tono === 'culture' && i % 4 === 2 ? 12 : 0);
      // Una persona no toca con la exactitud de un reloj.
      const tarde = (azar() - 0.5) * 0.014;
      sumar(cuerdas, cuerda(nota(v), Math.min(1.7, corchea * 5), 0.36 + azar() * 0.14, azar), Math.max(0, en + i * corchea + tarde), (i % 4 === 0 ? 0.52 : 0.38) + azar() * 0.05, i % 2 ? 0.34 : -0.34);
    }
    if (c > 0) {
      for (const i of golpes === 'marcado' ? [0, 2, 4, 6] : [0, 5]) sumar(base, golpe, en + i * corchea, golpes === 'marcado' ? 0.42 : 0.3);
      for (let i = 0; i < 8; i++) sumar(base, ruido(0.06, 5200, 14000, azar, (t) => Math.exp(-60 * t) * Math.min(1, t / 0.004)), en + i * corchea, i % 2 ? 0.2 : 0.1, 0.25);
    }
  }
  const sala = eco(cuerdas);
  for (let i = 0; i < n; i++) {
    const cierra = Math.min(1, i / (0.02 * HZ), (n - i) / (0.7 * HZ));
    base.izq[i] = (base.izq[i]! + cuerdas.izq[i]! + sala.izq[i]! * 0.22) * cierra;
    base.der[i] = (base.der[i]! + cuerdas.der[i]! + sala.der[i]! * 0.22) * cierra;
  }
  return base;
}

/** Eco de una sala pequeña, distinto en cada oído para que la música se abra. */
function eco(p: Pista): Pista {
  const lado = (x: Float32Array, corre: number): Float32Array => {
    const sale = new Float32Array(x.length);
    for (const largo of [1687, 1853, 2053, 2281]) {
      const lazo = new Float32Array(largo + corre);
      let suave = 0;
      for (let i = 0, k = 0; i < x.length; i++, k = (k + 1) % lazo.length) {
        const y = lazo[k]!;
        suave += (y - suave) * 0.55;
        lazo[k] = x[i]! + suave * 0.76;
        sale[i]! += y * 0.25;
      }
    }
    for (const largo of [241, 607]) {
      const lazo = new Float32Array(largo + corre);
      for (let i = 0, k = 0; i < sale.length; i++, k = (k + 1) % lazo.length) {
        const y = lazo[k]!;
        const entra = sale[i]!;
        lazo[k] = entra + y * 0.5;
        sale[i] = y - entra * 0.5;
      }
    }
    return sale;
  };
  return { izq: lado(p.izq, 0), der: lado(p.der, 37) };
}

/** Cuánto baja la música en cada momento: se aparta un poco antes de que hable el locutor y vuelve despacio en las pausas. */
export function bajadaPorVoz(voz: Float32Array, total: number, minimo: number): Float32Array {
  const paso = 480;
  const bloques = Math.ceil(total / paso);
  const habla = new Uint8Array(bloques);
  for (let b = 0; b < bloques; b++) {
    let suma = 0;
    for (let i = b * paso; i < Math.min(voz.length, (b + 1) * paso); i++) suma += voz[i]! ** 2;
    habla[b] = Math.sqrt(suma / paso) > 0.012 ? 1 : 0;
  }
  const sale = new Float32Array(total);
  let g = 1;
  for (let b = 0; b < bloques; b++) {
    // Mira 90 ms adelante y no se mueve en los huecos cortos entre palabras.
    let hay = 0;
    for (let k = Math.max(0, b - 16); k <= Math.min(bloques - 1, b + 9); k++) hay |= habla[k]!;
    const meta = hay ? minimo : 1;
    const antes = g;
    g += (meta - g) * (meta < g ? 0.16 : 0.035);
    for (let i = 0; i < paso && b * paso + i < total; i++) sale[b * paso + i] = antes + ((g - antes) * i) / paso;
  }
  return sale;
}

const fuerzaMedia = (p: Pista) => {
  let s = 0;
  for (let i = 0; i < p.izq.length; i++) s += p.izq[i]! ** 2 + p.der[i]! ** 2;
  return Math.sqrt(s / Math.max(1, 2 * p.izq.length));
};

/** Sonoridad de un archivo tal como la miden las plataformas. */
export function medirSonoridad(ruta: string): { lufs: number; pico: number; rango: number } {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', ruta, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { encoding: 'utf-8' });
  const json = r.stderr?.match(/\{[^{}]*"input_i"[^{}]*\}/)?.[0];
  if (!json) throw new Error(`No se pudo medir el sonido de ${ruta}`);
  const d = JSON.parse(json) as Record<string, string>;
  return { lufs: Number(d.input_i), pico: Number(d.input_tp), rango: Number(d.input_lra) };
}

/** Lleva un audio a la sonoridad pedida con una sola ganancia, sin aplastarlo. Solo se frenan los picos. */
export function ajustarSonoridad(entra: string, sale: string, lufs: number, salida: readonly string[]): void {
  const mide = medirSonoridad(entra).lufs;
  const gana = Number.isFinite(mide) ? Math.max(-24, Math.min(24, lufs - mide)) : 0;
  execFileSync(
    'ffmpeg',
    ['-y', '-loglevel', 'error', '-i', entra, '-af', `volume=${gana.toFixed(2)}dB,aresample=${HZ * 2},alimiter=limit=0.81:attack=4:release=60:level=false,aresample=${HZ}`, ...salida, sale],
    { stdio: 'pipe' }
  );
}

function escribirWav(ruta: string, p: Pista): void {
  const n = p.izq.length;
  const b = Buffer.alloc(44 + n * 8);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(3, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(HZ, 24);
  b.writeUInt32LE(HZ * 8, 28);
  b.writeUInt16LE(8, 32);
  b.writeUInt16LE(32, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 8, 40);
  for (let i = 0; i < n; i++) {
    b.writeFloatLE(p.izq[i]!, 44 + i * 8);
    b.writeFloatLE(p.der[i]!, 48 + i * 8);
  }
  writeFileSync(ruta, b);
}

/** Une varias voces en una sola pista sin comprimir, con la pausa indicada después de cada una. */
export function unirVoces(partes: ReadonlyArray<{ ruta: string; pausa: number }>, sale: string): void {
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      ...partes.flatMap((p) => ['-i', p.ruta]),
      '-filter_complex',
      `${partes.map((p, i) => `[${i}:a]aresample=${HZ},aformat=sample_fmts=fltp:channel_layouts=mono${p.pausa > 0 ? `,apad=pad_dur=${p.pausa}` : ''}[a${i}]`).join(';')};${partes.map((_, i) => `[a${i}]`).join('')}concat=n=${partes.length}:v=0:a=1[v]`,
      '-map', '[v]', '-c:a', 'pcm_s16le', sale,
    ],
    { stdio: 'pipe' }
  );
}

/** Pista final del video: voz, música y ruidos de los dibujos, a la sonoridad de Facebook e Instagram. */
export function mezclarSonido(input: {
  voz: string;
  planos: readonly PlanoDibujado[];
  duracion: number;
  tono: TonoMusical;
  semilla: string;
  workDir: string;
  sale: string;
}): void {
  const n = Math.ceil(input.duracion * HZ);
  const cruda = resolve(input.workDir, 'voz.f32');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', input.voz, '-ar', String(HZ), '-ac', '1', '-f', 'f32le', cruda], { stdio: 'pipe' });
  const datos = readFileSync(cruda);
  const voz = new Float32Array(datos.buffer.slice(datos.byteOffset, datos.byteOffset + (datos.byteLength & ~3)));
  const semilla = semillaDe(input.semilla);

  // Como en un noticiero: en sucesos y muertes no hay música. En lo demás, una cortina al abrir y otra con la marca;
  // solo cultura y deportes la llevan de fondo.
  const { tono } = input;
  const mezcla = tono === 'breaking' || tono === 'duelo' ? nuevaPista(n) : componerMusica({ duracion: input.duracion, tono, semilla });
  const marca = input.planos.reduce((a, p) => a + p.durationSec, 0);
  // Mientras se habla, la música queda unos 15 dB por debajo de la voz; en las pausas sube.
  const nivel = 0.078 / Math.max(1e-6, fuerzaMedia(mezcla));
  const baja = bajadaPorVoz(voz, n, 0.34);
  for (let i = 0; i < n; i++) {
    const t = i / HZ;
    const cortina = tono === 'city' ? Math.max(Math.min(1, (3.4 - t) / 1.8), Math.min(1, (t - marca + 0.5) / 0.5), 0) : 1;
    mezcla.izq[i]! *= nivel * baja[i]! * cortina;
    mezcla.der[i]! *= nivel * baja[i]! * cortina;
  }
  // En una nota dolorosa no suena ningún efecto.
  if (tono !== 'duelo') {
    const azar = dado(semilla ^ 0x5bd1e995);
    let en = 0;
    for (const p of input.planos) {
      for (const [son, a, fuerza] of ruidosDelPlano(p, azar)) sumar(mezcla, son, en + a, fuerza * 0.42, 0);
      en += p.durationSec;
    }
  }
  for (let i = 0; i < Math.min(n, voz.length); i++) {
    mezcla.izq[i]! += voz[i]!;
    mezcla.der[i]! += voz[i]!;
  }
  const previa = resolve(input.workDir, 'mezcla.wav');
  escribirWav(previa, mezcla);
  ajustarSonoridad(previa, input.sale, -14, ['-ar', String(HZ), '-c:a', 'pcm_s16le']);
}
