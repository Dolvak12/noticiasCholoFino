import { HUESO, Lapiz, OCRE, PIZARRA, SALVIA, SUELO, TERRACOTA, TINTA, azar, en, entre, frena, suaviza, type P } from './lapiz.js';
import { DE_PIE, botella, camina, cartera, con, esqueleto, gesto, mezclar, muneco, paso, telefono, vivo, type Pose, type Traje } from './muneco.js';
import { auto, cono, patrulla } from './objetos.js';

/**
 * Lo que hacen los muñequitos: cada acto es una escena corta en la que se ve lo que cuenta la frase.
 * Solo salen si la nota lo dice (ver `actoDe`); nunca se dibujan armas, sangre ni víctimas mortales.
 */
export type Acto =
  | 'ebrio' | 'alcotest' | 'detenido' | 'asalto' | 'asalto-intento' | 'asalto-susto' | 'asalto-frustrado' | 'pelea' | 'persecucion' | 'decomiso' | 'llamada-falsa'
  | 'rescate' | 'busqueda' | 'protesta' | 'vocero' | 'firma' | 'premio' | 'venta' | 'consulta-medica' | 'aula' | 'baile'
  | 'barrido' | 'fila' | 'mascota' | 'mascota-rescatada' | 'siembra' | 'cuadrilla' | 'cruce-peatonal';

export type OpcionesActo = { t: number; duracion: number; colorVehiculo: string; conductor?: boolean };

const Y = SUELO + 78;
const K = 1.52;
const pone = (x: number, svg: string, o: { espejo?: boolean; y?: number; k?: number } = {}) => en(x, o.y ?? Y, svg, { escala: o.k ?? K, ...(o.espejo ? { espejo: true } : {}) });
/** De la palma del muñequito al lienzo. */
const palma = (x: number, m: P, o: { espejo?: boolean; y?: number; k?: number } = {}): P => [x + m[0] * (o.k ?? K) * (o.espejo ? -1 : 1), (o.y ?? Y) + m[1] * (o.k ?? K)];

const POLICIA: Traje = { ropa: PIZARRA, gorra: PIZARRA, chaleco: true };
const ASALTANTE: Traje = { ropa: '#3B3835', capucha: '#3B3835', cara: 'enojada' };

const rayitas = (l: Lapiz, x: number, y: number, r: number, desde: number, hasta: number, n = 5, color = TINTA) =>
  Array.from({ length: n }, (_, i) => {
    const a = ((desde + ((hasta - desde) * i) / Math.max(1, n - 1)) * Math.PI) / 180;
    return l.linea([[x + Math.cos(a) * r, y + Math.sin(a) * r], [x + Math.cos(a) * (r + 34), y + Math.sin(a) * (r + 34)]], 8, color);
  }).join('');

const polvo = (l: Lapiz, x: number, y: number, f: number) =>
  f <= 0 || f >= 1 ? '' : [0, 1, 2].map((i) => `<g opacity="${(0.8 * (1 - f)).toFixed(2)}">${l.circulo(x - 30 - i * 34 - f * 40, y - 14 - i * 8 - f * 26, 15 + i * 5 + f * 10, '#E3D3B4', { grosor: 4 })}</g>`).join('');

/** Globo de conversación sin letras: el gesto se entiende y no se inventa lo que alguien dijo. */
const globo = (l: Lapiz, x: number, y: number, f: number, dentro: string, haciaIzq = false) => {
  if (f <= 0) return '';
  const s = haciaIzq ? -1 : 1;
  return en(x, y, l.forma([[-92, -62], [92, -62], [98, 34], [10 * s, 40], [-34 * s, 78], [-26 * s, 40], [-98, 34]], HUESO, { suave: false, grosor: 7 }) + dentro, { escala: frena(f) });
};

const papelito = (l: Lapiz, w = 60, h = 78) => l.caja(-w / 2, -h, w, h, HUESO, { grosor: 5, corrida: 3 }) + [0.28, 0.48, 0.68].map((p) => l.linea([[-w * 0.3, -h + h * p], [w * 0.3, -h + h * p]], 4)).join('');

type Dibujo = (l: Lapiz, o: OpcionesActo) => string;

/** Va de lado a lado, se cruza de pies, da un trago y casi se cae. */
const ebrio: Dibujo = (l, { t, colorVehiculo, conductor }) => {
  const deriva = Math.sin(t * 1.15) * 74 + Math.sin(t * 2.7 + 1) * 20;
  const llega = camina({ de: -120, a: 470, dura: 1.5, t, escala: K });
  const x = llega.x + deriva * entre(t / 1.5) * 0.7;
  const vaiven = Math.sin(t * 2.3);
  const base = paso(llega.anda ? llega.x / 330 : (deriva + Math.sin(t * 1.9) * 30) / 210);
  // Cada tres segundos y medio, un trago.
  const ciclo = (t + 1.6) % 3.6;
  const trago = suaviza((ciclo - 0.7) / 0.45) * (1 - suaviza((ciclo - 1.9) / 0.4));
  const tambaleo: Pose = {
    ...base,
    torso: vaiven * 15 + 3, cabeza: Math.sin(t * 2.3 - 0.7) * 17 + 6,
    atras: [-62 + Math.sin(t * 3.1) * 30, -24 + Math.sin(t * 2.1) * 18], frente: [58 + vaiven * 16, 46],
    piernaA: [base.piernaA[0] * 0.9 - 6 - vaiven * 8, base.piernaA[1] + 6], piernaF: [base.piernaF[0] * 0.9 + 8 - vaiven * 8, base.piernaF[1] + 6],
  };
  const pose = mezclar(tambaleo, { ...tambaleo, torso: -9, cabeza: -16, frente: [62, 106] }, trago);
  const j = esqueleto(pose);
  const gotas = [0, 1, 2].map((i) => {
    const f = (t * 1.5 + i / 3) % 1;
    const m = palma(x, j.manoF);
    return trago < 0.2 ? `<ellipse cx="${(m[0] + 18 + f * 34 + i * 7).toFixed(0)}" cy="${(m[1] - 62 + f * f * 210).toFixed(0)}" rx="5" ry="9" fill="#6F8F5E" opacity="${(1 - f).toFixed(2)}"/>` : '';
  }).join('');
  const c = palma(x, j.cabeza);
  const burbujas = [0, 1, 2].map((i) => {
    const f = (t * 0.55 + i / 3) % 1;
    return `<g opacity="${Math.min(1, (1 - f) * 1.8).toFixed(2)}">${l.circulo(c[0] - 66 - i * 10 + Math.sin(t * 3 + i * 2) * 14, c[1] - 20 - f * 130, 8 + i * 3 + f * 9, HUESO, { grosor: 4 })}</g>`;
  }).join('');
  const vueltas = [0, 1, 2].map((i) => {
    const a = t * 3.4 + (i * Math.PI * 2) / 3;
    const [ex, ey] = [c[0] + Math.cos(a) * 74, c[1] - 74 + Math.sin(a) * 17];
    return l.linea([[ex - 11, ey], [ex + 11, ey]], 6, TERRACOTA) + l.linea([[ex, ey - 11], [ex, ey + 11]], 6, TERRACOTA);
  }).join('');
  return (
    (conductor ? en(800, SUELO + 6, auto(l, colorVehiculo, 0, { alto: true }), { escala: 1.02, espejo: true }) : '') +
    pone(x, muneco(l, pose, { ropa: TERRACOTA, cara: 'ebria', enFrente: botella(l, Math.max(0.2, 0.9 - t * 0.09)), giroFrente: -trago * 128 + (1 - trago) * (vaiven * 24 + 10) })) +
    gotas + burbujas + vueltas
  );
};

