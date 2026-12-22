import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  bloqueAntecedentes,
  buscarAntecedentes,
  dicenLoMismo,
  extensionSegunDossier,
  hallazgosDeRedaccion,
  pulirNota,
  quitarDudaAbsurda,
} from '../editorial/redaccion.js';
import { paraphraseArticle, repararForma, RewrittenArticleSchema } from '../ai/paraphraser.js';
import { buildMarkdownBody } from '../publish/webPublisher.js';
import type { LLMProvider } from '../ai/provider.js';

const REPO = resolve(import.meta.dirname, '../../../..');

const nota = {
  bodyParagraphs: [
    'La EMOV comenzó este lunes los controles a motos con dos ocupantes en Cuenca. Se recomienda circular con precaución y portar los documentos.',
    'La ordenanza fija una multa de 72 dólares y la retención de la moto por siete días.',
  ],
  sections: [
    { heading: 'Antecedentes y cronología verificada', paragraphs: ['La norma está vigente desde el 16 de diciembre en todo el cantón.'] },
    { heading: 'Multa de $72 y moto retenida siete días', paragraphs: ['El pago se hace en las oficinas de la EMOV en Cuenca.'] },
  ],
  factBox: [
    { label: 'Multa', value: '$72' },
    { label: 'Retención', value: '7 días' },
    { label: 'Cifra clave', value: 'Pendiente de balance oficial' },
  ],
};

