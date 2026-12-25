import { HUESO, Lapiz, OCRE, TERRACOTA, TINTA, en, entre, suaviza, type P } from './lapiz.js';

/**
 * El muñequito: un esqueleto de diez ángulos vestido con trazos de tinta.
 * Cada gesto es una tabla corta de poses; el movimiento sale de pasar de una a otra. No carga modelos ni imágenes.
 *
 * Los ángulos van en grados: 0 cuelga hacia abajo, 90 apunta al frente (derecha), 180 hacia arriba.
 */
export type Pose = {
  /** Inclinación del tronco; positivo, hacia el frente. */
  torso: number;
  cabeza: number;
  /** Hombro y codo. El codo se suma al hombro. */
  atras: readonly [number, number];
  frente: readonly [number, number];
  /** Cadera y rodilla. La rodilla dobla hacia atrás. */
  piernaA: readonly [number, number];
  piernaF: readonly [number, number];
};

export type Cara = 'tranquila' | 'ebria' | 'asustada' | 'enojada' | 'contenta' | 'triste';

export type Traje = {
  ropa: string;
  pantalon?: string;
  cara?: Cara;
  piel?: string;
  chaleco?: boolean;
  falda?: string;
  bata?: boolean;
  sombrero?: boolean;
  gorra?: string;
  casco?: string;
  capucha?: string;
  pelo?: 'corto' | 'largo' | 'trenza' | 'cano';
  /** Lo que lleva en la mano, dibujado con origen en la palma. */
  enFrente?: string;
  enAtras?: string;
  /** Giro del objeto; sin él va derecho. */
  giroFrente?: number;
  giroAtras?: number;
  /** Las muñecas van juntas por detrás. */
  esposas?: boolean;
};

const BRAZO = 54;
const ANTEBRAZO = 52;
const MUSLO = 52;
const PANTORRILLA = 50;
const TRONCO = 102;
const RAD = Math.PI / 180;

const hacia = ([x, y]: P, largo: number, grados: number): P => [x + Math.sin(grados * RAD) * largo, y + Math.cos(grados * RAD) * largo];

/** Dónde queda cada articulación, con el pie más bajo apoyado en el suelo. */
export function esqueleto(p: Pose, aire = 0) {
  const armar = (cadera: P) => {
    const hombro = hacia(cadera, -TRONCO, -p.torso);
    const cruz = [Math.cos(p.torso * RAD), Math.sin(p.torso * RAD)] as const;
    const hA: P = [hombro[0] - cruz[0] * 35, hombro[1] - cruz[1] * 35];
    const hF: P = [hombro[0] + cruz[0] * 33, hombro[1] + cruz[1] * 33];
    const cA = hacia(hA, BRAZO, p.atras[0]);
    const cF = hacia(hF, BRAZO, p.frente[0]);
    const pA: P = [cadera[0] - 13, cadera[1]];
    const pF: P = [cadera[0] + 13, cadera[1]];
    const rA = hacia(pA, MUSLO, p.piernaA[0]);
    const rF = hacia(pF, MUSLO, p.piernaF[0]);
    return {
      cadera, hombro, hA, hF, cA, cF, pA, pF, rA, rF,
      manoA: hacia(cA, ANTEBRAZO, p.atras[0] + p.atras[1]),
      manoF: hacia(cF, ANTEBRAZO, p.frente[0] + p.frente[1]),
      pieA: hacia(rA, PANTORRILLA, p.piernaA[0] - p.piernaA[1]),
      pieF: hacia(rF, PANTORRILLA, p.piernaF[0] - p.piernaF[1]),
      cabeza: hacia(hombro, -60, -(p.torso + p.cabeza)),
    };
  };
  const suelto = armar([0, 0]);
  return armar([0, -10 - Math.max(suelto.pieA[1], suelto.pieF[1]) - aire]);
}

/** Por decisión del dueño van sin ojos ni boca (`signos`). `VIDEO_CARAS=ojos` recupera la cara dibujada. En `signos`, la cabeza va limpia y el ánimo se lee en marcas de historieta (gota de sudor, rayas de susto, nubarrón). */
const estiloDeCara = (): 'ojos' | 'signos' => (process.env.VIDEO_CARAS === 'ojos' ? 'ojos' : 'signos');

