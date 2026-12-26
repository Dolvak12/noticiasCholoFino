import { HUESO, Lapiz, OCRE, PIZARRA, SALVIA, SUELO, TERRACOTA, TINTA, azar, en, entre, frena, suaviza, type P } from './lapiz.js';
import { DE_PIE, camina, cartera, con, esqueleto, gesto, mezclar, muneco, telefono, vivo, type Pose, type Traje } from './muneco.js';
import { caida, cosaDe, dibujarCosa } from './cosas.js';
import { esNotaDolorosa } from '../editorial/sensibles.js';

/**
 * La escena para cualquier frase: quién (por el oficio que nombra), qué hace (por el verbo) y dónde.
 * No hace falta una escena por noticia; se arma sola combinando piezas y todo viaja en el nombre: `gente:policia:revisa:sala:3`.
 */
export type Gente = `gente:${string}`;
export const esGente = (escena: string): escena is Gente => escena.startsWith('gente:');

const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const QUIEN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(polic\w+|uniformad\w+|guardias?|guardia ciudadana|emov|agentes?)\b/, 'policia'],
  [/\b(bomber\w+|rescatist\w+|coe)\b/, 'bombero'],
  [/\b(medic[oa]s?|enfermer\w+|doctor\w*|hospital\w*|veterinari\w+|salud)\b/, 'medico'],
  [/\b(tecnic[oa]s|ingenier\w+|cuadrillas?|obrer\w+|trabajador\w*|etapa|centrosur|emac|obras? (?:de|en|viales?|publicas?|civiles)|maquinaria|mantenimiento)\b/, 'obrero'],
  [/\b(agricult\w+|ganader\w+|campesin\w+|comuner\w+|productor(?:es|as)?|rural\w*)\b/, 'campo'],
  [/\b(alcald\w+|vicealcald\w+|concej\w+|prefect\w+|ministr\w+|ministeri\w+|fiscal\w*|juez\w*|jueces|juicio|asamble\w+|gobern\w+|gobierno|presidente|director\w*|municipi\w+|autoridad\w*|sri|iess|empresa\w*|instituci\w+)\b/, 'autoridad'],
  [/\b(estudiant\w+|alumn\w+|jovenes|universi\w+|colegi\w+|escuel\w+)\b/, 'estudiante'],
  [/\b(jubilad\w+|adultos mayores|tercera edad|pensionist\w+)\b/, 'mayor'],
  [/\b(turist\w+|viajer\w+|visitantes?|pasajer\w+)\b/, 'viajero'],
  [/\b(deport\w+|jugador\w*|atlet\w+|futbol\w*|equipos?|seleccion\w*)\b/, 'deportista'],
];

