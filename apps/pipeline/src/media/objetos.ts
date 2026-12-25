import { CALLE, HUESO, Lapiz, OCRE, PIZARRA, SALVIA, TERRACOTA, TINTA, en, type P } from './lapiz.js';

// ---------------------------------------------------------------------------------------------------------------------
// Objetos. Origen en el suelo, al centro del objeto.

export function rueda(l: Lapiz, x: number, giro: number, r = 46): string {
  const rayos = [0, 60, 120]
    .map((a) => {
      const t = ((a + giro) * Math.PI) / 180;
      const [c, s] = [Math.cos(t) * r * 0.42, Math.sin(t) * r * 0.42];
      return l.linea([[x - c, -r - s], [x + c, -r + s]], 4);
    })
    .join('');
  return l.circulo(x, -r, r, '#38322E', { corrida: 0 }) + l.circulo(x, -r, r * 0.5, HUESO, { grosor: 4, corrida: 0 }) + rayos;
}

export function auto(l: Lapiz, color: string, giro: number, o: { golpe?: number; alto?: boolean } = {}): string {
  const g = (o.golpe ?? 0) * 46;
  const t = o.alto ? 34 : 0;
  const carroceria: P[] = [
    [-262, -70], [-266, -150], [-238, -176], [-176, -184], [-128, -268 - t], [72, -268 - t], [136, -186],
    [226 - g * 0.6, -172 - g * 0.5], [262 - g, -146 - g * 0.2], [266 - g * 1.1, -70],
  ];
  return (
    l.forma(carroceria, color, { grosor: 7 }) +
    l.forma([[-150, -186], [-114, -248 - t], [-30, -248 - t], [-30, -186]], '#DCE3DC', { grosor: 5, corrida: 3 }) +
    l.forma([[-12, -186], [-12, -248 - t], [60, -248 - t], [104, -186]], '#DCE3DC', { grosor: 5, corrida: 3 }) +
    l.linea([[-20, -180], [-20, -84]], 5) +
    l.linea([[-2, -152], [24, -152]], 6) +
    l.linea([[-256, -112], [250 - g, -112]], 4) +
    l.forma([[232 - g, -150], [258 - g, -146], [258 - g, -124], [232 - g, -126]], '#F3D27A', { grosor: 4, corrida: 1 }) +
    l.forma([[-264, -150], [-244, -152], [-244, -122], [-264, -122]], TERRACOTA, { grosor: 4, corrida: 1 }) +
    rueda(l, -160, giro) +
    rueda(l, 158 - g * 0.3, giro)
  );
}

export function sirena(l: Lapiz, x: number, y: number, t: number): string {
  const izq = Math.floor(t * 5) % 2 === 0;
  const rayos = [-150, -115, -65, -30]
    .map((a) => {
      const r = (a * Math.PI) / 180;
      return l.linea([[x + Math.cos(r) * 62, y - 14 + Math.sin(r) * 46], [x + Math.cos(r) * 104, y - 14 + Math.sin(r) * 82]], 7, izq ? TERRACOTA : PIZARRA);
    })
    .join('');
  return l.caja(x - 46, y - 24, 46, 24, izq ? '#D64B30' : HUESO, { corrida: 0, grosor: 5 }) + l.caja(x, y - 24, 46, 24, izq ? HUESO : '#5C7690', { corrida: 0, grosor: 5 }) + rayos;
}

export function patrulla(l: Lapiz, giro: number, t: number): string {
  return (
    auto(l, HUESO, giro) +
    l.forma([[-256, -150], [244, -150], [250, -116], [-258, -116]], PIZARRA, { grosor: 4, corrida: 0 }) +
    l.linea([[-20, -180], [-20, -84]], 5) +
    sirena(l, -28, -270, t)
  );
}

