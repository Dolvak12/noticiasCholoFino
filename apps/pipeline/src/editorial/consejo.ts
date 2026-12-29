/**
 * "Qué significa para ti" tiene que salir de la noticia. El 29 de diciembre de 2026 la nota sobre la Cooperativa CREA
 * mandaba a "revisar las vías alternas", que la nota nunca nombró. Un consejo inventado es un dato inventado.
 */

const plano = (t: string): string => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Lo que se puede comprobar: si el consejo lo nombra, la nota también tiene que nombrarlo. */
const COMPROBABLE: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/\b(?:vias?|rutas?) alternas?\b/, /\b(?:vias?|rutas?|desvios?|caminos?)\b[^.]{0,30}\baltern\w+|\bdesvi\w+/],
  [/\bcamaras?\b/, /\bcamaras?\b/],
  [/\bdenunci\w+|\breportar\b|\breporte\b/, /\bdenunci\w+|\breport\w+|\becu ?911\b|\b1800\b/],
  [/\becu ?911\b/, /\becu ?911\b/],
  [/\balbergues?\b|\balojamientos? temporal\w*/, /\balbergues?\b|\balojamientos? temporal\w*/],
  [/\bcentros? de acopio\b|\bdonacion\w*|\bdonar\b/, /\bacopio\b|\bdona\w+/],
  [/\binspeccion\w*/, /\binspecci\w+/],
  [/\bportal\b|\bpagina web\b|\bsitio web\b|\ben linea\b/, /\bportal\b|\bweb\b|\ben linea\b|\bvirtual\w*|\bdigital\w*|\bplataforma\b/],
  [/\bcalefaccion\b/, /\bcalefaccion\b/],
  [/\bconexiones electricas\b|\binstalaciones electricas\b/, /\belectric\w+/],
  [/\bmangueras?\b/, /\bmangueras?\b/],
  [/\breserv(?:ar|e|en|a)\b/, /\breserv\w+/],
  [/\bmultas?\b|\bsancion\w*/, /\bmultas?\b|\bsancion\w*/],
];

/** Sirve para cualquier noticia, así que no dice nada de esta. */
const VACIO =
  /\b(?:mante\w+ (?:informad|atent|pendiente|alerta)\w*|(?:estar|este|esten) (?:atent|pendiente|informad|alerta)\w*|atent\w+ a (?:los |las )?(?:reportes|informes|canales|comunicados|indicaciones|alertas)|(?:revis|consult|segu)\w+ (?:los |las )?(?:canales|reportes|informes|comunicados|alertas) oficial\w*|(?:canales|reportes|informes|comunicados) oficiales|observar con optimismo|conocer (?:mas|los cambios) |seguir el desempeno|panorama (?:geopolitico|global)|continuar reportando)/;

const cifras = (t: string): string[] => plano(t).replace(/(\d)[.,](?=\d{3}\b)/g, '$1').match(/\d{2,}(?:[.,:]\d+)?/g) ?? [];

/** Deja las oraciones que la nota respalda. Sin ninguna, no hay recuadro: es mejor que un consejo de relleno. */
export function consejoRespaldado(consejo: string | undefined, nota: string): string | undefined {
  if (!consejo) return undefined;
  const base = plano(nota);
  const suyas = new Set(cifras(nota));
  const buenas = consejo
    .split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡"“])/)
    .filter((o) => {
      const p = plano(o);
      return (
        !VACIO.test(p) &&
        cifras(o).every((n) => suyas.has(n)) &&
        COMPROBABLE.every(([enConsejo, enNota]) => !enConsejo.test(p) || enNota.test(base))
      );
    });
  const texto = buenas.join(' ').trim();
  return texto.length >= 30 ? texto : undefined;
}