/** El agente acerca el equipo, el conductor sopla y la aguja sube. */
const alcotest: Dibujo = (l, { t }) => {
  const a = camina({ de: -260, a: 176, dura: 1, t, escala: K, llega: con({ frente: [66, 26] }) });
  const poseA = a.anda ? a.pose : vivo(gesto(t, [[1, con({ frente: [66, 26] })], [1.5, con({ torso: 4, frente: [104, 16] })]]), t);
  const vaiven = Math.sin(t * 2.2);
  const sopla = suaviza((t - 1.4) / 0.35);
  const poseB: Pose = con({ torso: 4 + vaiven * 7 * (1 - sopla * 0.6), cabeza: 5 + Math.sin(t * 2.2 - 0.6) * 9 * (1 - sopla * 0.8), atras: [-26 + vaiven * 14, 18], frente: [14 - vaiven * 12, 24], piernaA: [-13 - vaiven * 4, 6], piernaF: [13 - vaiven * 4, 9] });
  const m = palma(a.x, esqueleto(poseA).manoF);
  const nivel = entre((t - 1.7) / 1);
  const alto = nivel > 0.6;
  const aparato = l.caja(-22, -44, 44, 72, '#38322E', { grosor: 5, corrida: 2 }) + l.caja(-13, -34, 26, 20, alto ? '#E08A6B' : '#BFCBA4', { grosor: 3, corrida: 0 }) + l.linea([[22, -34], [46, -38]], 9, HUESO);
  const f = frena((t - 0.9) / 0.5);
  return (
    pone(524 + vaiven * 6, muneco(l, poseB, { ropa: TERRACOTA, cara: 'ebria' }), { espejo: true }) +
    pone(a.x, muneco(l, poseA, POLICIA)) +
    en(m[0] + 8, m[1] - 4, aparato, { escala: 1.15 }) +
    (sopla > 0 ? [0, 1, 2].map((i) => { const g = (t * 1.7 + i / 3) % 1; return `<path d="M${(m[0] + 96 - g * 36).toFixed(0)} ${(m[1] - 58 + i * 13).toFixed(0)}q-12 -8 -24 0" fill="none" stroke="${TINTA}" stroke-width="5" stroke-linecap="round" opacity="${(sopla * (1 - g)).toFixed(2)}"/>`; }).join('') : '') +
    // El mismo equipo visto de cerca: la aguja llega al rojo.
    (f > 0
      ? en(856, 1050 + (1 - f) * 260,
          l.forma([[-146, 0], [-152, -420], [-120, -452], [120, -452], [152, -420], [146, 0]], '#38322E', { grosor: 9 }) +
          l.caja(-116, -414, 232, 214, alto ? '#F1C4AE' : HUESO, { grosor: 6, corrida: 0 }) +
          l.linea([[-84, -238], [-76, -290], [-48, -328]], 24, SALVIA, true) + l.linea([[-34, -338], [0, -346], [34, -338]], 24, OCRE, true) + l.linea([[48, -328], [76, -290], [84, -238]], 24, TERRACOTA, true) +
          en(0, -232, l.linea([[0, 0], [0, -82]], 11), { giro: -72 + 136 * suaviza(nivel) + (nivel >= 1 ? Math.sin(t * 17) * 4 : 0) }) + l.circulo(0, -232, 15, TINTA, { corrida: 0 }) +
          [-70, 0, 70].map((x, i) => l.circulo(x, -128, 25, i === 2 && alto && Math.floor(t * 5) % 2 ? '#D64B30' : ['#8C9C78', OCRE, '#7A3524'][i]!, { grosor: 6, corrida: 0 })).join('') +
          l.linea([[-70, -58], [70, -58]], 11, '#8E969A') +
          (alto ? rayitas(l, 0, -452, 26, -150, -30, 5, TERRACOTA) : ''), { giro: 4 })
      : '')
  );
};

/** Dos agentes lo llevan con las manos atrás hasta la patrulla. */
const detenido: Dibujo = (l, { t, duracion }) => {
  const dura = Math.max(2.2, Math.min(4.6, duracion - 0.5));
  const uno = camina({ de: 230, a: 500, dura, t, escala: K, brio: 0.85, llega: DE_PIE });
  const p = uno.anda ? uno.pose : vivo(DE_PIE, t);
  const agente = con({ frente: [70, 26] }, p);
  return (
    en(868, SUELO + 2, patrulla(l, 0, t), { escala: 0.98 }) +
    pone(uno.x, muneco(l, con({ torso: 9, cabeza: 17, atras: [-26, 24], frente: [-34, -2] }, p), { ropa: TERRACOTA, cara: 'triste', esposas: true })) +
    pone(uno.x - 190, muneco(l, agente, POLICIA))
  );
};

/** El encapuchado tira de la cartera. En un intento, la víctima no la suelta y él sale corriendo; si no, se la lleva. */
const tiron = (consumado: boolean): Dibujo => (l, { t }) => {
  const S = 1.05;
  const FIN = 2.25;
  const FUGA = 2.55;
  const llega = camina({ de: -190, a: 352, dura: S, t, escala: K, brio: 1.55 });
  const jala = t > S && t < FIN ? Math.sin((t - S) * 11) : 0;
  const huye = t > FUGA;
  const fuga = (t - FUGA) * 620;
  const poseLadron: Pose = t < S ? llega.pose : huye ? paso(fuga / 470, 1.7) : gesto(t, [[S, con({ torso: 16, frente: [84, 6], atras: [64, 14] })], [S + 0.2, con({ torso: -16, cabeza: 8, frente: [88, 4], atras: [80, 6], piernaA: [-30, 6], piernaF: [24, 12] })], [FIN, con({ torso: -22, cabeza: 10, frente: [88, 4], atras: [80, 6], piernaA: [-34, 6], piernaF: [26, 14] })]]);
  const xL = huye ? 352 - fuga : llega.x - jala * 14;
  const poseV: Pose =
    t < S ? vivo(con({ frente: [30, 30] }), t)
    : t < FIN ? con({ torso: -10 - jala * 5, cabeza: -5, frente: [80, 6], atras: [70, 12], piernaA: [-26, 6], piernaF: [24, 16] })
    : consumado ? gesto(t, [[FIN, con({ torso: 14, frente: [104, 6], atras: [80, 8] })], [FIN + 0.5, con({ torso: 4, frente: [140, 20], atras: [-138, -24] })], [FIN + 1.1, con({ torso: 9, frente: [98, 4], atras: [-30, 20] })]])
    : gesto(t, [[FIN, con({ torso: -16, frente: [70, 40] })], [FIN + 0.5, con({ torso: -3, frente: [34, 100], atras: [22, 84] })]]);
  const xV = 742 + jala * 12;
  const enJuego = t >= S && t < FIN;
  const manoL = palma(xL, esqueleto(poseLadron).manoF, { espejo: huye });
  const manoV = palma(xV, esqueleto(poseV).manoF, { espejo: true });
  const bolso = enJuego ? ([(manoL[0] + manoV[0]) / 2, (manoL[1] + manoV[1]) / 2 - 10] as const) : consumado && t >= FIN ? manoL : manoV;
  return (
    pone(xV, muneco(l, poseV, { ropa: SALVIA, pelo: 'largo', cara: t < S * 0.8 ? 'tranquila' : 'asustada' }), { espejo: true }) +
    pone(xL, muneco(l, poseLadron, ASALTANTE), { espejo: huye }) +
    en(bolso[0], bolso[1] - 4, cartera(l), { escala: 1.24, giro: jala * 13 + (huye && consumado ? 24 : 0) }) +
    (enJuego ? rayitas(l, bolso[0], bolso[1] - 24, 74, -150, -30, 5, TERRACOTA) : '') +
    (huye ? polvo(l, xL + 150, Y, entre((t - FUGA) / 0.9)) + rayitas(l, xV - 6, Y - 520, 26, -140, -40, 3) : '')
  );
};