/** El ánimo sin ojos ni boca. Origen en el centro de la cabeza, de 32 de radio. */
function signos(l: Lapiz, cara: Cara): string {
  const t = l.t;
  const late = 1 + Math.max(0, Math.sin(t * 9)) * 0.14;
  const rayo = (g: number, a: number, b: number, grosor = 7, color = TINTA) => { const [s, c] = [Math.sin(g * RAD), -Math.cos(g * RAD)]; return l.linea([[s * a, c * a], [s * b, c * b]], grosor, color); };
  const gota = (x: number, y: number, k: number) => en(x, y, l.forma([[0, -17], [9, 2], [6, 12], [-6, 12], [-9, 2]], '#8FB6C4', { suave: true, grosor: 4, corrida: 1 }), { escala: k });
  switch (cara) {
    case 'ebria': {
      // Mejillas y nariz rojas, y un remolino de mareo encima.
      const espiral = Array.from({ length: 15 }, (_, i): P => { const a = i * 0.95 + t * 5; return [Math.cos(a) * i * 1.75, Math.sin(a) * i * 1.15]; });
      return `<circle cx="-12" cy="9" r="9" fill="${TERRACOTA}" opacity="0.8"/><circle cx="21" cy="9" r="8" fill="${TERRACOTA}" opacity="0.8"/><circle cx="6" cy="2" r="6.5" fill="${TERRACOTA}"/>` + en(4, -63, l.linea(espiral, 6, TINTA, true));
    }
    case 'asustada': {
      // Rayas de sobresalto y sudor que salta.
      const f = (t * 1.5) % 1;
      return en(0, 0, [-88, -62, -36, -10].map((g) => rayo(g, 52, g === -10 ? 66 : 74, 8)).join('') + en(54, -46, l.forma([[-8, -26], [8, -26], [4, 6], [-4, 6]], TERRACOTA, { grosor: 4, corrida: 0 }) + l.circulo(0, 18, 6, TERRACOTA, { grosor: 4, corrida: 0 })), { escala: late }) + gota(-46 - f * 12, -2 + f * 26, 1 - f * 0.4) + gota(47 + f * 12, 6 + f * 26, 1 - f * 0.4);
    }
    case 'enojada':
      // La venita de coraje y dos bufidos.
      return en(35, -48, [0, 90, 180, 270].map((g) => en(0, 0, l.linea([[5, -18], [6, -6], [18, -5]], 6, TERRACOTA, true), { giro: g })).join(''), { escala: late }) + [-1, 1].map((d) => { const f = (t * 1.3 + (d + 1) / 4) % 1; return `<g opacity="${(1 - f).toFixed(2)}">${l.circulo(d * (42 + f * 16), 2 - f * 20, 6 + f * 6, HUESO, { grosor: 4, corrida: 0 })}</g>`; }).join('');
    case 'contenta':
      // Rayitas de alegría que laten.
      return en(0, 0, [-50, -25, 0, 25, 50].map((g) => rayo(g, 56, g % 50 ? 68 : 75, 6, OCRE)).join(''), { escala: late });
    case 'triste':
      // Garabato de nubarrón y una gota.
      return l.linea(Array.from({ length: 19 }, (_, i): P => [-30 + i * 3.4 + Math.sin(i * 2.1 + Math.floor(t * 5)) * 9, -55 + Math.cos(i * 2.1) * 9]), 5, TINTA, true) + gota(41, -10 + ((t * 0.8) % 1) * 24, 0.9);
    default:
      return '';
  }
}