export function furgon(l: Lapiz, giro: number, t: number, tipo: 'ambulancia' | 'bomberos'): string {
  const color = tipo === 'ambulancia' ? HUESO : '#C24530';
  const cuerpo =
    l.forma([[-300, -70], [-300, -330], [96, -330], [96, -70]], color, { grosor: 7 }) +
    l.forma([[96, -70], [96, -282], [196, -282], [262, -178], [286, -168], [286, -70]], color, { grosor: 7 }) +
    l.forma([[122, -184], [122, -258], [184, -258], [230, -184]], '#DCE3DC', { grosor: 5, corrida: 3 }) +
    l.forma([[262, -150], [284, -148], [284, -122], [262, -122]], '#F3D27A', { grosor: 4, corrida: 1 });
  const detalle =
    tipo === 'ambulancia'
      ? l.caja(-300, -146, 396, 28, TERRACOTA, { corrida: 0, grosor: 4 }) +
        l.forma(
          [[-122, -300], [-82, -300], [-82, -264], [-46, -264], [-46, -226], [-82, -226], [-82, -190], [-122, -190], [-122, -226], [-158, -226], [-158, -264], [-122, -264]],
          TERRACOTA,
          { grosor: 5, corrida: 2 }
        )
      : l.caja(-272, -214, 336, 92, '#E9DDC4', { corrida: 0, grosor: 5 }) +
        [-188, -104, -20].map((x) => l.linea([[x, -210], [x, -126]], 5)).join('') +
        l.linea([[-316, -352], [120, -352]], 8) +
        l.linea([[-316, -378], [120, -378]], 8) +
        Array.from({ length: 9 }, (_, i) => l.linea([[-300 + i * 50, -352], [-300 + i * 50, -378]], 5)).join('');
  return cuerpo + detalle + sirena(l, 146, -284, t) + rueda(l, -196, giro, 50) + rueda(l, 178, giro, 50);
}

export function moto(l: Lapiz, giro: number, conductor: string | null): string {
  const base =
    l.forma([[-92, -96], [-20, -124], [58, -124], [84, -92], [30, -58], [-46, -56]], '#38322E', { grosor: 6 }) +
    l.forma([[-6, -136], [58, -146], [80, -116], [6, -108]], TERRACOTA, { grosor: 5 }) +
    l.linea([[72, -128], [92, -176], [66, -188]], 8) +
    l.linea([[84, -120], [120, -48]], 9) +
    rueda(l, -108, giro, 46) +
    rueda(l, 120, giro, 46);
  if (!conductor) return base;
  return (
    base +
    l.forma([[-58, -126], [-46, -232], [4, -248], [30, -190], [4, -128]], conductor, { suave: true, grosor: 6 }) +
    l.linea([[4, -216], [52, -178], [74, -184]], 15) +
    l.linea([[-24, -128], [34, -108], [22, -48]], 17) +
    l.circulo(2, -286, 36, '#38322E') +
    l.forma([[12, -304], [40, -296], [38, -274], [10, -276]], '#DCE3DC', { grosor: 4, corrida: 1 })
  );
}

export function poste(l: Lapiz): string {
  return (
    l.forma([[-17, 0], [-11, -560], [11, -560], [17, 0]], '#C9C0AF', { grosor: 7 }) +
    l.forma([[-92, -528], [92, -528], [92, -510], [-92, -510]], '#8A6A4C', { grosor: 5 }) +
    [-76, 0, 76].map((x) => l.caja(x - 7, -552, 14, 24, HUESO, { corrida: 1, grosor: 4 })).join('')
  );
}

export function casa(l: Lapiz, color: string, w = 330, h = 240): string {
  const m = w / 2;
  return (
    l.caja(-m, -h, w, h, color, { grosor: 7 }) +
    l.forma([[-m - 34, -h], [-m + 40, -h - 108], [m - 40, -h - 108], [m + 34, -h]], TERRACOTA, { grosor: 7 }) +
    Array.from({ length: 6 }, (_, i) => {
      const f = (i + 0.5) / 6;
      return l.linea([[-m + 48 + f * (w - 96), -h - 100], [-m - 18 + f * (w + 36), -h - 8]], 4);
    }).join('') +
    l.caja(-34, -128, 68, 128, '#7A5A41', { grosor: 5 }) +
    l.caja(-m + 34, -176, 66, 70, '#DCE3DC', { grosor: 5 }) +
    l.caja(m - 100, -176, 66, 70, '#DCE3DC', { grosor: 5 })
  );
}

export function cono(l: Lapiz): string {
  return l.forma([[-30, -8], [-9, -92], [9, -92], [30, -8]], '#D8562B') + l.linea([[-20, -46], [20, -46]], 11, HUESO) + l.caja(-42, -12, 84, 12, '#D8562B', { corrida: 0 });
}
