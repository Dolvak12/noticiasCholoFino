import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import type { LLMProvider } from '../ai/provider.js';
import { asegurarCoherencia, causaSinRespaldo, mismoHecho } from '../editorial/coherencia.js';

const nota = (title: string, cuerpo: string): RewrittenArticle =>
  ({
    title, summary: cuerpo, keyPoints: [], bodyParagraphs: [cuerpo], factBox: [], sections: [], fbCaption: '',
    category: 'actualidad', zone: 'Azuay', badge: 'Vialidad', tags: [],
  }) as unknown as RewrittenArticle;

const VIDEO = {
  title: 'Cierre de la vía Cuenca - Molleturo y colocación de puente en San Vicente de Ponce Enríquez',
  texto: 'Informativo de la tarde. La vía Cuenca-Molleturo está cerrada. En San Vicente se coloca un puente.',
};
const MEZCLADA = nota(
  'Cierre total en la vía Cuenca-Molleturo por instalación de puente en Ponce Enríquez',
  'La circulación en la vía Cuenca-Molleturo permanece suspendida debido a la colocación de un puente en San Vicente.'
);
const LIMPIA = nota('Cierre total en la vía Cuenca-Molleturo este martes', 'La vía Cuenca-Molleturo permanece cerrada al tránsito.');
const llm = { name: 'extractive' } as unknown as LLMProvider;

describe('Dos noticias en un mismo titular', () => {
  it('detecta la causa que la fuente no dice y deja pasar la nota limpia', () => {
    assert.match(causaSinRespaldo(VIDEO, MEZCLADA) ?? '', /dos noticias distintas/);
    assert.equal(causaSinRespaldo(VIDEO, LIMPIA), null);
  });
  it('acepta la causa cuando la fuente sí la da', () => {
    const texto = 'La vía Cuenca-Molleturo tiene cierre total debido a la colocación de un puente en San Vicente.';
    assert.equal(causaSinRespaldo({ ...VIDEO, texto }, MEZCLADA), null);
    assert.equal(
      causaSinRespaldo(
        { title: 'Choque entre bus y camioneta deja dos heridos', texto: '' },
        nota('Dos heridos tras choque entre bus y camioneta', 'El choque ocurrió en la mañana.')
      ),
      null
    );
  });
  it('corrige una vez y, si sigue mal, no publica', async () => {
    const bien = await asegurarCoherencia(MEZCLADA, [], llm, async () => LIMPIA, VIDEO);
    assert.equal(bien.publicable, true);
    assert.equal(bien.article.title, LIMPIA.title);
    const mal = await asegurarCoherencia(MEZCLADA, [], llm, async () => MEZCLADA, VIDEO);
    assert.equal(mal.publicable, false);
  });
});

describe('Actualizaciones', () => {
  it('rechaza las dos que se pegaron en la nota equivocada', () => {
    assert.equal(
      mismoHecho(
        'Cuenca: Concejo Cantonal solicita informes para definir la situación de la Alcaldía',
        'Hospitales de Baños y El Valle, bajo revisión; su estado genera cruce entre Zamora y Peñaloza'
      ),
      false
    );
    assert.equal(
      mismoHecho(
        'Reformas al COIP endurecen sanciones por conducir bajo efectos del alcohol en Ecuador',
        'Asamblea aprueba reformas al Código Monetario'
      ),
      false
    );
  });
  it('acepta la continuación del mismo hecho', () => {
    assert.equal(mismoHecho('Incendio destruyó tres talleres en Mollobamba', 'Municipio asiste a afectados por incendio en Mollobamba'), true);
    assert.equal(mismoHecho('Cierre total en la vía Cuenca-Molleturo', 'Vía Cuenca-Molleturo reabre un carril'), true);
  });
});

it('un suceso local pide video aunque el ciclo tenga los videos apagados', () => {
  const src = readFileSync(new URL('../run.ts', import.meta.url), 'utf8');
  assert.ok(src.includes('(videoDeHechoDuro ||'));
  assert.ok(src.includes('videoDeHechoDuro || videoFeasibility.feasible'));
});