function rostro(l: Lapiz, cara: Cara): string {
  const ojo = (x: number, y = -3, r = 4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${TINTA}"/>`;
  switch (cara) {
    case 'ebria':
      // Párpados caídos, nariz y mejillas rojas, boca ladeada.
      return (
        `<circle cx="-8" cy="9" r="8" fill="${TERRACOTA}" opacity="0.75"/><circle cx="25" cy="8" r="6" fill="${TERRACOTA}" opacity="0.75"/>` +
        l.linea([[-6, -3], [5, -1]], 5) + l.linea([[13, -1], [24, -4]], 5) +
        `<circle cx="10" cy="4" r="5.5" fill="${TERRACOTA}"/>` +
        l.linea([[0, 17], [8, 21], [19, 14]], 4, TINTA, true)
      );
    case 'asustada':
      return `<circle cx="1" cy="-5" r="7" fill="${HUESO}"/><circle cx="19" cy="-5" r="7" fill="${HUESO}"/>` + ojo(2, -5, 3.5) + ojo(20, -5, 3.5) + `<ellipse cx="11" cy="15" rx="5.5" ry="7.5" fill="${TINTA}"/>`;
    case 'enojada':
      return l.linea([[-6, -13], [7, -7]], 5) + l.linea([[25, -13], [14, -7]], 5) + ojo(2) + ojo(19) + l.linea([[3, 17], [11, 12], [20, 16]], 4.5, TINTA, true);
    case 'contenta':
      return l.linea([[-4, -2], [1, -8], [6, -2]], 4, TINTA, true) + l.linea([[14, -2], [19, -8], [24, -2]], 4, TINTA, true) + l.linea([[0, 9], [10, 18], [21, 9]], 4.5, TINTA, true);
    case 'triste':
      return l.linea([[-6, -8], [5, -13]], 4) + l.linea([[15, -13], [25, -8]], 4) + ojo(2) + ojo(19) + l.linea([[4, 17], [11, 12], [19, 17]], 4, TINTA, true);
    default:
      return ojo(2) + ojo(19) + l.linea([[5, 13], [17, 12]], 4);
  }
}

function cabeza(l: Lapiz, v: Traje): string {
  const sinOjos = estiloDeCara() === 'signos';
  const pelo = v.pelo === 'cano' ? '#B9B2A6' : '#38322E';
  const detras =
    v.pelo === 'largo'
      ? l.forma([[-36, -20], [-42, 30], [-26, 44], [-10, 20], [20, -26], [-8, -40]], pelo, { suave: true, grosor: 3, corrida: 0 })
      : v.pelo === 'trenza'
        ? l.linea([[-26, 2], [-40, 34], [-34, 78]], 15, pelo, true) + l.linea([[-42, 70], [-28, 74]], 7, TERRACOTA)
        : '';
  const cubre = v.capucha
    ? // Capucha: solo se ven los ojos, no es nadie en particular.
      l.forma([[-40, 34], [-44, -14], [-24, -44], [10, -46], [34, -24], [30, -12], [-2, -14], [-8, 10], [30, 14], [24, 36]], v.capucha, { suave: true, grosor: 5, corrida: 2 })
    : v.casco
      ? l.forma([[-40, -10], [-34, -38], [-6, -52], [24, -42], [36, -12], [48, -8], [-44, -6]], v.casco, { grosor: 5, corrida: 2 })
      : v.gorra
        ? l.forma([[-36, -14], [-42, -40], [-8, -50], [32, -42], [32, -16]], v.gorra, { grosor: 5, corrida: 2 }) + l.linea([[26, -14], [54, -9]], 9) + `<circle cx="14" cy="-30" r="5" fill="${OCRE}"/>`
        : v.sombrero
          ? l.forma([[-58, -14], [58, -14], [34, -26], [28, -62], [-28, -62], [-34, -26]], HUESO, { grosor: 5, corrida: 2 }) + l.linea([[-32, -27], [32, -27]], 8)
          : l.forma([[-34, 6], [-37, -24], [-8, -41], [26, -33], [35, -10], [12, -17], [-18, -14]], pelo, { suave: true, grosor: 3, corrida: 0 });
  return detras + l.circulo(0, 0, 32, v.piel ?? '#C58A62') + (sinOjos ? '' : rostro(l, v.cara ?? 'tranquila')) + cubre + (sinOjos ? signos(l, v.cara ?? 'tranquila') : '');
}

/** El muñequito vestido y en su pose. Origen en el suelo, entre los pies. */
export function muneco(l: Lapiz, pose: Pose, v: Traje, aire = 0): string {
  const j = esqueleto(pose, aire);
  const manga = v.bata ? HUESO : v.ropa;
  const pantalon = v.pantalon ?? '#7D8C93';
  // Tela con borde de tinta: el mismo trazo, grueso por debajo y de color encima.
  const tubo = (pts: readonly P[], ancho: number, color: string) => l.linea(pts, ancho, TINTA) + l.linea(pts, ancho - 9, color);
  const zapato = ([x, y]: P) => l.linea([[x - 5, y], [x + 16, y + 1]], 25, TINTA) + l.linea([[x - 5, y], [x + 16, y + 1]], 14, '#A07048');
  const mano = ([x, y]: P) => l.circulo(x, y, 10, v.piel ?? '#C58A62', { grosor: 4, corrida: 0 });
  const brazo = (h: P, c: P, m: P) => tubo([h, c, m], 23, manga) + mano(m);
  const lleva = (svg: string | undefined, m: P, giro: number) => (svg ? en(m[0], m[1], svg, { giro }) : '');
  const torso =
    l.forma([[-40, 8], [-46, -96], [-24, -128], [24, -128], [46, -96], [40, 8]], v.bata ? HUESO : v.ropa, { grosor: 6 }) +
    (v.chaleco ? l.linea([[-42, -64], [42, -64]], 11, '#F3D27A') + l.linea([[-41, -32], [41, -32]], 11, '#F3D27A') : '') +
    (v.bata ? l.linea([[2, -126], [2, 6]], 4) + l.linea([[-14, -126], [2, -92], [18, -126]], 5) : v.chaleco || v.capucha ? '' : l.linea([[-13, -127], [0, -114], [13, -127]], 5));
  const faldaAbajo = Math.min(-16, Math.max(j.rA[1], j.rF[1]) + 26);
  const falda = v.falda
    ? l.forma([[j.cadera[0] - 38, j.cadera[1] - 4], [j.cadera[0] + 38, j.cadera[1] - 4], [Math.max(j.rF[0], j.rA[0]) + 44, faldaAbajo], [Math.min(j.rA[0], j.rF[0]) - 44, faldaAbajo]], v.falda, { grosor: 6 }) +
      l.linea([[Math.min(j.rA[0], j.rF[0]) - 38, faldaAbajo - 14], [Math.max(j.rF[0], j.rA[0]) + 38, faldaAbajo - 14]], 8, HUESO)
    : v.bata
      ? l.forma([[j.cadera[0] - 41, j.cadera[1] - 6], [j.cadera[0] + 41, j.cadera[1] - 6], [j.cadera[0] + 46, j.cadera[1] + 46], [j.cadera[0] - 46, j.cadera[1] + 46]], HUESO, { grosor: 5 })
      : '';
  const atras = lleva(v.enAtras, j.manoA, v.giroAtras ?? 0) + brazo(j.hA, j.cA, j.manoA);
  return (
    (v.esposas ? '' : atras) +
    tubo([j.pA, j.rA, j.pieA], 27, pantalon) + zapato(j.pieA) +
    tubo([j.pF, j.rF, j.pieF], 27, pantalon) + zapato(j.pieF) +
    falda +
    en(j.cadera[0], j.cadera[1], torso, { giro: pose.torso }) +
    en(j.cabeza[0], j.cabeza[1], cabeza(l, v), { giro: pose.torso + pose.cabeza }) +
    (v.esposas ? brazo(j.hA, j.cA, j.manoA) : '') +
    lleva(v.enFrente, j.manoF, v.giroFrente ?? 0) +
    brazo(j.hF, j.cF, j.manoF) +
    (v.esposas ? l.linea([[j.manoA[0] - 4, j.manoA[1]], [j.manoF[0] + 4, j.manoF[1]]], 9, '#8E969A') : '')
  );
}

export const DE_PIE: Pose = { torso: 0, cabeza: 0, atras: [-14, 12], frente: [12, 14], piernaA: [-9, 0], piernaF: [9, 0] };

export const con = (p: Partial<Pose>, base: Pose = DE_PIE): Pose => ({ ...base, ...p });

export function mezclar(a: Pose, b: Pose, f: number): Pose {
  const m = (x: number, y: number) => x + (y - x) * f;
  const par = (x: readonly [number, number], y: readonly [number, number]) => [m(x[0], y[0]), m(x[1], y[1])] as const;
  return {
    torso: m(a.torso, b.torso), cabeza: m(a.cabeza, b.cabeza),
    atras: par(a.atras, b.atras), frente: par(a.frente, b.frente),
    piernaA: par(a.piernaA, b.piernaA), piernaF: par(a.piernaF, b.piernaF),
  };
}

/** Poses clave con su segundo. El tronco manda y brazos y cabeza llegan un instante después, como en la animación a mano. */
export function gesto(t: number, claves: ReadonlyArray<readonly [number, Pose]>): Pose {
  const en1 = (s: number): Pose => {
    let i = claves.length - 1;
    while (i > 0 && claves[i]![0] > s) i--;
    const sig = claves[i + 1];
    if (!sig || s <= claves[i]![0]) return claves[i]![1];
    return mezclar(claves[i]![1], sig[1], suaviza((s - claves[i]![0]) / (sig[0] - claves[i]![0])));
  };
  const cuerpo = en1(t);
  const tarde = en1(t - 0.07);
  return { ...cuerpo, cabeza: tarde.cabeza, atras: tarde.atras, frente: tarde.frente };
}

/** Un paso completo por cada vuelta de `fase`. `brio` 1 camina; 1.7 corre. */
export function paso(fase: number, brio = 1): Pose {
  const s = Math.sin(fase * Math.PI * 2);
  const c = Math.cos(fase * Math.PI * 2);
  const corre = entre((brio - 1) / 0.7);
  const abre = 25 * brio;
  return {
    torso: 3 + corre * 15, cabeza: -corre * 9,
    atras: [abre * s, 14 + corre * 74], frente: [-abre * s, 14 + corre * 74],
    piernaA: [-abre * s, 6 + Math.max(0, -c) * (30 + corre * 50)],
    piernaF: [abre * s, 6 + Math.max(0, c) * (30 + corre * 50)],
  };
}

/** Camina de un punto a otro sin que los pies patinen: el paso sale de la distancia recorrida. */
export function camina(o: { de: number; a: number; desde?: number; dura: number; t: number; escala?: number; brio?: number; llega?: Pose }): { x: number; pose: Pose; anda: boolean } {
  const f = entre((o.t - (o.desde ?? 0)) / o.dura);
  // Arranca y frena, pero en medio va parejo.
  const g = 0.7 * f + 0.3 * suaviza(f);
  const x = o.de + (o.a - o.de) * g;
  const zancada = 4 * 102 * Math.sin(25 * (o.brio ?? 1) * RAD) * (o.escala ?? 1);
  const andando = paso(Math.abs(x - o.de) / zancada, o.brio);
  if (f <= 0) return { x, pose: andando, anda: false };
  return { x, pose: o.llega ? mezclar(andando, o.llega, suaviza((f - 0.86) / 0.14)) : andando, anda: f < 1 };
}

/** Respira y se balancea apenas: nadie queda de piedra. */
export const vivo = (p: Pose, t: number, fase = 0): Pose => ({
  ...p,
  torso: p.torso + Math.sin(t * 2.1 + fase) * 1.3,
  cabeza: p.cabeza + Math.sin(t * 1.3 + fase * 2) * 3,
  atras: [p.atras[0] + Math.sin(t * 2.1 + fase) * 2.5, p.atras[1]],
  frente: [p.frente[0] - Math.sin(t * 2.1 + fase) * 2.5, p.frente[1]],
});

// ---------------------------------------------------------------------------------------------------------------------
// Lo que llevan en la mano.
export const botella = (l: Lapiz, lleno = 1): string =>
  l.forma([[-13, 34], [-13, -16], [-5, -34], [-5, -56], [5, -56], [5, -34], [13, -16], [13, 34]], '#6F8F5E', { grosor: 5, corrida: 2 }) +
  (lleno > 0 ? `<rect x="-9" y="${(30 - 44 * lleno).toFixed(0)}" width="18" height="${(44 * lleno).toFixed(0)}" fill="#3F5A35" opacity="0.6"/>` : '') +
  l.caja(-12, -8, 24, 24, HUESO, { grosor: 3, corrida: 0 }) +
  l.linea([[-6, -58], [6, -58]], 7);

export const telefono = (l: Lapiz): string => l.caja(-13, -26, 26, 46, '#38322E', { corrida: 0, grosor: 4 });

export const cartera = (l: Lapiz, color = OCRE): string =>
  l.linea([[-24, 22], [-14, -4], [14, -4], [24, 22]], 7, TINTA, true) + l.forma([[-40, 22], [40, 22], [46, 82], [-46, 82]], color, { grosor: 6 }) + l.linea([[-40, 44], [40, 44]], 5);

/** Compatibilidad con las escenas de siempre: la misma figura, ahora con articulaciones y cara. */
export function persona(l: Lapiz, ropa: string, o: { paso?: number; brazo?: 'abajo' | 'telefono' | 'alto'; sombrero?: boolean; chaleco?: boolean } = {}): string {
  const base = o.paso === undefined ? DE_PIE : paso(o.paso);
  const pose = o.brazo === 'telefono' ? con({ frente: [34, 128] }, base) : o.brazo === 'alto' ? con({ frente: [138, 26] }, base) : base;
  return muneco(l, pose, { ropa, sombrero: o.sombrero, chaleco: o.chaleco, ...(o.brazo === 'telefono' ? { enFrente: telefono(l), giroFrente: 12 } : {}) });
}