/** Dos encapuchados salen al paso, la víctima levanta las manos y ellos huyen. En un intento, la víctima se queda aliviada; si se consumó, con las manos en la cabeza. No se ve arma ni botín. */
const susto = (consumado: boolean): Dibujo => (l, { t }) => {
  const FUGA = 2.35;
  const fuga = Math.max(0, t - FUGA) * 640;
  const huye = t > FUGA;
  const alza = suaviza((t - 0.85) / 0.25);
  const tiembla = alza >= 1 && !huye ? Math.sin(t * 34) * 3 : 0;
  const baja = suaviza((t - FUGA - 0.5) / 0.5);
  const poseV = mezclar(mezclar(vivo(con({ frente: [18, 24] }), t), con({ torso: -7, cabeza: -4, frente: [150, 16], atras: [-150, -16], piernaA: [-15, 6], piernaF: [15, 8] }), alza), consumado ? con({ torso: 7, cabeza: 8, frente: [152, -128], atras: [-152, 128] }) : con({ frente: [60, 96], atras: [-14, 12] }), baja);
  const malo = (x: number, desde: number, atraso: number) => {
    const c = camina({ de: desde, a: x, desde: atraso, dura: 0.85, t, escala: K, brio: 1.5 });
    const amenaza = con({ torso: 13 + Math.sin(t * 5 + atraso * 9) * 3, frente: [86, 6], atras: [30, 60], piernaA: [-26, 6], piernaF: [22, 16] });
    return pone(huye ? x - fuga : c.x, muneco(l, huye ? paso(fuga / 470 + atraso, 1.7) : c.anda ? c.pose : amenaza, { ...ASALTANTE, cara: huye ? 'asustada' : 'enojada' }), { espejo: huye });
  };
  return (
    pone(760 + tiembla, muneco(l, poseV, { ropa: SALVIA, pelo: 'largo', cara: t < 0.8 ? 'tranquila' : consumado || t < FUGA + 0.7 ? 'asustada' : 'tranquila' }), { espejo: true }) +
    malo(238, -420, 0.12) + malo(424, -200, 0) +
    (alza > 0 && !huye ? rayitas(l, 760, Y - 330, 150, -150, -30, 5, TERRACOTA) : '') +
    (huye ? polvo(l, 560 - fuga, Y, entre((t - FUGA) / 0.8)) : '')
  );
};

/** Dos se empujan y un vecino se mete a separarlos. */
const pelea: Dibujo = (l, { t }) => {
  const empuje = Math.sin(t * 5.2);
  const separa = suaviza((t - 2) / 0.6);
  const A = con({ torso: 11 + empuje * 9 - separa * 18, cabeza: -4, frente: [88 + empuje * 8, 4], atras: [66 - empuje * 26, 22], piernaA: [-28, 6], piernaF: [22, 16] });
  const B = con({ torso: 11 - empuje * 9 - separa * 18, cabeza: -4, frente: [88 - empuje * 8, 4], atras: [66 + empuje * 26, 22], piernaA: [-28, 6], piernaF: [22, 16] });
  const c = camina({ de: 1260, a: 540, desde: 1.2, dura: 1, t, escala: K, brio: 1.4 });
  return (
    pone(388 + empuje * 16 - separa * 130, muneco(l, A, { ropa: TERRACOTA, cara: 'enojada' })) +
    pone(692 + empuje * 16 + separa * 130, muneco(l, B, { ropa: OCRE, cara: 'enojada' }), { espejo: true }) +
    (t > 1.2 ? pone(c.x, muneco(l, c.anda ? c.pose : con({ frente: [92, 0], atras: [-92, 0] }), { ropa: SALVIA, sombrero: true }), { y: Y + 10 }) : '') +
    (t < 2.1 ? rayitas(l, 540, Y - 318, 34, -165, -15, 6, TERRACOTA) + polvo(l, 610, Y, (t * 1.3) % 1) : '')
  );
};

/** Uno corre y la policía va detrás. */
const persecucion: Dibujo = (l, { t }) => {
  const f = t * 1.95;
  const cerca = suaviza(t / 5) * 60;
  const x = 720 + Math.sin(t * 1.4) * 22;
  const linea = (y: number, i: number) => { const d = ((t * 900 + i * 390) % 1500) - 200; return l.linea([[1080 - d, y], [1230 - d, y]], 9, HUESO); };
  return (
    [0, 1, 2].map((i) => linea(SUELO + 118 + i * 34, i)).join('') +
    pone(x, muneco(l, paso(f, 1.75), { ...ASALTANTE, cara: 'asustada' })) +
    pone(x - 440 + cerca, muneco(l, con({ frente: [96, 6] }, paso(f + 0.3, 1.7)), POLICIA)) +
    polvo(l, x - 40, Y, (t * 2.1) % 1) + polvo(l, x - 480 + cerca, Y, (t * 2.1 + 0.5) % 1)
  );
};

/** Mesa con paquetes sellados y un agente que los cuenta. Paquetes sin rostro: no se dibuja qué hay dentro. */
const decomiso: Dibujo = (l, { t }) => {
  const apunta = (Math.floor(t * 1.3) % 3) * 11;
  const agente = vivo(gesto(t, [[0, DE_PIE], [0.6, con({ torso: 5, frente: [58 + apunta, 10] })]]), t);
  return (
    pone(246, muneco(l, agente, POLICIA)) +
    pone(890, muneco(l, vivo(con({ atras: [18, 60], frente: [46, 64] }), t, 2), { ...POLICIA, enFrente: papelito(l) }), { espejo: true }) +
    l.caja(330, 868, 460, 32, '#8A6A4C', { grosor: 7 }) + l.linea([[368, 900], [368, Y]], 17) + l.linea([[752, 900], [752, Y]], 17) +
    [0, 1, 2, 3, 4, 5].map((i) => {
      const f = frena((t - 0.25 - i * 0.16) / 0.35);
      const [x, y] = i < 3 ? [414 + i * 146, 866] : i < 5 ? [487 + (i - 3) * 146, 792] : [560, 718];
      return f > 0 ? en(x, y - (1 - f) * 260, l.caja(-64, -72, 128, 72, '#C9A673', { grosor: 6 }) + l.linea([[-64, -36], [64, -36]], 9, '#EBDCB6') + l.caja(-14, -48, 28, 24, TERRACOTA, { grosor: 4, corrida: 0 })) : '';
    }).join('')
  );
};

