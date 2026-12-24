import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ZoneSchema, isCuencaAzuayOrHighImpact, scoreCuencaAzuayRelevance } from '@cholofino/shared';
import { inferZoneFromHeadlineAndBody, inferZoneFromText, repararForma } from '../ai/paraphraser.js';
import { OFFICIAL_SOURCES } from '../config/sources.js';

describe('Asignación de zona Cañar para La Troncal y cantones cañarenses', () => {
  it('ZoneSchema acepta "Cañar" junto con las zonas existentes', () => {
    assert.equal(ZoneSchema.parse('Cañar'), 'Cañar');
    assert.deepEqual(ZoneSchema.options, ['Cuenca', 'Azuay', 'Cañar', 'Quito', 'Guayaquil', 'Ecuador']);
  });

  it('inferZoneFromText asigna "Cañar" a La Troncal y a los demás cantones de Cañar', () => {
    assert.equal(
      inferZoneFromText(
        'Cinco presuntos implicados en extorsión y robo son detenidos en La Troncal',
        'Azuay'
      ),
      'Cañar'
    );
    assert.equal(inferZoneFromText('Operativo policial en Azogues deja dos detenidos', 'Azuay'), 'Cañar');
    assert.equal(inferZoneFromText('Corte de agua programado en Biblián este viernes', 'Azuay'), 'Cañar');
    assert.equal(inferZoneFromText('Municipio de Déleg habilita vía rural', 'Azuay'), 'Cañar');
    assert.equal(inferZoneFromText('Accidente de tránsito en El Tambo', 'Azuay'), 'Cañar');
    assert.equal(inferZoneFromText('Obras viales en Suscal avanzan según cronograma', 'Azuay'), 'Cañar');
    assert.equal(inferZoneFromText('Cuerpo de Bomberos de Cañar atiende emergencia', 'Azuay'), 'Cañar');
  });

  it('inferZoneFromText mantiene Cuenca, Azuay, Quito, Guayaquil y Ecuador sin cambios', () => {
    assert.equal(inferZoneFromText('Desfile navideño en el Centro Histórico de Cuenca', 'Azuay'), 'Cuenca');
    assert.equal(inferZoneFromText('Cierre vial en Sayausí por deslizamiento', 'Azuay'), 'Cuenca');
    assert.equal(inferZoneFromText('Feria artesanal en Gualaceo este fin de semana', 'Ecuador'), 'Azuay');
    assert.equal(inferZoneFromText('Asamblea Nacional aprueba reforma en Quito', 'Ecuador'), 'Quito');
    assert.equal(inferZoneFromText('Operativo en el puerto de Guayaquil', 'Ecuador'), 'Guayaquil');
    assert.equal(inferZoneFromText('Ministerio anuncia medidas económicas nacionales', 'Ecuador'), 'Ecuador');
  });

  it('repararForma corrige zone "Azuay" o "Ecuador" a "Cañar" cuando la nota es de La Troncal o Azogues', () => {
    const laTroncal = {
      title: 'Cinco presuntos implicados en extorsión y robo son detenidos en La Troncal',
      summary:
        'Cinco personas fueron aprehendidas en el cantón La Troncal tras un asalto armado a un local de comida que dejó un panfleto extorsivo.',
      bodyParagraphs: [
        'Cinco personas fueron aprehendidas en el cantón La Troncal, provincia de Cañar, según el reporte oficial.',
        'La Policía Nacional indicó que se recuperó una motocicleta y se interceptó un vehículo.',
        'Un panfleto con mensaje extorsivo fue entregado a las autoridades para investigación.',
        'Los detenidos quedaron a órdenes de la justicia mientras continúan las diligencias.',
      ],
      factBox: [
        { label: 'Zona exacta', value: 'Cantón La Troncal, provincia de Cañar' },
        { label: 'Entidad o vocero', value: 'Policía Nacional' },
      ],
      zone: 'Azuay',
      category: 'actualidad',
    };
    const fixed = repararForma(laTroncal, { category: 'actualidad', zone: 'Azuay' });
    assert.equal(fixed.zone, 'Cañar');

    const sinTilde = repararForma({ ...laTroncal, zone: 'Canar' }, { category: 'actualidad', zone: 'Ecuador' });
    assert.equal(sinTilde.zone, 'Cañar');

    const azuayPreservado = repararForma(
      {
        title: 'Obras viales avanzan en el cantón Gualaceo',
        summary: 'La Prefectura ejecuta trabajos de asfaltado en una vía rural del cantón Gualaceo, en Azuay.',
        zone: 'Azuay',
        category: 'actualidad',
      },
      { category: 'actualidad', zone: 'Azuay' }
    );
    assert.equal(azuayPreservado.zone, 'Azuay');
  });

  it('policy acepta notas de Cañar con defaultZone "Cañar" sin rechazarlas como internacionales', () => {
    const score = scoreCuencaAzuayRelevance('Corte de agua programado en Azogues este viernes', 'Cañar');
    assert.ok(score >= 2, `Se esperaba score >= 2, recibido ${score}`);

    const check = isCuencaAzuayOrHighImpact({
      title: 'Corte de agua programado en Azogues este viernes',
      rawSummary: 'La empresa municipal informó la suspensión temporal del servicio en varios sectores.',
      defaultZone: 'Cañar',
      sourceType: 'verified-media',
    });
    assert.equal(check.accepted, true);
    assert.ok(check.localScore >= 2);
  });

  it('el titular y el lugar del hecho mandan sobre menciones sueltas a Azogues o El Tambo', () => {
    assert.equal(
      inferZoneFromText('Choque contra poste en autopista Cuenca-Azogues', 'Cuenca'),
      'Cuenca'
    );
    assert.equal(
      inferZoneFromText('Congestión vehicular en el intercambiador de Gapal hacia Azogues', 'Cuenca'),
      'Cuenca'
    );
    assert.equal(
      inferZoneFromHeadlineAndBody(
        'Operativo de control en Cuenca deja tres detenidos',
        'El vehículo interceptado provenía de El Tambo y pasó previamente por Azogues.',
        'Azuay'
      ),
      'Cuenca'
    );
    assert.equal(
      inferZoneFromHeadlineAndBody(
        'Corte de agua programado en Azogues este viernes',
        'Usuarios que viajan a Cuenca deberán tomar previsiones.',
        'Cañar'
      ),
      'Cañar'
    );
    const gapalFixed = repararForma(
      {
        title: 'Choque contra poste en el intercambiador de Gapal',
        summary: 'El tránsito hacia Azogues registró congestión durante la mañana.',
        zone: 'Azuay',
        category: 'actualidad',
      },
      { category: 'actualidad', zone: 'Cuenca' }
    );
    assert.equal(gapalFixed.zone, 'Azuay');
  });

  it('fuentes específicas de Cañar y Azogues usan defaultZone "Cañar"', () => {
    for (const id of ['radar-policia-canar', 'primicias-azogues', 'primicias-canar', 'teleamazonas-azogues']) {
      const src = OFFICIAL_SOURCES.find((s) => s.id === id);
      assert.ok(src, `Falta fuente ${id}`);
      assert.equal(src.defaultZone, 'Cañar', `Se esperaba defaultZone 'Cañar' para ${id}`);
    }
  });

  it('un sector con el mismo nombre en otra ciudad no se vuelve Cuenca', () => {
    const casos: Array<[string, string]> = [
      ['Incendio en el Centro Histórico de Quito deja daños', 'Quito'],
      ['Balacera en Miraflores, Guayaquil, deja dos muertos', 'Guayaquil'],
      ['Accidente en Baños de Ambato', 'Ecuador'],
      ['Santa Ana de Manabí sin agua', 'Ecuador'],
      ['Feria en el Centro Histórico de Azogues', 'Cañar'],
      ['Aíslan a un menor en Azogues tras captura en Cuenca', 'Cañar'],
      ['Capturan en Cuenca a sospechoso buscado en Azogues', 'Cuenca'],
      ['Obras en el intercambiador de Gapal modifican el tránsito', 'Cuenca'],
    ];
    for (const [titular, zona] of casos) assert.equal(inferZoneFromText(titular, 'Ecuador'), zona, titular);
  });
});