const HACE: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(denunci\w+|llam(?:ar|e|en|ada|adas|o|aron)|ecu ?911|911|linea telefonica|reportar)\b/, 'llama'],
  [/\b(aplicacion|app|pagina web|portal|en linea|digital\w*|redes sociales|whatsapp|internet|publicacion|video\w*|virtual\w*)\b/, 'celular'],
  [/\b(entreg\w+|don(?:o|a|aron|acion\w*)|reparti\w+|otorg\w+|beneficia\w*|benefici\w+|apoy\w+|ayuda\w*|dotacion|recib(?:e|en|io|ieron|ira|iran))\b/, 'entrega'],
  [/\b(aument\w+|incremento\w*|subi(?:o|eron|ra|da)|crec(?:e|io|imiento)|alza|superan?|duplic\w+)\b/, 'sube'],
  [/\b(disminu\w+|reduc\w+|baj(?:a|an|aron|ara)|(?<!riesgo de |riesgo inminente de |peligro de |evitar la |por la )caida(?! de (?:arbol\w*|rocas?|piedras?|material|ceniza|un|una|postes?|ramas?|la noche))|descen\w+|men(?:or|os) que)\b/, 'baja'],
  [/\b(todavia no|aun no|sin hora|no (?:hay|existe|tiene) (?:\w+ )?(?:hora|horario|fecha)|suspend\w+|suspension|aplaz\w+|posterg\w+|demor\w+|retras\w+|pendient\w+|espera\w*|en espera|cancel\w+)\b/, 'espera'],
  [/\b(alejate|alejarse|alejados?|alejese|evit(?:a|ar|e|en)|precaucion\w*|cuidado|no toques?|afect\w+|danos?|preocup\w+|riesgos?|alerta\w*|problema\w*|escasez|falta de|perdidas?|emergencia\w*|quejas?|inseguridad|peligro\w*|crisis|deficit|critic\w+)\b/, 'preocupa'],
  [/\b(celebr\w+|festej\w+|inaugur\w+|gan(?:o|aron|ador\w*)|triunf\w+|(?<!\bno (?:se )?)logr\w+|festival\w*|fiestas?|conciert\w+)\b/, 'celebra'],
  [/\b(\d{1,2} de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)|horario\w*|plazo\w*|feriado\w*|fecha\w*|cronograma|lunes|martes|miercoles|jueves|viernes|sabado|domingo|\d{1,2}[:h]\d\d|vigencia)\b/, 'fecha'],
  [/\b(revis\w+|inspecc\w+|control\w*|verific\w+|investig\w+|analiz\w+|analisis|estudi(?:o|os|an|a)|inform\w+|document\w+|certificad\w+|ley|leyes|ordenanza\w*|normativa|proces\w+|requisit\w+|contrat\w+|proyecto\w*|plan|planes|evalu\w+|registr\w+|juri\w+|legal\w*)\b/, 'revisa'],
  [/\b(sector\w*|parroqui\w+|barrio\w*|calles?|avenida|av|plaza|canton\w*|provinci\w+|kilometros?|km|centro historico|ubicad\w+|sede|via|zonas?|norte|sur)\b/, 'mapa'],
  [/\b(recorr\w+|viaj\w+|asist\w+|acud\w+|visit\w+|lleg\w+|traslad\w+|particip(?:a|an|o|aron|ara|aran))\b/, 'camina'],
];

const EN_DUELO = ['llama', 'espera', 'fecha', 'revisa', 'mapa', 'conversa', 'muestra'];
const ADENTRO = ['revisa', 'fecha', 'sube', 'baja', 'llama', 'celular'];
/** Lo que hacen antes que enseñar una cosa: el verbo ya cuenta algo. */
const ANTES_QUE_LA_COSA = ['llama', 'celular', 'entrega', 'sube', 'baja', 'preocupa', 'celebra'];
/** Si un gesto ya salió en el video, el siguiente que no afirma nada de más. */
const DE_RESERVA = ['conversa', 'revisa', 'camina', 'espera'];

const semilla = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Arma la escena de una frase cualquiera. Siempre devuelve una, y no repite un gesto ya visto. */
export function genteParaFrase(frase: string, usadas: readonly string[] = [], notaCompleta = frase): Gente {
  const t = plano(frase);
  const nota = plano(notaCompleta);
  const duelo = esNotaDolorosa(notaCompleta);
  const vistos = usadas.filter(esGente).map((e) => (e.split(':')[2] === 'muestra' ? `muestra-${e.split(':')[5]}` : e.split(':')[2]!));
  const deLaFrase = cosaDe(frase, duelo);
  // Si la frase no nombra nada que se pueda dibujar, sirve el asunto del titular, una vez por video.
  const delTitular = cosaDe(notaCompleta.split(/\. |\n/)[0]!, duelo);
  const cosa = deLaFrase ?? (delTitular && !vistos.includes(`muestra-${delTitular}`) ? delTitular : null);
  const quien = QUIEN.find(([re]) => re.test(t))?.[1] ?? QUIEN.find(([re]) => re.test(nota))?.[1] ?? 'vecino';
  // De un delito, un robo o una estafa no se festeja nada, aunque la frase diga "logró".
  const deDelito = /\b(delit\w+|rob(?:o|os|ar|aron)|estaf\w+|fraud\w*|falsific\w+|detenid\w+|preso|narco\w*|droga\w*|extors\w+|corrup\w+|peculado)\b/.test(t);
  const verbos = HACE.filter(([re, g]) => re.test(t) && !(g === 'celebra' && deDelito)).map(([, g]) => g);
  const posibles = [...verbos.filter((g) => ANTES_QUE_LA_COSA.includes(g)), ...(deLaFrase ? ['muestra'] : []), ...verbos.filter((g) => !ANTES_QUE_LA_COSA.includes(g)), ...(cosa ? ['muestra'] : []), ...DE_RESERVA].filter((g) => !duelo || EN_DUELO.includes(g));
  const hace = posibles.find((g) => !vistos.includes(g === 'muestra' ? `muestra-${cosa}` : g)) ?? 'conversa';
  const n = semilla(t);
  const donde = quien === 'campo' ? 'campo' : ADENTRO.includes(hace) ? 'sala' : ['plaza', 'ciudad'][n % 2]!;
  return `gente:${quien}:${hace}:${donde}:${(n % 9) + (duelo ? 10 : 0)}${cosa && ['muestra', 'entrega', 'preocupa'].includes(hace) ? `:${cosa}` : ''}`;
}

