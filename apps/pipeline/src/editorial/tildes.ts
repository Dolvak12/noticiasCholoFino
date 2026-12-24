const sinTilde = (s: string) => s.normalize('NFD').replace(/[\u0300-\u0302\u0304-\u036f]/g, '').normalize('NFC');

/** Palabras que en una noticia siempre llevan tilde. */
const SIEMPRE = ['policía', 'policías', 'vía', 'vías', 'energía', 'alcaldía', 'fiscalía', 'categoría', 'compañía', 'tránsito', 'público', 'pública', 'vehículo', 'vehículos', 'kilómetro', 'kilómetros', 'sábado', 'miércoles', 'también', 'después', 'más', 'aquí', 'allí', 'así', 'según', 'través', 'además', 'están', 'será', 'serán', 'año', 'años', 'daño', 'daños', 'niño', 'niños', 'mañana', 'dólares', 'millón', 'información', 'atención', 'prevención', 'situación', 'investigación', 'camión', 'próximo', 'próxima', 'último', 'última', 'número', 'página', 'país'];
const PREGUNTAS: Record<string, string> = { como: 'cómo', que: 'qué', cual: 'cuál', cuales: 'cuáles', cuando: 'cuándo', donde: 'dónde', quien: 'quién', quienes: 'quiénes', cuanto: 'cuánto', cuanta: 'cuánta', cuantos: 'cuántos', cuantas: 'cuántas' };

const conCaja = (modelo: string, palabra: string) => (/^[A-ZÁÉÍÓÚÑ]/.test(modelo) ? palabra[0]!.toUpperCase() + palabra.slice(1) : palabra);

/**
 * Pone el "¿" que falta. El 24 de diciembre de 2026 un guion trajo "Conoces de otras zonas afectadas en Azuay?": el video
 * no la reconoció como pregunta y la mostró dos veces, una sobre fondo oscuro.
 */
export function abrirPreguntas(texto: string): string {
  return texto.replace(/(^|[.!?…]["»”)]*\s+)([^.!?…¿]*[^.!?…¿\s]\?)/g, (_, antes: string, frase: string) => `${antes}¿${frase}`);
}

/**
 * El 23 de diciembre de 2026 un video preguntó "Como frenar la delincuencia en la policia". Devuelve las tildes usando
 * las palabras de la propia nota y una lista corta; si una palabra existe de las dos formas, no se toca.
 */
export function devolverTildes(texto: string, referencia = ''): string {
  const formas = new Map<string, Set<string>>();
  const palabras: string[] = [...(referencia.toLowerCase().match(/[a-záéíóúüñ]+/g) ?? []), ...SIEMPRE];
  for (const p of palabras) {
    const k = sinTilde(p).replace(/ñ/g, 'n');
    formas.set(k, (formas.get(k) ?? new Set()).add(p));
  }
  return abrirPreguntas(texto)
    .replace(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/g, (p) => {
      if (/[áéíóúüñ]/i.test(p) || p === p.toUpperCase()) return p;
      const f = formas.get(p.toLowerCase());
      if (!f || f.size !== 1) return p;
      return conCaja(p, [...f][0]!);
    })
    // "¿Qué harias tu?" → "¿Qué harías tú?"
    .replace(/¿[^?]+\?/g, (q) =>
      q
        .replace(/\b(?!(?:varias|diarias|materias|secretarias|historias|ferias|ordinarias|necesarias|mercancias|primarias)\b)([a-z]+[aei]r|har|podr|tendr|vendr|pondr|querr|dir|sabr)ias\b/gi, '$1ías')
        .replace(/\btu(?=\s*\?)/gi, 'tú')
    )
    // Solo la palabra que abre la pregunta: "¿Crees que…?" no lleva tilde en "que".
    .replace(/(¿\s*(?:(?:y|a|de|en|con|por|para|desde|hasta)\s+)?)([a-záéíóú]+)/gi, (todo, antes: string, p: string) => {
      const bien = PREGUNTAS[p.toLowerCase()];
      return bien ? antes + conCaja(p, bien) : todo;
    });
}