describe('redacción de notas', () => {
  it('señala subtítulos de plantilla, frases vacías y fichas sin dato, y no toca los propios', () => {
    const h = hallazgosDeRedaccion(nota).join('\n');
    assert.match(h, /Antecedentes y cronología verificada/);
    assert.match(h, /circular con precaución/);
    assert.match(h, /Pendiente de balance oficial/);
    assert.doesNotMatch(h, /Multa de \$72 y moto/);
  });

  it('la limpieza solo quita: conserva los datos y los mínimos del esquema', () => {
    const limpia = pulirNota(nota);
    assert.equal(limpia.bodyParagraphs[0], 'La EMOV comenzó este lunes los controles a motos con dos ocupantes en Cuenca.');
    assert.equal(limpia.bodyParagraphs[1], nota.bodyParagraphs[1]);
    assert.deepEqual(limpia.factBox.map((f) => f.label), ['Multa', 'Retención']);
    const corta = pulirNota({ ...nota, factBox: nota.factBox.slice(1) });
    assert.equal(corta.factBox.length, 2);
  });

  it('quita la duda de lo que sí ocurrió y la deja donde corresponde', () => {
    assert.equal(quitarDudaAbsurda('Vías de Azuay operan con paso parcial tras derrumbes preliminares por lluvias'), 'Vías de Azuay operan con paso parcial tras derrumbes por lluvias');
    assert.equal(quitarDudaAbsurda('Hay constantes deslizamientos presuntos de material y un estimado preliminar de 20 equipos.'), 'Hay constantes deslizamientos de material y unos 20 equipos.');
    for (const t of ['Dos detenidos por presunto robo.', 'Según el informe preliminar, hubo tres heridos.', 'Investigan un presunto incendio provocado.', 'La causa preliminar es una fuga de gas.'])
      assert.equal(quitarDudaAbsurda(t), t);
  });

  it('pide menos palabras cuando el dossier trae poco', () => {
    assert.ok(extensionSegunDossier('dato '.repeat(80)).max <= 260);
    assert.equal(extensionSegunDossier('dato '.repeat(900)).max, 680);
  });

  it('encuentra la nota propia sobre el mismo tema y descarta las de otro', () => {
    const raiz = mkdtempSync(resolve(tmpdir(), 'chf-'));
    const dir = resolve(raiz, 'apps/web/src/content/news');
    mkdirSync(dir, { recursive: true });
    const escribir = (slug: string, title: string, summary: string, fecha: string) =>
      writeFileSync(resolve(dir, `${slug}.md`), `---\nslug: ${slug}\ntitle: "${title}"\nsummary: "${summary}"\npublishedAt: ${fecha}\nkeyPoints:\n  - "La multa es del 15% del salario básico."\n---\n\nTexto.\n`);
    escribir('ordenanza', 'Cuenca: Ordenanza que prohíbe dos personas en moto ya está vigente', 'La norma restringe a los acompañantes u ocupantes en motocicletas.', '2026-12-17T10:00:00Z');
    escribir('asalto', 'Menor de edad fue víctima de asalto por sujetos en motocicleta', 'Ocurrió en Huizhil.', '2026-12-15T10:00:00Z');
    escribir('vieja', 'Ordenanza que prohíbe dos ocupantes en moto entra a debate', 'Los ocupantes en motocicletas.', '2026-06-01T10:00:00Z');
    const rubros = ['Feria', 'Concierto', 'Museo', 'Mercado', 'Escuela', 'Parque', 'Piscina', 'Biblioteca', 'Teatro', 'Cosecha'];
    for (let i = 0; i < 60; i++) escribir(`otra-${i}`, `${rubros[i % 10]} abre sus puertas`, `Visita gratuita numero${i}.`, '2026-12-18T10:00:00Z');
    const lista = buscarAntecedentes(
      raiz,
      { title: 'Arrancan operativos a dos ocupantes en moto por ordenanza', summary: 'La EMOV controla motocicletas con acompañantes.' },
      { ahora: new Date('2026-12-22T12:00:00Z') }
    );
    assert.deepEqual(lista.map((a) => a.slug), ['ordenanza']);
    assert.match(bloqueAntecedentes(lista), /2026-12-17.*prohíbe dos personas en moto.*15%/s);
  });

  it('el redactor recibe los antecedentes, la extensión y las reglas, y devuelve la nota limpia', async () => {
    let enviado = '';
    const llm = {
      name: 'simulado',
      generateJson: async (m: Array<{ content: string }>) => {
        enviado = m.map((x) => x.content).join('\n');
        return JSON.stringify({
          title: 'EMOV controla motos con dos ocupantes en Cuenca',
          summary: 'Los controles empezaron este lunes; la multa es de 72 dólares y la moto queda retenida.',
          keyPoints: ['Los controles empezaron este lunes.', 'La multa es de 72 dólares.', 'La moto queda retenida siete días.'],
          bodyParagraphs: [...nota.bodyParagraphs, 'Los agentes recorren las avenidas Loja y de las Américas desde las siete de la mañana.', 'Los familiares directos tienen una excepción si llevan documentos que lo prueben.'],
          sections: nota.sections,
          factBox: nota.factBox,
          citizenImpact: 'Si viajas con un familiar directo, lleva un documento que pruebe el parentesco.',
          category: 'actualidad',
          zone: 'Cuenca',
          badge: 'Movilidad',
          tags: ['cuenca', 'emov'],
          fbCaption: 'La EMOV ya controla motos con dos ocupantes en Cuenca. La multa es de 72 dólares.',
          videoScript: { hook: 'Ya hay controles a motos en Cuenca.', narration: 'La EMOV controla desde este lunes a las motos que llevan dos personas en Cuenca. La multa es de 72 dólares.', visualQueries: ['motorcycle traffic', 'city street'] },
          imagePrompt: 'Motorcycle on a colonial street in Cuenca, Ecuador, morning light',
        });
      },
    } as unknown as LLMProvider;
    const raw = {
      sourceId: 'x', sourceName: 'EMOV', sourceType: 'official', defaultCategory: 'actualidad', defaultZone: 'Cuenca',
      title: 'Operativos a dos ocupantes en moto', link: 'https://www.emov.gob.ec/x', publishedAt: '2026-12-22T10:00:00Z',
      rawSummary: 'La EMOV inició operativos a motocicletas con dos ocupantes en Cuenca.',
    } as unknown as Parameters<typeof paraphraseArticle>[0];
    const r = await paraphraseArticle(raw, llm, undefined, [
      { slug: 'a', fecha: '2026-12-17', title: 'Ordenanza que prohíbe dos personas en moto ya está vigente', summary: 'Rige.', keyPoints: [] },
    ]);
    assert.match(enviado, /LO QUE CHOLOFINO YA PUBLICÓ[\s\S]*prohíbe dos personas en moto/);
    assert.match(enviado, /entre 200 y 260 palabras/);
    assert.match(enviado, /ningún consejo puede invitar a incumplirla/);
    assert.ok(!r.factBox?.some((f) => /pendiente/i.test(f.value)));
    assert.ok(!r.bodyParagraphs[0].includes('precaución'));
  });

  it('una nota corta y buena no se pierde por la forma', () => {
    const corta = {
      title: 'Incendio destruyó tres talleres en Mollobamba, en Cuenca',
      summary: 'El fuego consumió tres talleres y un inmueble; Bomberos de Cuenca lo controló en la madrugada.',
      keyPoints: ['Tres talleres destruidos.', 'Un inmueble afectado.'],
      bodyParagraphs: [
        'Un incendio destruyó tres talleres en Mollobamba. Ocurrió en la madrugada de este martes. Bomberos de Cuenca llegó con seis unidades. No hay personas heridas.',
        'La causa está en investigación, según Bomberos. La vía quedó habilitada a las siete de la mañana.',
      ],
      sections: [{ heading: 'Seis unidades de Bomberos', paragraphs: ['El trabajo duró cuatro horas y evitó que el fuego pasara a las viviendas vecinas.'] }],
      factBox: [{ label: 'Unidades', value: '6' }],
      citizenImpact: 'Vía abierta.',
      category: 'actualidad', zone: 'Cuenca', badge: 'Emergencia', tags: ['cuenca', 'bomberos'],
      fbCaption: 'Un incendio destruyó tres talleres en Mollobamba, en Cuenca.',
    };
    assert.equal(RewrittenArticleSchema.safeParse(corta).success, false);
    const r = RewrittenArticleSchema.parse(repararForma(corta));
    assert.ok(r.bodyParagraphs.length >= 4);
    assert.equal(r.sections, undefined);
    const original = [...corta.bodyParagraphs, ...corta.sections[0]!.paragraphs].join(' ').split(/\s+/).sort();
    assert.deepEqual(r.bodyParagraphs.join(' ').split(/\s+/).sort(), original);
    assert.equal(RewrittenArticleSchema.safeParse(repararForma({ ...corta, bodyParagraphs: [] })).success, false);
  });

  it('un campo fuera de formato no tumba un hecho duro y nada se inventa', () => {
    const cuerpo = [
      'Un incendio destruyó tres talleres en Mollobamba durante la madrugada de este martes.',
      'Bomberos de Cuenca informó que llegó con seis unidades y controló el fuego en cuatro horas.',
      'La causa está en investigación, según el reporte preliminar de la institución.',
      'La vía quedó habilitada a las siete de la mañana, señaló la EMOV.',
    ];
    const r = RewrittenArticleSchema.parse(
      repararForma(
        {
          title: 'Incendio destruyó tres talleres en Mollobamba',
          summary: 'Incendio en Mollobamba.',
          keyPoints: [],
          bodyParagraphs: cuerpo,
          category: 'Sucesos', zone: 'Baños', badge: 'Emergencia en la parroquia Baños de Cuenca', tags: ['cuenca', 'bomberos'],
          fbCaption: '',
        },
        { category: 'actualidad', zone: 'Cuenca' }
      )
    );
    assert.equal(r.category, 'actualidad');
    assert.equal(r.zone, 'Cuenca');
    assert.ok(r.badge.length <= 26 && 'Emergencia en la parroquia Baños de Cuenca'.startsWith(r.badge));
    assert.deepEqual(r.keyPoints, cuerpo.slice(0, 2));
    assert.ok(cuerpo.includes(r.summary));
    assert.ok(r.fbCaption.includes(cuerpo[0]!));
  });

  it('la web publica los párrafos 2 en adelante sin repetir lo que ya dicen las secciones', () => {
    const md = buildMarkdownBody(
      [nota.bodyParagraphs[0], nota.bodyParagraphs[1], 'La norma rige desde el 16 de diciembre en todo el cantón Cuenca y está vigente.'],
      nota.sections
    );
    assert.match(md, /multa de 72 dólares/);
    assert.equal(md.match(/16 de diciembre/g)?.length, 1);
    assert.ok(md.indexOf('multa de 72') < md.indexOf('## '));
    assert.ok(!dicenLoMismo(nota.bodyParagraphs[0], nota.bodyParagraphs[1]));
  });

  it('ningún redactor vuelve a ofrecer subtítulos de plantilla como modelo', () => {
    for (const f of ['apps/pipeline/src/ai/paraphraser.ts', 'apps/pipeline/src/runYoutube.ts', 'api/cron-news.ts']) {
      assert.doesNotMatch(
        readFileSync(resolve(REPO, f), 'utf-8'),
        /"heading": "(?:Los hechos|Contexto|Qué (?:pasó|implica)|Las cifras|Antecedentes|Plazos|Puntos clave)/,
        f
      );
    }
  });
});
