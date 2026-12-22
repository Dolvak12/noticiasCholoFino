import sharp from 'sharp';

/**
 * Estilo "tinta sobre papel crema": un edificio u objeto simbólico al centro, pocos objetos
 * pequeños sobre una línea de horizonte y mucho aire. Todo lo del estilo vive aquí para que
 * ninguna instrucción de foto callejera (ADN de Cuenca, 35 mm, buses) se vuelva a mezclar.
 */

/** Va primero y es corto: los modelos rápidos recortan la instrucción a unos 460 caracteres. */
export const TINTA_ESTILO =
  'Minimalist hand-drawn pen-and-ink and flat gouache watercolor editorial illustration on plain warm cream paper (#FAF3E0), thin black ink outlines';

export const TINTA_CIERRE =
  'Muted terracotta red, ochre, sage green and slate blue accents, one thin horizon line, large empty cream margins, no people, plain blank covers and blank walls';

export function construirPromptTinta(escena: string, vertical = false): string {
  const limpia = escena
    .replace(/["“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:]+$/, '')
    .slice(0, 230);
  const encuadre = vertical ? '. Vertical 9:16, subject in the upper middle, lower third left empty' : '';
  return `${TINTA_ESTILO}. ${limpia}. ${TINTA_CIERRE}${encuadre}`;
}

/** Encargo para el redactor de escenas: qué dibujar, nunca cómo fotografiarlo. */
export function encargoEscenaTinta(input: {
  title: string;
  summary?: string;
  zone?: string;
  variante?: 'primary' | 'secondary' | 'tertiary';
  banco?: string;
}): string {
  const variante =
    input.variante === 'secondary'
      ? 'Choose ONE symbolic object of the story seen up close, not a building.'
      : input.variante === 'tertiary'
        ? 'Choose a small landscape or a pair of objects, different from a facade.'
        : 'Choose one centered building or object, with 3 to 5 small related objects around it.';
  return `Headline: ${input.title}
Summary: ${(input.summary || '').slice(0, 260)}
Place: ${input.zone || 'Cuenca, Ecuador'}${input.banco ? `\nReal place to draw: ${input.banco}` : ''}

Describe in 18 to 30 English words WHAT to draw for a minimalist editorial ink drawing that symbolizes this specific story. ${variante} Everything rests on one horizon line. No people, no faces, no flags, no signs, no readable writing. Include a vehicle only if the story is about that vehicle. Do not mention style, colors, camera, light or streets. Output ONLY the description.`;
}

const PALABRAS_DE_FOTO =
  /\b(photo\w*|photojournalis\w*|35mm|camera|lens|street-level|documentary|storefronts?|utility poles?|overcast|asphalt|curbs?)\b/i;

/** Una escena que vuelve a pedir una foto de calle no sirve para este estilo. */
export function escenaSirveParaTinta(escena: string): boolean {
  const t = escena.trim();
  return t.length >= 25 && !PALABRAS_DE_FOTO.test(t);
}

/** Redibuja en tinta una foto real del banco de Cuenca. */
export function promptTintaDesdeBanco(prompt: string): string {
  return `Redraw only the main building or landmark of image 1 as a simplified ink drawing, keeping its recognizable shape, and discard the photo background, cars, people, cables and signs, leaving plain cream paper instead: ${prompt}`.slice(
    0,
    1150
  );
}

/**
 * Comprueba sin IA que salió un dibujo sobre papel crema y no una foto: mide cuánto de la
 * imagen es fondo claro y cálido. El ejemplo de referencia pasa de 80 %; las fotos del banco no pasan de 9 %.
 */
export async function proporcionPapelCrema(img: Buffer): Promise<number> {
  const { data, info } = await sharp(img)
    .resize(96, 96, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let papel = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    if (r >= 215 && g >= 205 && b >= 175 && r >= b + 6 && r - b <= 70) papel += 1;
  }
  return papel / (info.width * info.height);
}

export const MINIMO_PAPEL_CREMA = 0.55;
