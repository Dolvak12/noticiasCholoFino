/** Pluma y colores con los que se dibuja todo: trazo que tiembla apenas y mancha de color corrida, como a mano. */
export const TINTA = '#231D19';
export const PAPEL = '#F6ECD6';
export const TERRACOTA = '#B4532F';
export const OCRE = '#D9A441';
export const SALVIA = '#8C9C78';
export const PIZARRA = '#6B7B80';
export const CALLE = '#4B4541';
export const HUESO = '#FFFAEE';

/** Línea del suelo en el lienzo de 1080 x 1920. */
export const SUELO = 985;

export type P = readonly [number, number];

export function azar(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export class Lapiz {
  private n = 0;
  constructor(
    private readonly hervor: number,
    /** Segundo del dibujo, para lo que se mueve por su cuenta. */
    readonly t = 0
  ) {}

  private punto([x, y]: P, fuerza: number): P {
    this.n += 1;
    const s = this.n * 7.3 + this.hervor * 91.7;
    return [x + (azar(s) - 0.5) * fuerza, y + (azar(s + 3.1) - 0.5) * fuerza];
  }

  private ruta(pts: readonly P[], cerrada: boolean, suave: boolean, fuerza: number): string {
    const q = pts.map((p) => this.punto(p, fuerza));
    const f = (v: number) => v.toFixed(1);
    if (!suave) return `M${q.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}${cerrada ? 'Z' : ''}`;
    const n = q.length;
    const en = (i: number): P => (cerrada ? q[(i + n) % n]! : q[Math.max(0, Math.min(n - 1, i))]!);
    let d = `M${f(q[0]![0])} ${f(q[0]![1])}`;
    for (let i = 0; i < (cerrada ? n : n - 1); i++) {
      const [a, b, c, e] = [en(i - 1), en(i), en(i + 1), en(i + 2)];
      d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])} ${f(c[1])}`;
    }
    return cerrada ? `${d}Z` : d;
  }

  /** Mancha de color un poco corrida respecto de la línea, como una impresión en dos tintas. */
  forma(pts: readonly P[], color: string, o: { suave?: boolean; grosor?: number; corrida?: number; fuerza?: number } = {}): string {
    const d = this.ruta(pts, true, Boolean(o.suave), o.fuerza ?? 3.2);
    const c = o.corrida ?? 5;
    const g = o.grosor ?? 6;
    return `<path d="${d}" fill="${color}" transform="translate(${c} ${c})"/>${g ? `<path d="${d}" fill="none" stroke="${TINTA}" stroke-width="${g}" stroke-linejoin="round"/>` : ''}`;
  }

  linea(pts: readonly P[], grosor = 6, color = TINTA, suave = false): string {
    return `<path d="${this.ruta(pts, false, suave, 3)}" fill="none" stroke="${color}" stroke-width="${grosor}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  caja(x: number, y: number, w: number, h: number, color: string, o: { grosor?: number; corrida?: number } = {}): string {
    return this.forma([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], color, o);
  }

  circulo(x: number, y: number, r: number, color: string, o: { grosor?: number; corrida?: number } = {}): string {
    const pts = Array.from({ length: 10 }, (_, i): P => {
      const a = (i / 10) * Math.PI * 2;
      return [x + Math.cos(a) * r, y + Math.sin(a) * r];
    });
    return this.forma(pts, color, { ...o, suave: true, fuerza: Math.min(3, r * 0.12) });
  }
}

export const en = (x: number, y: number, contenido: string, o: { giro?: number; escala?: number; espejo?: boolean } = {}) =>
  `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(o.giro ?? 0).toFixed(2)}) scale(${(o.espejo ? -1 : 1) * (o.escala ?? 1)} ${o.escala ?? 1})">${contenido}</g>`;

export const entre = (v: number) => Math.max(0, Math.min(1, v));
export const frena = (v: number) => 1 - (1 - entre(v)) ** 3;
export const suaviza = (v: number) => entre(v) ** 2 * (3 - 2 * entre(v));
export const acelera = (v: number) => entre(v) ** 1.6;