/** Alguien contesta el teléfono y al otro lado de la línea hay un desconocido. */
const llamadaFalsa: Dibujo = (l, { t }) => {
  const susto = t > 1.5;
  const f = suaviza((t - 0.3) / 0.5);
  const timbre = Math.sin(t * 44) * (t % 1.4 < 0.5 && t < 1.4 ? 4 : 0);
  return (
    `<g opacity="${f.toFixed(2)}">` + l.forma([[574, 560], [1010, 540], [1030, 1062], [560, 1078]], '#D8CBB2', { grosor: 7 }) + l.linea([[540, 1096], [566, 520]], 9) + '</g>' +
    (f > 0 ? pone(800, muneco(l, vivo(con({ torso: 4, frente: [36, 128], atras: [-20, 60 + Math.sin(t * 6) * 20] }), t, 1), { ...ASALTANTE, enFrente: telefono(l), giroFrente: 12 }), { espejo: true, k: K * 0.94 * frena((t - 0.3) / 0.5) }) : '') +
    pone(278 + timbre, muneco(l, vivo(con({ torso: susto ? -5 : 0, frente: [36, 128], atras: susto ? [-60, -40] : [-14, 12] }), t), { ropa: TERRACOTA, pelo: 'cano', cara: susto ? 'asustada' : 'tranquila', enFrente: telefono(l), giroFrente: 12 })) +
    [0, 1, 2].map((i) => { const g = (t * 1.1 + i / 3) % 1; return `<path d="M${(660 - g * 250).toFixed(0)} ${620 - i * 4}q-20 26 0 52" fill="none" stroke="${TERRACOTA}" stroke-width="8" stroke-linecap="round" opacity="${(f * Math.sin(Math.PI * g)).toFixed(2)}"/>`; }).join('')
  );
};

/** Sube a alguien desde la zanja con una cuerda. */
const rescate: Dibujo = (l, { t }) => {
  const sube = suaviza((t - 0.5) / 2.2);
  const jala = Math.sin(t * 5) * (sube > 0 && sube < 1 ? 1 : 0);
  const R = con({ torso: -13 - jala * 8, frente: [74, 8], atras: [58 + jala * 12, 26], piernaA: [-20, 8], piernaF: [32, 24] });
  const yB = Y + 170 * (1 - sube);
  const B = con({ torso: 3, frente: [152 - sube * 60, 8], atras: [-22, 16], ...(sube < 0.97 ? { piernaA: [-14 + Math.sin(t * 6) * 14, 26], piernaF: [16 - Math.sin(t * 6) * 14, 30] } : {}) } as Partial<Pose>);
  const m1 = palma(352, esqueleto(R).manoF);
  const m2 = palma(724, esqueleto(B).manoF, { espejo: true, y: yB });
  return (
    l.forma([[520, Y + 14], [566, Y - 16], [930, Y - 18], [980, Y + 12], [944, Y + 96], [556, Y + 96]], '#38322E', { grosor: 7, corrida: 0 }) +
    pone(724, muneco(l, B, { ropa: OCRE, cara: sube > 0.9 ? 'contenta' : 'asustada' }), { espejo: true, y: yB }) +
    l.forma([[546, Y + 78], [640, Y + 88], [760, Y + 80], [870, Y + 90], [952, Y + 78], [956, Y + 300], [540, Y + 300]], '#5F6E50', { grosor: 0, corrida: 0 }) + l.linea([[546, Y + 78], [640, Y + 88], [760, Y + 80], [870, Y + 90], [952, Y + 78]], 8) +
    l.linea([m1, [(m1[0] + m2[0]) / 2, (m1[1] + m2[1]) / 2 + 12], m2], 11, '#C9A673', true) +
    pone(352, muneco(l, R, { ropa: '#D9A441', casco: TERRACOTA, chaleco: true })) +
    pone(158, muneco(l, con({ torso: -10 + jala * 5, frente: [72, 12], atras: [60, 22], piernaA: [-22, 8], piernaF: [28, 22] }), { ropa: '#D9A441', casco: TERRACOTA, chaleco: true }), { y: Y - 8 })
  );
};

/** Gente que recorre el lugar con linternas. */
const busqueda: Dibujo = (l, { t }) =>
  [0, 1, 2].map((i) => {
    const c = camina({ de: -420 + i * 280, a: 190 + i * 280, dura: 2.6 + i * 0.25, t, escala: K, brio: 0.8 });
    const luz = 70 + Math.sin(t * 1.5 + i * 1.9) * 15;
    const pose = con({ cabeza: Math.sin(t * 1.5 + i * 1.9) * 9, frente: [luz, 6] }, c.anda ? c.pose : vivo(DE_PIE, t, i));
    const m = palma(c.x, esqueleto(pose).manoF);
    const a = ((luz + 6) * Math.PI) / 180;
    const rayo = (d: number) => `${(m[0] + Math.sin(a + d) * 430).toFixed(0)} ${(m[1] + Math.cos(a + d) * 430).toFixed(0)}`;
    return `<path d="M${m[0].toFixed(0)} ${m[1].toFixed(0)}L${rayo(-0.2)}L${rayo(0.2)}Z" fill="#F0BC3F" opacity="0.34"/>` + pone(c.x, muneco(l, pose, { ropa: [TERRACOTA, SALVIA, OCRE][i]!, chaleco: i === 1, sombrero: i === 2, enFrente: l.caja(-10, -14, 34, 22, '#38322E', { grosor: 4, corrida: 0 }), giroFrente: 90 - luz }), { y: Y + (i % 2) * 14 });
  }).join('');

/** Carteles que suben y bajan y un megáfono al frente. */
const protesta: Dibujo = (l, { t }) => {
  const cartel = (color: string, dibujo: number) =>
    l.linea([[0, 50], [0, -14]], 9, '#8A6A4C') + l.caja(-58, -100, 116, 88, color, { grosor: 6 }) +
    (dibujo === 0 ? l.linea([[-36, -72], [36, -72]], 9) + l.linea([[-36, -44], [14, -44]], 9) : dibujo === 1 ? l.linea([[0, -86], [0, -54]], 13) + l.circulo(0, -32, 7, TINTA, { corrida: 0, grosor: 2 }) : l.linea([[-30, -80], [30, -32]], 13, TERRACOTA) + l.linea([[30, -80], [-30, -32]], 13, TERRACOTA));
  const gente = [
    [120, SALVIA, HUESO, 0], [348, TERRACOTA, '#E8C98F', 1], [576, PIZARRA, HUESO, 2],
  ] as const;
  const voz = 1 + Math.sin(t * 9) * 0.06;
  return (
    gente.map(([x, ropa, fondo, d], i) => {
      const f = Math.sin(t * 5.4 + i * 1.7);
      const c = camina({ de: x - 420, a: x, dura: 1.3 + i * 0.15, t, escala: K });
      const pose = con({ torso: f * 3, frente: [122 + f * 12, 30], atras: [-20 + f * 12, 30] }, c.anda ? c.pose : DE_PIE);
      return pone(c.x, muneco(l, pose, { ropa, pelo: i === 1 ? 'trenza' : 'corto', sombrero: i !== 0, cara: 'enojada', enFrente: cartel(fondo, d), giroFrente: f * 6 }), { y: Y - 18 + (i % 2) * 22, k: K * 0.88 });
    }).join('') +
    pone(944, muneco(l, vivo(con({ torso: 6, frente: [98, 34], atras: [-40, 90] }), t), { ropa: OCRE, cara: 'enojada', enFrente: en(0, -4, l.forma([[-14, -12], [12, -14], [62, -42], [62, 38], [12, 12], [-14, 10]], TERRACOTA, { grosor: 6 }), { escala: voz }) }), { espejo: true, y: Y + 26, k: K * 0.94 }) +
    [0, 1, 2].map((i) => { const g = (t * 1.6 + i / 3) % 1; return `<path d="M${(716 - g * 80).toFixed(0)} ${(662 - g * 26).toFixed(0)}q-22 34 0 68" fill="none" stroke="${TERRACOTA}" stroke-width="8" stroke-linecap="round" opacity="${(1 - g).toFixed(2)}"/>`; }).join('')
  );
};