const TELAS = [TERRACOTA, SALVIA, OCRE, PIZARRA, '#A86F52'] as const;
const PELOS = ['corto', 'largo', 'trenza', 'corto', 'cano'] as const;

function vestir(quien: string, n: number): Traje {
  switch (quien) {
    case 'policia': return { ropa: PIZARRA, gorra: PIZARRA, chaleco: true };
    case 'bombero': return { ropa: OCRE, casco: TERRACOTA, chaleco: true };
    case 'medico': return { ropa: HUESO, bata: true, pelo: n % 2 ? 'largo' : 'corto' };
    case 'obrero': return { ropa: n % 2 ? TERRACOTA : SALVIA, casco: OCRE, chaleco: true };
    case 'campo': return n % 2 ? { ropa: HUESO, falda: TERRACOTA, sombrero: true, pelo: 'trenza' } : { ropa: OCRE, sombrero: true };
    case 'autoridad': return { ropa: n % 2 ? PIZARRA : '#A86F52', pantalon: '#5F6B70', pelo: n % 2 ? 'corto' : 'largo' };
    case 'estudiante': return { ropa: n % 2 ? SALVIA : TERRACOTA, pelo: n % 2 ? 'trenza' : 'corto' };
    case 'mayor': return { ropa: n % 2 ? SALVIA : '#A86F52', pelo: 'cano' };
    case 'viajero': return { ropa: n % 2 ? OCRE : TERRACOTA, pelo: n % 2 ? 'largo' : 'corto' };
    case 'deportista': return { ropa: n % 2 ? TERRACOTA : OCRE, pantalon: HUESO };
    default: return { ropa: TELAS[n % 5]!, pelo: PELOS[(n * 3 + 1) % 5]!, sombrero: n % 4 === 2, ...(n % 5 === 2 ? { falda: TERRACOTA } : {}) };
  }
}

const Y = SUELO + 78;
const K = 1.52;
const pone = (x: number, svg: string, o: { espejo?: boolean; y?: number; k?: number } = {}) => en(x, o.y ?? Y, svg, { escala: o.k ?? K, ...(o.espejo ? { espejo: true } : {}) });
const palma = (x: number, m: P, espejo = false): P => [x + m[0] * K * (espejo ? -1 : 1), Y + m[1] * K];

const hoja = (l: Lapiz, w: number, h: number, renglones: number, avance: number) =>
  l.caja(-w / 2, -h, w, h, HUESO, { grosor: 7 }) +
  Array.from({ length: renglones }, (_, i) => {
    const f = entre(avance * renglones - i);
    const y = -h + (h * (i + 1)) / (renglones + 1);
    return f > 0 ? l.linea([[-w * 0.34, y], [-w * 0.34 + w * (i === renglones - 1 ? 0.4 : 0.68) * f, y]], 8) : '';
  }).join('');