/** Una vocería: habla con las manos y los micrófonos se acercan. */
const vocero: Dibujo = (l, { t }) => {
  const g = Math.sin(t * 2.7);
  const pose = vivo(con({ torso: 2 + g * 2, cabeza: Math.sin(t * 1.9) * 6, frente: [70 + g * 24, 58 - g * 26], atras: [-34 - g * 18, 74 + g * 18] }), t);
  const micro = (x: number, giro: number, color: string, i: number) => en(x, 1010 - 130 * frena((t - 0.3 - i * 0.18) / 0.45), l.linea([[0, 250], [0, 52]], 42, TINTA) + l.linea([[0, 250], [0, 52]], 30, color) + l.linea([[0, 60], [0, -20]], 17) + l.circulo(0, 34, 23, '#C58A62', { grosor: 6, corrida: 0 }) + l.circulo(0, -40, 27, '#5F6B70', { grosor: 6 }) + l.caja(-22, -16, 44, 24, color, { grosor: 4, corrida: 0 }), { giro });
  return (
    pone(540, muneco(l, pose, { ropa: PIZARRA, pantalon: '#38322E' }), { y: Y - 34 }) +
    l.forma([[384, 838], [696, 838], [666, Y + 40], [414, Y + 40]], '#8A6A4C', { grosor: 8 }) + l.caja(366, 808, 348, 38, '#A9825C', { grosor: 7 }) + l.circulo(540, 942, 40, OCRE, { grosor: 6 }) +
    micro(330, 24, TERRACOTA, 0) + micro(760, -24, SALVIA, 1) + micro(860, -34, OCRE, 2) +
    globo(l, 830, 610, (t - 0.8) / 0.4, [0, 1, 2].map((i) => l.linea([[-54, -34 + i * 24], [-54 + (i === 2 ? 58 : 108) * entre((t - 1 - i * 0.35) / 0.35), -34 + i * 24]], 9)).join(''), false)
  );
};

/** Firman y se dan la mano. */
const firma: Dibujo = (l, { t }) => {
  const mano = suaviza((t - 1.9) / 0.5);
  const sacude = mano >= 1 ? Math.sin(t * 9) * 5 * entre((3.6 - t) / 0.8) : 0;
  const escribe = Math.sin(t * 15) * 4 * (1 - mano);
  const A = mezclar(con({ torso: 13, cabeza: 12, frente: [46 + escribe, 30] }), con({ torso: 6, frente: [84 + sacude, 0] }), mano);
  const B = mezclar(con({ torso: 13, cabeza: 12, frente: [46 - escribe, 30] }), con({ torso: 6, frente: [84 + sacude, 0] }), mano);
  return (
    pone(352, muneco(l, A, { ropa: PIZARRA, cara: mano > 0.5 ? 'contenta' : 'tranquila' })) +
    pone(728, muneco(l, B, { ropa: TERRACOTA, pelo: 'largo', cara: mano > 0.5 ? 'contenta' : 'tranquila' }), { espejo: true }) +
    l.caja(300, 914, 480, 36, '#A9825C', { grosor: 7 }) + l.linea([[340, 950], [340, Y + 6]], 18) + l.linea([[740, 950], [740, Y + 6]], 18) +
    en(540, 912, l.forma([[-112, 0], [-88, -26], [92, -26], [112, 0]], HUESO, { grosor: 5, corrida: 2 }) + l.linea([[-66, -10], [-66 + 60 * entre(t / 1.6), -14]], 5) + l.linea([[14, -10], [14 + 52 * entre((t - 0.3) / 1.5), -14]], 5)) +
    (mano > 0.9 ? rayitas(l, 540, 728, 48, -150, -30, 5, OCRE) : '')
  );
};

/** Recibe la copa y el resto aplaude. */
const premio: Dibujo = (l, { t }) => {
  const alza = suaviza((t - 0.9) / 0.5);
  const salto = alza >= 1 ? Math.abs(Math.sin(t * 5)) * 16 : 0;
  const copa = l.forma([[-34, -92], [34, -92], [26, -44], [9, -28], [9, -8], [24, 0], [-24, 0], [-9, -8], [-9, -28], [-26, -44]], OCRE, { grosor: 6 }) + l.linea([[-33, -84], [-54, -74], [-28, -50]], 6, TINTA, true) + l.linea([[33, -84], [54, -74], [28, -50]], 6, TINTA, true);
  const aplaude = (f: number) => con({ frente: [58, 74 + Math.sin(t * 17 + f) * 9], atras: [52, 66 - Math.sin(t * 17 + f) * 9] });
  return (
    l.caja(390, Y - 60, 300, 72, HUESO, { grosor: 7 }) + l.linea([[540, Y - 44], [540, Y - 4]], 10, TERRACOTA) +
    pone(196, muneco(l, aplaude(0), { ropa: SALVIA, cara: 'contenta', pelo: 'trenza' })) +
    pone(884, muneco(l, aplaude(2), { ropa: PIZARRA, cara: 'contenta' }), { espejo: true }) +
    pone(540, muneco(l, mezclar(con({ frente: [52, 60], atras: [40, 60] }), con({ frente: [132, 24], atras: [-140, -20] }), alza), { ropa: TERRACOTA, cara: 'contenta', enFrente: copa }, salto), { y: Y - 56, k: K * 0.8 }) +
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => { const f = (t * 0.45 + azar(i + 3)) % 1; return t > 1 ? en(90 + i * 100 + Math.sin(t * 2 + i) * 24, 540 + f * 470, `<rect x="-9" y="-5" width="18" height="10" fill="${[TERRACOTA, OCRE, SALVIA, PIZARRA][i % 4]}"/>`, { giro: t * 160 + i * 40 }) : ''; }).join('')
  );
};

/** Puesto de mercado: la vendedora entrega y el cliente paga. */
const venta: Dibujo = (l, { t }) => {
  const c = camina({ de: 1240, a: 822, dura: 1.2, t, escala: K, llega: DE_PIE });
  const da = suaviza((t - 1.4) / 0.4) * (1 - suaviza((t - 3) / 0.4));
  const fruta = (x: number, y: number, color: string, i: number) => l.circulo(x, y, 21 + (i % 2) * 3, color, { grosor: 5 });
  return (
    l.linea([[150, 560], [150, Y]], 15) + l.linea([[700, 560], [700, Y]], 15) +
    pone(390, muneco(l, vivo(con({ torso: da * 8, frente: [40 + da * 44, 50 - da * 44], atras: [-20, 40] }), t), { ropa: HUESO, falda: TERRACOTA, sombrero: true, pelo: 'trenza', cara: 'contenta', ...(da > 0.3 ? { enFrente: l.forma([[-26, 6], [-30, -44], [30, -44], [26, 6]], '#C9A673', { grosor: 5 }) + l.circulo(-6, -50, 13, TERRACOTA, { grosor: 4 }) } : {}) }), { y: Y - 14, k: K * 0.9 }) +
    Array.from({ length: 6 }, (_, i) => l.forma([[116 + i * 104, 540], [220 + i * 104, 540], [220 + i * 104, 594], [168 + i * 104, 618], [116 + i * 104, 594]], i % 2 ? HUESO : TERRACOTA, { grosor: 6, corrida: 2 })).join('') +
    l.caja(130, 912, 590, 150, '#A9825C', { grosor: 7 }) +
    [0, 1, 2].map((k) => l.caja(158 + k * 184, 896, 166, 42, '#C9A673', { grosor: 5 }) + [0, 1, 2, 3].map((i) => fruta(184 + k * 184 + i * 38, 884 - (i % 2) * 12, [TERRACOTA, OCRE, SALVIA][k]!, i)).join('')).join('') +
    pone(c.x, muneco(l, c.anda ? c.pose : vivo(con({ frente: [40 + da * 42, 40 - da * 34] }), t, 1), { ropa: PIZARRA, cara: 'contenta', enAtras: cartera(l, SALVIA) }), { espejo: true })
  );
};

/** Consulta: la doctora escucha el pecho del paciente. */
const consultaMedica: Dibujo = (l, { t }) => {
  const oye = suaviza((t - 0.6) / 0.5);
  const D = vivo(con({ torso: 4 + oye * 8, cabeza: oye * 8, frente: [40 + oye * 44, 44 - oye * 34], atras: [-12, 40] }), t);
  const P0 = con({ torso: -2 + Math.sin(t * 2.4) * 2, atras: [14, 22], frente: [30, 30], piernaA: [80, 82], piernaF: [84, 84] });
  const m = palma(368, esqueleto(D).manoF);
  const cuello = palma(368, esqueleto(D).hombro);
  const late = Math.max(0, Math.sin(t * 6.5)) ** 4;
  return (
    l.caja(600, 936, 330, 44, HUESO, { grosor: 7 }) + l.linea([[640, 980], [640, Y + 6]], 15) + l.linea([[890, 980], [890, Y + 6]], 15) +
    pone(752, muneco(l, P0, { ropa: OCRE, cara: 'tranquila' }), { espejo: true, y: Y - 52 }) +
    pone(368, muneco(l, D, { ropa: HUESO, bata: true, pelo: 'largo', cara: 'contenta' })) +
    l.linea([[cuello[0] - 18, cuello[1] - 8], [cuello[0] + 14, cuello[1] + 84], [m[0], m[1] - 6]], 8, TINTA, true) + l.circulo(m[0] + 16, m[1] - 4, 17, '#8E969A', { grosor: 5 }) +
    en(560, 610, l.forma([[0, 42], [-48, -8], [-42, -44], [-16, -50], [0, -28], [16, -50], [42, -44], [48, -8]], TERRACOTA, { suave: true, grosor: 7 }), { escala: 0.95 + late * 0.2 })
  );
};

/** La profesora pregunta y las manos se levantan. */
const aula: Dibujo = (l, { t }) => {
  const g = Math.sin(t * 2.4);
  return (
    l.caja(110, 540, 470, 240, '#5E7263', { grosor: 9 }) + [0, 1, 2].map((i) => l.linea([[150, 594 + i * 62], [150 + (i === 1 ? 210 : 300) * entre((t - 0.2 - i * 0.45) / 0.5), 594 + i * 62]], 9, HUESO)).join('') +
    pone(704, muneco(l, vivo(con({ frente: [104 + g * 12, 14], atras: [-24, 40] }), t), { ropa: TERRACOTA, pelo: 'largo', cara: 'contenta', enFrente: l.linea([[0, 0], [0, -70]], 8, '#8A6A4C'), giroFrente: 60 }), { espejo: true, y: Y - 74, k: K * 0.9 }) +
    [0, 1, 2].map((i) => {
      const alza = suaviza((t - 1.1 - i * 0.4) / 0.35);
      const x = 230 + i * 310;
      return pone(x, muneco(l, mezclar(con({ frente: [40, 60] }), con({ torso: 3, frente: [168 + Math.sin(t * 7 + i) * 6, 4] }), alza), { ropa: [OCRE, SALVIA, PIZARRA][i]!, cara: alza > 0.5 ? 'contenta' : 'tranquila', pelo: i === 1 ? 'trenza' : 'corto' }), { y: Y + 60, k: K * 0.8 }) + l.caja(x - 104, 1008, 208, 28, '#C9A673', { grosor: 7 }) + l.linea([[x - 84, 1036], [x - 84, 1130]], 13) + l.linea([[x + 84, 1036], [x + 84, 1130]], 13);
    }).join('')
  );
};

/** Parejas que giran y polleras que vuelan. */
const baile: Dibujo = (l, { t }) => {
  const nota = (x: number, i: number) => { const f = (t * 0.6 + i * 0.37) % 1; return `<g opacity="${(1 - f).toFixed(2)}">${en(x + Math.sin(t * 3 + i) * 16, 600 - f * 90, l.linea([[0, 0], [0, -52], [28, -42]], 8) + l.circulo(-10, 2, 13, TINTA, { corrida: 0, grosor: 3 }))}</g>`; };
  return (
    [0, 1, 2, 3].map((i) => {
      const ella = i % 2 === 0;
      const b = Math.sin(t * 6.2 + (ella ? 0 : Math.PI));
      const x = [176, 400, 676, 900][i]! + Math.sin(t * 3.1 + i) * 16;
      const pose = con({ torso: b * 8, cabeza: -b * 7, frente: ella ? [96 + b * 20, 18] : [150 + b * 14, 12], atras: ella ? [-92 + b * 20, -16] : [-40 - b * 20, -60], piernaA: [-16 - Math.max(0, b) * 22, 10 + Math.max(0, b) * 42], piernaF: [16 + Math.max(0, -b) * 22, 10 + Math.max(0, -b) * 42] });
      return pone(x, muneco(l, pose, ella ? { ropa: HUESO, falda: i ? OCRE : TERRACOTA, sombrero: true, pelo: 'trenza', cara: 'contenta' } : { ropa: i === 1 ? SALVIA : PIZARRA, sombrero: true, cara: 'contenta', enFrente: l.forma([[-6, 0], [28, -34], [64, -20], [50, 12], [14, 16]], HUESO, { suave: true, grosor: 5 }), giroFrente: Math.sin(t * 9) * 26 }, Math.abs(b) * 9), { espejo: i % 2 === 1, y: Y + (i % 2) * 14, k: K * 0.95 });
    }).join('') + nota(286, 0) + nota(540, 1) + nota(800, 2)
  );
};