/** Dibuja la escena armada. */
export function dibujarGente(l: Lapiz, escena: Gente, o: { t: number }): { cuerpo: string; lugar: 'ciudad' | 'plaza' | 'campo' | 'sala' } {
  const { t } = o;
  const [, quien = 'vecino', hace = 'conversa', lugar = 'plaza', num = '0', cosa = ''] = escena.split(':');
  const duelo = Number(num) >= 10;
  const n = Number(num) % 10;
  const A = vestir(quien, n);
  // Quien acompaña es casi siempre un vecino: la noticia le pasa a la gente.
  const B = vestir('vecino', n + 2);
  const cara = duelo ? 'triste' : 'tranquila';
  const alegre = duelo ? 'tranquila' : 'contenta';
  const llegaA = (x: number, fin: Pose, dura = 1) => {
    const c = camina({ de: -190, a: x, dura, t, escala: K, llega: fin });
    return { x: c.x, pose: c.anda ? c.pose : null };
  };
  let cuerpo = '';

  switch (hace) {
    case 'mapa': {
      const a = llegaA(236, con({ frente: [96, 14] }), 0.9);
      const apunta = 104 + Math.sin(t * 2) * 6;
      const f = frena((t - 0.8) / 0.4);
      cuerpo =
        en(700, 1040, l.linea([[-190, 60], [-168, -20]], 15) + l.linea([[190, 60], [168, -20]], 15) + l.caja(-270, -480, 540, 440, HUESO, { grosor: 8 }) +
          l.forma([[-268, -300], [-120, -330], [30, -250], [268, -290], [268, -240], [30, -198], [-120, -276], [-268, -250]], '#BCD0D2', { grosor: 0, corrida: 0, suave: true }) +
          [[[-268, -170], [268, -130]], [[-268, -400], [268, -420]], [[-150, -478], [-120, -42]], [[90, -478], [60, -42]], [[200, -478], [214, -42]]].map((p) => l.linea(p as unknown as P[], 13, '#D9C58F')).join('') +
          [[-222, -122], [-60, -112], [110, -100], [-210, -372], [-40, -386], [130, -374]].map(([x, y], i) => l.caja(x!, y!, 62, 44, ['#E8C98F', '#D9A68A', SALVIA][i % 3]!, { grosor: 4, corrida: 2 })).join('') +
          (f > 0 ? `<ellipse cx="10" cy="-206" rx="${(24 + ((t * 60) % 60)).toFixed(0)}" ry="${(9 + ((t * 22) % 22)).toFixed(0)}" fill="none" stroke="${TERRACOTA}" stroke-width="6" opacity="${(1 - (t % 1)).toFixed(2)}"/>` + en(10, -206 - (1 - f) * 220, l.forma([[0, 0], [-46, -72], [-40, -116], [0, -138], [40, -116], [46, -72]], TERRACOTA, { suave: true, grosor: 7 }) + l.circulo(0, -86, 18, HUESO, { grosor: 5 })) : '')) +
        pone(a.x, muneco(l, a.pose ?? vivo(con({ torso: 3, frente: [apunta, 6] }), t), { ...A, cara }));
      break;
    }
    case 'fecha': {
      const marca = frena((t - 1) / 0.5);
      const a = llegaA(250, DE_PIE, 0.9);
      cuerpo =
        en(724, 1000, l.caja(-228, -470, 456, 430, HUESO, { grosor: 8 }) + l.caja(-228, -470, 456, 84, TERRACOTA, { grosor: 7, corrida: 0 }) + [-130, 130].map((x) => l.linea([[x, -500], [x, -440]], 15)).join('') +
          Array.from({ length: 20 }, (_, i) => l.caja(-196 + (i % 5) * 80, -360 + Math.floor(i / 5) * 76, 56, 48, i === 6 + n && marca > 0.4 ? OCRE : '#EFE3C8', { grosor: 3, corrida: 0 })).join('') +
          (marca > 0 ? en(-168 + ((6 + n) % 5) * 80, -336 + Math.floor((6 + n) / 5) * 76, `<ellipse rx="56" ry="46" fill="none" stroke="${TERRACOTA}" stroke-width="11" stroke-linecap="round" stroke-dasharray="${(330 * marca).toFixed(0)} 400"/>`) : '')) +
        pone(a.x, muneco(l, a.pose ?? vivo(gesto(t, [[0.9, DE_PIE], [1.25, con({ torso: 4, frente: [100, 14] })], [2.4, con({ torso: 2, frente: [88, 22] })]]), t), { ...A, cara, enFrente: l.linea([[0, 8], [26, -34]], 10, TERRACOTA) }));
      break;
    }
    case 'muestra': {
      // La cosa cae en su sitio, rebota, y quien la trae la señala.
      const f = entre((t - 0.15) / 0.42);
      const rebote = f >= 1 ? Math.abs(Math.sin((t - 0.57) * 9)) * 34 * Math.exp(-(t - 0.57) * 4.6) : 0;
      const a = llegaA(258, con({ frente: [80, 10] }), 0.8);
      const pose = a.pose ?? vivo(gesto(t, [[0.8, con({ frente: [80, 10] })], [1.2, con({ torso: 5, frente: [104, 8] })], [2.5, con({ torso: 2, frente: [66, 44], atras: [-40, 60] })], [3.3, con({ torso: 5, frente: [100, 10] })]]), t);
      cuerpo =
        `<ellipse cx="722" cy="${Y - 2}" rx="${(110 + 100 * f).toFixed(0)}" ry="20" fill="${TINTA}" opacity="${(0.22 * f).toFixed(2)}"/>` +
        en(722, Y - 8 - 620 * (1 - f * f) - rebote, dibujarCosa(l, cosa, t), { escala: 1.36 }) + en(722, Y, caida(l, (t - 0.57) / 0.5)) +
        pone(a.x, muneco(l, pose, { ...A, cara: duelo ? 'triste' : 'tranquila' }));
      break;
    }
    case 'revisa': {
      const x = Math.sin(t * 1.5) * 92;
      const pose = vivo(con({ torso: 7, cabeza: 6, frente: [82 + Math.sin(t * 1.5) * 10, 10], atras: [-18, 40] }), t);
      const m: P = [648 + x, 806 + Math.sin(t * 2.3) * 60];
      cuerpo =
        en(690, 1040, l.linea([[-150, 70], [-120, -40]], 15) + l.linea([[150, 70], [120, -40]], 15) + hoja(l, 410, 480, 7, entre(t / 1.7))) +
        pone(214, muneco(l, pose, { ...A, cara })) +
        l.linea([palma(214, esqueleto(pose).manoF), [m[0] - 52, m[1] + 44]], 17, '#8A6A4C') +
        `<circle cx="${m[0].toFixed(0)}" cy="${m[1].toFixed(0)}" r="66" fill="#DCE8E4" opacity="0.6"/><circle cx="${m[0].toFixed(0)}" cy="${m[1].toFixed(0)}" r="66" fill="none" stroke="${TINTA}" stroke-width="13"/>`;
      break;
    }
    case 'entrega': {
      const da = suaviza((t - 1) / 0.55);
      const a = llegaA(326, con({ torso: 5, frente: [66, 34], atras: [54, 40] }), 0.95);
      const poseA = a.pose ?? mezclar(con({ torso: 9, frente: [84, 8], atras: [70, 12] }), DE_PIE, suaviza((t - 1.9) / 0.5));
      const poseB = mezclar(con({ frente: [30, 30] }), con({ torso: 4, frente: [74, 26], atras: [62, 32] }), suaviza((t - 0.7) / 0.5));
      const mA = palma(a.x, esqueleto(poseA).manoF);
      const mB = palma(744, esqueleto(poseB).manoF, true);
      const caja: P = [mA[0] + (mB[0] - mA[0]) * da + (1 - da) * 10, mA[1] + (mB[1] - mA[1]) * da];
      cuerpo =
        pone(744, muneco(l, vivo(poseB, t, 1), { ...B, cara: da > 0.6 ? alegre : cara }), { espejo: true }) +
        pone(a.x, muneco(l, poseA, { ...A, cara: alegre })) +
        (cosa ? en(caja[0], caja[1] + 34, dibujarCosa(l, cosa, t), { escala: 0.5 }) : en(caja[0], caja[1] + 20, l.caja(-62, -76, 124, 88, '#C9A673', { grosor: 7 }) + l.linea([[0, -76], [0, 12]], 13, TERRACOTA) + l.linea([[-60, -46], [60, -46]], 6)));
      break;
    }
    case 'sube':
    case 'baja': {
      const sube = hace === 'sube';
      const altos = sube ? [120, 190, 270, 370] : [370, 280, 190, 110];
      const f = suaviza((t - 1.6) / 0.6);
      const pose = vivo(gesto(t, [[0, con({ frente: [80, 20] })], [1.5, con({ frente: [sube ? 128 : 62, 8] })]]), t);
      cuerpo =
        l.linea([[392, 1050], [1010, 1050]], 11) +
        altos.map((h, i) => { const g = frena((t - 0.15 - i * 0.3) / 0.5); return g > 0 ? l.caja(416 + i * 148, 1048 - h * g, 112, h * g, [OCRE, SALVIA, PIZARRA, TERRACOTA][i]!, { grosor: 7 }) : ''; }).join('') +
        (f > 0 ? l.linea(sube ? [[440, 860], [620, 790], [780, 710], [780 + 170 * f, 710 - 96 * f]] : [[470, 610], [620, 690], [770, 780], [770 + 180 * f, 780 + 84 * f]], 15, TINTA, true) : '') +
        pone(196, muneco(l, pose, { ...A, cara: duelo ? 'triste' : 'tranquila' }));
      break;
    }
    case 'preocupa': {
      const s = Math.sin(t * 2.2);
      const cabeza = con({ torso: 3 + s * 2, cabeza: s * 8, frente: [152, -128], atras: [-152, 128] });
      cuerpo =
        (cosa ? en(760, Y - 6, dibujarCosa(l, cosa, t), { escala: 1.12 }) : pone(708, muneco(l, vivo(con({ torso: 7, frente: [72 + s * 8, 40], atras: [-20, 40] }), t, 2), { ...A, cara: 'tranquila' }), { espejo: true })) +
        pone(352, muneco(l, mezclar(DE_PIE, cabeza, suaviza((t - 0.3) / 0.4)), { ...B, sombrero: false, cara: 'triste' })) +
        en(540, 640, l.forma([[0, -84], [82, 56], [-82, 56]], OCRE, { grosor: 9 }) + l.linea([[0, -36], [0, 12]], 15) + l.circulo(0, 35, 6, TINTA, { corrida: 0, grosor: 3 }), { escala: frena((t - 0.5) / 0.35) * (1 + Math.max(0, Math.sin(t * 6)) * 0.06) });
      break;
    }
    case 'celebra':
      cuerpo =
        [230, 540, 850].map((x, i) => {
          const b = Math.abs(Math.sin(t * 5 + i * 0.9));
          return pone(x, muneco(l, con({ torso: Math.sin(t * 5 + i) * 5, frente: [138 + b * 18, 12], atras: [-138 - b * 18, -12], piernaA: [-12 - b * 8, b * 26], piernaF: [12 + b * 8, b * 26] }), { ...(i === 1 ? A : vestir('vecino', n + i * 3)), cara: 'contenta' }, b * 24), { k: K * (i === 1 ? 1 : 0.94) });
        }).join('') +
        Array.from({ length: 14 }, (_, i) => { const f = (t * 0.5 + azar(i + n)) % 1; return en(60 + i * 74 + Math.sin(t * 2 + i) * 22, 520 + f * 480, `<rect x="-9" y="-6" width="18" height="12" fill="${TELAS[i % 4]}"/>`, { giro: t * 170 + i * 50 }); }).join('');
      break;
    case 'llama': {
      const f = suaviza((t - 0.5) / 0.4);
      cuerpo =
        pone(312, muneco(l, vivo(con({ torso: 2, frente: [36, 128], atras: [-24, 50 + Math.sin(t * 5) * 22] }), t), { ...B, cara: 'tranquila', enFrente: telefono(l), giroFrente: 12 })) +
        (f > 0 ? pone(774, muneco(l, vivo(con({ frente: [36, 128], atras: [30, 66] }), t, 1), { ...A, cara: 'tranquila', enFrente: telefono(l), giroFrente: 12 }), { espejo: true, k: K * f }) : '') +
        [0, 1, 2, 3].map((i) => { const g = (t * 0.9 + i / 4) % 1; return `<circle cx="${(420 + g * 240).toFixed(0)}" cy="${(640 - Math.sin(Math.PI * g) * 56).toFixed(0)}" r="10" fill="${TERRACOTA}" opacity="${(f * Math.sin(Math.PI * g)).toFixed(2)}"/>`; }).join('');
      break;
    }
    case 'celular': {
      const f = frena(t / 0.5);
      const toca = Math.max(0, Math.sin(t * 4.2)) ** 6;
      cuerpo =
        en(724, 1060 + (1 - f) * 400, l.forma([[-140, 0], [-140, -500], [140, -500], [140, 0]], '#38322E', { grosor: 9 }) + l.caja(-118, -468, 236, 410, HUESO, { grosor: 5, corrida: 0 }) + l.caja(-94, -440, 188, 116, '#BCD0D2', { grosor: 5, corrida: 0 }) +
          [0, 1, 2].map((i) => { const g = entre((t - 0.7 - i * 0.35) / 0.3); return g > 0 ? l.linea([[-90, -286 + i * 42], [-90 + (i === 2 ? 100 : 176) * g, -286 + i * 42]], 9) : ''; }).join('') +
          l.caja(-90, -140 + toca * 5, 180, 54, TERRACOTA, { grosor: 5, corrida: 0 })) +
        pone(272, muneco(l, vivo(con({ torso: 4, cabeza: 9, frente: [48 + toca * 5, 88], atras: [36, 92] }), t), { ...B, cara: alegre, enFrente: telefono(l), giroFrente: 20 }));
      break;
    }
    case 'espera': {
      const s = Math.sin(t * 1.7);
      const mira = Math.max(0, s);
      cuerpo =
        en(540, 640, l.circulo(0, 0, 104, HUESO, { grosor: 10 }) + Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6; return l.linea([[Math.sin(a) * 82, Math.cos(a) * 82], [Math.sin(a) * 92, Math.cos(a) * 92]], 6); }).join('') + en(0, 0, l.linea([[0, 8], [0, -50]], 11), { giro: t * 26 }) + en(0, 0, l.linea([[0, 10], [0, -76]], 7, TERRACOTA), { giro: t * 220 }) + l.circulo(0, 0, 8, TINTA, { corrida: 0 })) +
        pone(246, muneco(l, con({ cabeza: mira * 15, frente: [54 * mira + 14, 74 * mira + 14], piernaF: [9, Math.max(0, Math.sin(t * 9)) * 8] }), { ...A, cara })) +
        pone(838, muneco(l, vivo(con({ frente: [40, 96], atras: [28, 100] }), t, 2), { ...B, cara: duelo ? 'triste' : 'tranquila' }), { espejo: true });
      break;
    }
    case 'camina':
      cuerpo = [0, 1, 2].map((i) => {
        const c = camina({ de: -560 + i * 300, a: 250 + i * 290, dura: 3.4, t, escala: K, brio: 0.95 });
        return pone(c.x, muneco(l, c.anda ? c.pose : vivo(DE_PIE, t, i), { ...(i === 2 ? A : vestir('vecino', n + i * 2)), cara: i % 2 ? alegre : cara, ...(i === 1 ? { enAtras: cartera(l) } : {}) }), { y: Y + (i % 2) * 16 });
      }).join('');
      break;
    default: {
      // Conversan: uno habla con las manos y el otro asiente; a media escena se turnan.
      const turno = Math.floor(t / 1.6) % 2;
      const g = Math.sin(t * 4.6);
      const habla = con({ torso: 5, cabeza: g * 4, frente: [72 + g * 18, 44 - g * 20], atras: [-26, 50] });
      const oye = con({ cabeza: 5 + Math.max(0, Math.sin(t * 5.5)) * 7, frente: [18, 30] });
      const burbuja = (x: number, izq: boolean) => en(x, 610, l.forma([[-84, -54], [84, -54], [90, 34], [izq ? -10 : 40, 38], [izq ? -36 : 34, 74], [izq ? -44 : 6, 38], [-90, 34]], HUESO, { grosor: 7 }) + [-40, 0, 40].map((d, i) => l.circulo(d, -10 - Math.max(0, Math.sin(t * 7 - i)) * 9, 9, TINTA, { corrida: 0, grosor: 3 })).join(''), { escala: frena(((t % 1.6) - 0.1) / 0.3) });
      cuerpo =
        pone(286, muneco(l, vivo(turno ? oye : habla, t), { ...A, cara })) + pone(794, muneco(l, vivo(turno ? habla : oye, t, 1), { ...B, cara: duelo ? 'triste' : cara }), { espejo: true }) +
        burbuja(turno ? 620 : 460, !turno);
    }
  }
  return { cuerpo, lugar: lugar as 'ciudad' };
}