/** Barren y embolsan. */
const barrido: Dibujo = (l, { t }) => {
  const s = Math.sin(t * 5.4);
  const pose = con({ torso: 12 + s * 4, cabeza: 9, frente: [48 + s * 15, 26], atras: [32 + s * 15, 34], piernaA: [-18, 6], piernaF: [16, 10] });
  const x = 270 + Math.min(150, t * 34);
  const m = palma(x, esqueleto(pose).manoF);
  const punta: P = [m[0] + 104 + s * 46, Y - 6];
  const llena = 0.75 + 0.25 * entre(t / 4);
  return (
    l.linea([[m[0] - 40, m[1] - 118], punta], 11, '#8A6A4C') + en(punta[0], punta[1], l.forma([[-14, -46], [14, -46], [46, 8], [-46, 8]], OCRE, { grosor: 6 }) + [-20, 0, 20].map((d) => l.linea([[d * 0.4, -36], [d, 4]], 4)).join(''), { giro: -s * 9 - 14 }) +
    pone(x, muneco(l, pose, { ropa: SALVIA, chaleco: true, gorra: SALVIA })) +
    [0, 1, 2, 3, 4].map((i) => { const f = (t * 0.7 + i * 0.21) % 1; return en(punta[0] + 40 + f * (740 - punta[0]), Y - Math.sin(Math.PI * f) * 46 - 4, i % 2 ? l.caja(-13, -11, 26, 20, HUESO, { grosor: 4, corrida: 1 }) : l.forma([[-14, 0], [0, -13], [15, -2], [3, 9]], '#A86F52', { grosor: 4, corrida: 1 }), { giro: t * 200 + i * 70 }); }).join('') +
    en(868, Y, l.forma([[-78, 0], [-92, -86], [-58, -160], [-18, -184], [18, -184], [58, -160], [92, -86], [78, 0]], '#38322E', { suave: true, grosor: 7 }) + l.linea([[-24, -188], [0, -214], [24, -188]], 11), { escala: llena * 1.2 })
  );
};

/** La fila avanza hacia la ventanilla. */
const fila: Dibujo = (l, { t }) => {
  const ropas = [TERRACOTA, SALVIA, OCRE, PIZARRA];
  const turno = Math.floor(t / 1.7);
  const f = suaviza(((t % 1.7) - 0.9) / 0.7);
  return (
    l.caja(826, 560, 300, 540, '#E3D3B4', { grosor: 8 }) + l.caja(858, 640, 190, 178, '#DCE3DC', { grosor: 7 }) + l.caja(838, 818, 240, 26, '#A9825C', { grosor: 6 }) +
    en(962, 816, en(0, 0, l.circulo(0, -92, 46, '#C58A62') + l.forma([[-60, 0], [-52, -42], [52, -42], [60, 0]], PIZARRA, { grosor: 6 }) + `<circle cx="-22" cy="-94" r="6" fill="${TINTA}"/><circle cx="2" cy="-94" r="6" fill="${TINTA}"/>` + l.linea([[-18, -68], [0, -68]], 5))) +
    [3, 2, 1, 0].map((i) => {
      const n = (i + turno) % 4;
      const x = 716 - (i - f) * 208;
      const sale = i === 0 ? f : 0;
      const pose = f > 0 && f < 1 ? paso((f * 208) / 250, 0.8) : vivo(i === 1 ? con({ frente: [40, 90] }) : DE_PIE, t, i);
      return `<g opacity="${(1 - sale).toFixed(2)}">${pone(i === 0 ? 716 + sale * 40 : x, muneco(l, pose, { ropa: ropas[n]!, sombrero: n === 1, pelo: n === 2 ? 'trenza' : n === 3 ? 'cano' : 'corto', ...(i === 0 ? { enFrente: papelito(l, 46, 60) } : i === 1 ? { enFrente: telefono(l) } : {}) }))}</g>`;
    }).join('')
  );
};

function perro(l: Lapiz, t: number, color = '#C98F55'): string {
  const cola = Math.sin(t * 17) * 24;
  const salta = Math.abs(Math.sin(t * 5)) * 8;
  return en(0, -salta,
    [-52, -34, 34, 52].map((x, i) => l.linea([[x, -46], [x + (i % 2 ? 4 : -4), salta]], 15)).join('') +
    en(-70, -92, l.linea([[0, 0], [-22, -34], [-16, -62]], 14, TINTA, true), { giro: cola }) +
    l.forma([[-76, -104], [58, -112], [70, -60], [56, -40], [-66, -40], [-82, -66]], color, { suave: true, grosor: 7 }) +
    en(80, -126, l.forma([[-38, -26], [-8, -44], [22, -30], [58, -8], [54, 14], [10, 26], [-30, 18]], color, { suave: true, grosor: 7 }) + l.forma([[-34, -34], [-52, 6], [-34, 22], [-18, -18]], '#7A5A41', { suave: true, grosor: 5 }) + `<circle cx="14" cy="-10" r="6" fill="${TINTA}"/><circle cx="56" cy="-4" r="8" fill="${TINTA}"/>` + l.linea([[30, 14], [36, 32 + Math.sin(t * 12) * 3]], 11, TERRACOTA), { giro: Math.sin(t * 5) * 6 })
  );
}

/** Una persona se agacha a acariciar a un perro que mueve la cola. */
const conPerro = (traje: Traje): Dibujo => (l, { t }) => {
  const baja = suaviza((t - 0.7) / 0.6);
  const caricia = Math.sin(t * 6) * 7 * baja;
  const pose = mezclar(vivo(DE_PIE, t), con({ torso: 38, cabeza: -14, frente: [62 + caricia, 4], atras: [18, 40], piernaA: [18, 92], piernaF: [66, 84] }), baja);
  return (
    pone(300, muneco(l, pose, traje)) +
    en(738 + 260 * (1 - frena(t / 0.9)), Y, perro(l, t), { escala: 1.6, espejo: true }) +
    (baja > 0.9 ? [0, 1].map((i) => { const f = (t * 0.7 + i / 2) % 1; return `<g opacity="${(1 - f).toFixed(2)}">${en(610 + i * 70, 690 - f * 90, l.forma([[0, 20], [-24, -4], [-20, -22], [-8, -24], [0, -14], [8, -24], [20, -22], [24, -4]], TERRACOTA, { suave: true, grosor: 5 }))}</g>`; }).join('') : '')
  );
};