/** En los dibujos de objetos sueltos (un billete, un grifo) alguien se acerca y lo señala: la noticia siempre le pasa a una persona. */
const ACERCA: Record<string, readonly [x: number, espejo: boolean]> = {
  dinero: [962, true], computadora: [968, true], foco: [214, false], planilla: [150, false], grifo: [890, true], juzgado: [986, true],
};

export function quienSeAcerca(l: Lapiz, escena: string, t: number, semillaDelColor: number): string {
  const sitio = ACERCA[escena];
  if (!sitio) return '';
  const [x, espejo] = sitio;
  const c = camina({ de: espejo ? 1250 : -170, a: x, desde: 0.3, dura: 0.9, t, escala: 1.36 });
  const pose = c.anda || t < 0.3 ? c.pose : vivo(gesto(t, [[1.2, DE_PIE], [1.6, con({ torso: 3, frente: [100, 12] })], [3, con({ torso: 3, frente: [92, 18] })], [3.5, con({ frente: [30, 60] })]]), t);
  return pone(c.x, muneco(l, pose, vestir('vecino', semillaDelColor)), { espejo, k: 1.36, y: SUELO + 46 });
}

const LETRA: Record<string, readonly (readonly P[])[]> = {
  S: [[[52, 14], [34, 0], [12, 8], [10, 32], [34, 48], [54, 64], [48, 92], [24, 100], [6, 86]]],
  I: [[[30, 0], [30, 100]], [[40, -34], [26, -16]]],
  N: [[[8, 100], [8, 0], [52, 100], [52, 0]]],
  O: [[[30, 0], [54, 20], [56, 60], [44, 94], [18, 96], [4, 64], [8, 20], [30, 0]]],
};

/** Dos vecinos responden la pregunta del final, cada uno con su cartel. Invita a contestar en los comentarios. */
export function dibujarSiONo(l: Lapiz, t: number, n: number): string {
  const cartel = (letras: string, color: string) =>
    l.linea([[0, 60], [0, -30]], 11, '#8A6A4C') + l.caja(-104, -196, 208, 168, HUESO, { grosor: 9 }) + l.caja(-90, -182, 180, 140, color, { grosor: 0, corrida: 0 }) +
    [...letras].map((c, i) => LETRA[c]!.map((tr) => l.linea(tr.map(([x, y]): P => [(i ? 12 : -78) + x * 1.02, -160 + y * 0.96]), 19, HUESO)).join('')).join('');
  const lado = (x: number, desde: number, espejo: boolean, letras: string, color: string, i: number) => {
    const c = camina({ de: desde, a: x, dura: 0.5 + i * 0.1, t, escala: K, llega: DE_PIE });
    // Se turnan para alzarlo.
    const alza = c.anda ? 0 : 0.5 + 0.5 * Math.sin(t * 3.2 + i * Math.PI);
    const pose = c.anda ? c.pose : vivo(con({ torso: alza * 3, frente: [80 + alza * 26, 36 - alza * 6] }), t, i);
    const m = palma(c.x, esqueleto(pose).manoF, espejo);
    return pone(c.x, muneco(l, pose, { ...vestir('vecino', n + i * 4), sombrero: i === 1, cara: 'tranquila' }), { espejo }) + (c.anda ? '' : en(m[0], m[1] + 26, cartel(letras, color), { escala: 0.9 * frena((t - 0.45 - i * 0.14) / 0.26), giro: Math.sin(t * 3.2 + i * Math.PI) * 5 }));
  };
  return lado(176, -200, false, 'SI', '#7F9A6B', 0) + lado(904, 1290, true, 'NO', TERRACOTA, 1);
}