/** Cavan, y el arbolito crece. */
const siembra: Dibujo = (l, { t }) => {
  const s = Math.sin(t * 3.6);
  const crece = frena((t - 0.8) / 1.6);
  const pose = con({ torso: 17 + s * 10, cabeza: 6, frente: [54 - s * 20, 22], atras: [30 - s * 20, 40], piernaA: [-20, 6], piernaF: [22, 18] });
  const m = palma(210, esqueleto(pose).manoF);
  return (
    l.linea([[m[0] - 58, m[1] - 118], [m[0] + 66, m[1] + 146]], 12, '#8A6A4C') + en(m[0] + 72, m[1] + 160, l.forma([[-26, -22], [26, -22], [22, 26], [0, 46], [-22, 26]], '#8E969A', { grosor: 6 }), { giro: -25 }) +
    pone(210, muneco(l, pose, { ropa: OCRE, sombrero: true })) +
    l.forma([[438, Y + 12], [482, Y - 34], [560, Y - 48], [640, Y - 32], [686, Y + 12]], '#7A5A41', { suave: true, grosor: 7 }) +
    en(562, Y - 40, l.linea([[0, 0], [Math.sin(t * 1.7) * 6, -170]], 15, '#7A5A41') + l.circulo(Math.sin(t * 1.7) * 7, -212, 74, SALVIA, { grosor: 7 }) + l.circulo(-46 + Math.sin(t * 1.7) * 6, -160, 44, '#9FB08A', { grosor: 6 }) + l.circulo(48 + Math.sin(t * 1.7) * 6, -166, 48, '#9FB08A', { grosor: 6 }), { escala: Math.max(0.05, crece) * 0.92 }) +
    pone(890, muneco(l, vivo(con({ torso: 8, frente: [72, 24], atras: [54, 30] }), t, 1), { ropa: TERRACOTA, pelo: 'trenza', cara: 'contenta', enFrente: l.forma([[-24, 0], [-28, -50], [28, -50], [24, 0]], PIZARRA, { grosor: 5 }) + l.linea([[-26, -48], [-58, -66]], 9), giroFrente: -28 }), { espejo: true }) +
    [0, 1, 2, 3].map((i) => { const f = (t * 1.6 + i / 4) % 1; return `<ellipse cx="${(642 - f * 44 - i * 5).toFixed(0)}" cy="${(850 + f * f * 170).toFixed(0)}" rx="5" ry="10" fill="#8FB0B5" opacity="${(1 - f * 0.6).toFixed(2)}"/>`; }).join('')
  );
};

/** Trabajadores con pico y pala. */
const cuadrilla: Dibujo = (l, { t }) =>
  [0, 1].map((i) => {
    const c = (t * 0.85 + i * 0.5) % 1;
    const sube = c < 0.55 ? suaviza(c / 0.55) : 1 - entre((c - 0.55) / 0.13);
    const pose = con({ torso: 24 - sube * 34, cabeza: 4, frente: [52 + sube * 96, 16], atras: [40 + sube * 92, 20], piernaA: [-24, 6], piernaF: [22, 18] });
    const x = 236 + i * 350;
    const m = palma(x, esqueleto(pose).manoF);
    const giro = 98 - sube * 128;
    return (
      en(m[0], m[1], l.linea([[0, 66], [0, -132]], 13, '#8A6A4C') + l.linea([[-62, -112], [0, -138], [62, -112]], 17, '#5F6B70', true), { giro, escala: 1.1 }) +
      pone(x, muneco(l, pose, { ropa: i ? TERRACOTA : PIZARRA, casco: OCRE, chaleco: true })) +
      (c > 0.68 && c < 0.95 ? rayitas(l, x + 268, Y - 8, 14 + (c - 0.68) * 150, -150, -30, 4) : '')
    );
  }).join('') + en(1000, Y + 8, cono(l), { escala: 1.5 });

/** El agente detiene el tránsito y la gente cruza. */
const crucePeatonal: Dibujo = (l, { t, colorVehiculo }) =>
  Array.from({ length: 6 }, (_, i) => l.forma([[90 + i * 160, Y - 6], [178 + i * 160, Y - 6], [160 + i * 160, Y + 128], [60 + i * 160, Y + 128]], HUESO, { grosor: 0, corrida: 0 })).join('') +
  en(940 + 300 * (1 - frena(t / 0.9)), SUELO - 4, auto(l, colorVehiculo, -900 * frena(t / 0.9)), { escala: 0.86, espejo: true }) +
  pone(640, muneco(l, vivo(con({ frente: [92, 78], atras: [-30, 20] }), t), POLICIA), { y: Y - 40, k: K * 0.92 }) +
  [0, 1].map((i) => {
    const c = camina({ de: -140 - i * 210, a: 1040 - i * 210, dura: 5.4, t, escala: K * 0.94, brio: 0.95 });
    return pone(c.x, muneco(l, c.pose, { ropa: i ? OCRE : SALVIA, pelo: i ? 'cano' : 'largo', ...(i ? {} : { enAtras: cartera(l, TERRACOTA) }) }), { y: Y + 64, k: K * 0.94 });
  }).join('');

/** Dónde pasa cada acto: una consulta no se atiende en media calle. */
export type LugarDelActo = 'ciudad' | 'via' | 'sala' | 'plaza' | 'campo';

/** Un agente acompaña a alguien hasta la puerta. Lo usa también la escena de la cárcel. */
export const custodia = (l: Lapiz, t: number, de: number, a: number, dura: number): string => {
  const uno = camina({ de, a, dura, t, escala: K * 0.9, brio: 0.85, llega: DE_PIE });
  const p = uno.anda ? uno.pose : vivo(DE_PIE, t);
  return (
    pone(uno.x, muneco(l, con({ torso: 9, cabeza: 17, atras: [-26, 24], frente: [-34, -2] }, p), { ropa: TERRACOTA, cara: 'triste', esposas: true }), { k: K * 0.9 }) +
    pone(uno.x - 172, muneco(l, con({ frente: [70, 26] }, p), POLICIA), { k: K * 0.9 })
  );
};

export const ACTOS: Record<Acto, { dibujo: Dibujo; lugar: LugarDelActo }> = {
  ebrio: { dibujo: ebrio, lugar: 'ciudad' },
  alcotest: { dibujo: alcotest, lugar: 'via' },
  detenido: { dibujo: detenido, lugar: 'ciudad' },
  asalto: { dibujo: tiron(true), lugar: 'ciudad' },
  'asalto-intento': { dibujo: tiron(false), lugar: 'ciudad' },
  'asalto-susto': { dibujo: susto(true), lugar: 'ciudad' },
  'asalto-frustrado': { dibujo: susto(false), lugar: 'ciudad' },
  pelea: { dibujo: pelea, lugar: 'plaza' },
  persecucion: { dibujo: persecucion, lugar: 'ciudad' },
  decomiso: { dibujo: decomiso, lugar: 'sala' },
  'llamada-falsa': { dibujo: llamadaFalsa, lugar: 'sala' },
  rescate: { dibujo: rescate, lugar: 'campo' },
  busqueda: { dibujo: busqueda, lugar: 'campo' },
  protesta: { dibujo: protesta, lugar: 'plaza' },
  vocero: { dibujo: vocero, lugar: 'sala' },
  firma: { dibujo: firma, lugar: 'sala' },
  premio: { dibujo: premio, lugar: 'sala' },
  venta: { dibujo: venta, lugar: 'plaza' },
  'consulta-medica': { dibujo: consultaMedica, lugar: 'sala' },
  aula: { dibujo: aula, lugar: 'sala' },
  baile: { dibujo: baile, lugar: 'plaza' },
  barrido: { dibujo: barrido, lugar: 'plaza' },
  fila: { dibujo: fila, lugar: 'plaza' },
  mascota: { dibujo: conPerro({ ropa: TERRACOTA, cara: 'contenta', pelo: 'largo' }), lugar: 'campo' },
  'mascota-rescatada': { dibujo: conPerro({ ropa: OCRE, casco: TERRACOTA, chaleco: true, cara: 'contenta' }), lugar: 'campo' },
  siembra: { dibujo: siembra, lugar: 'campo' },
  cuadrilla: { dibujo: cuadrilla, lugar: 'via' },
  'cruce-peatonal': { dibujo: crucePeatonal, lugar: 'ciudad' },
};

export const esActo = (escena: string): escena is Acto => Object.hasOwn(ACTOS, escena);
