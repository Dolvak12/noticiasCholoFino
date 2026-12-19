import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EDITORIAL_BENCHMARK_DISCLAIMER,
  evaluateEditorialQuality,
} from '../editorial/qualityBenchmark.js';

const ROOT = path.resolve(process.cwd(), '../..');

describe('PR #132 — Fase 1: Recuperación editorial histórica y benchmark de calidad', () => {
  it('califica con grado A una nota hiperlocal bien atribuida y sin clichés de IA', () => {
    const report = evaluateEditorialQuality({
      title: 'Cuenca: ETAPA EP programa corte de agua en el sector Monay por 6 horas',
      summary:
        'El mantenimiento preventivo en la red matriz de Monay suspenderá el servicio este martes 20 de diciembre entre las 08:00 y las 14:00.',
      keyPoints: [
        'Suspensión temporal entre 08:00 y 14:00 en Monay y sectores aledaños.',
        'ETAPA EP desplegará tanqueros para centros de salud y escuelas.',
        'El servicio se restablecerá de forma gradual desde las 14:30.',
      ],
      bodyParagraphs: [
        'ETAPA EP informó que este martes 20 de diciembre realizará trabajos de empalme en la red matriz de agua potable del sector Monay, en Cuenca. La intervención técnica obligará a suspender el servicio durante seis horas.',
        'Según el reporte técnico de la entidad municipal, el corte regirá entre las 08:00 y las 14:00 en tramos comprendidos entre la avenida González Suárez y la calle Paseo de los Cañaris. Equipos de campo permanecerán en el sitio para acelerar la reapertura.',
        'Durante la jornada, la empresa indicó que mantendrá dos tanqueros operativos para abastecer a unidades educativas y centros de salud priorizados. Los residentes que necesiten asistencia pueden comunicarse a la línea 100.',
        'La recuperación de la presión en las partes altas de Monay tomará hasta 90 minutos tras concluir la maniobra. Las autoridades recomiendan almacenar agua únicamente para consumo básico.',
      ],
      sections: [
        {
          heading: 'Los hechos principales',
          paragraphs: [
            'La empresa municipal confirmó que los trabajos corresponden al reemplazo de una válvula de 250 milímetros para reducir fugas en el este de la ciudad.',
          ],
        },
        {
          heading: 'Qué implica para la ciudadanía',
          paragraphs: [
            'Los hogares y comercios de Monay deben prever reserva de agua antes de las 08:00 y verificar que las llaves permanezcan cerradas durante la maniobra.',
          ],
        },
      ],
      factBox: [
        { label: 'Zona / Sector', value: 'Monay, Cuenca' },
        { label: 'Entidad / Vocero', value: 'ETAPA EP' },
        { label: 'Horario', value: '08:00 a 14:00 (20 de diciembre)' },
        { label: 'Atención ciudadana', value: 'Línea 100' },
      ],
      citizenImpact:
        'Almacene agua para consumo esencial antes de las 08:00 y considere que la presión se normalizará de manera progresiva hasta las 15:30.',
      locationQuery: 'Monay, Cuenca',
      category: 'actualidad',
      zone: 'Cuenca',
      sources: [{ name: 'ETAPA EP', url: 'https://www.etapa.net.ec' }],
    });

    assert.equal(report.grade, 'A');
    assert.ok(report.score >= 85, `score esperado >=85, obtenido ${report.score}`);
    assert.equal(report.requiresHumanReview, false);
    assert.equal(report.safetyFlags.length, 0);
    assert.equal(report.disclaimer, EDITORIAL_BENCHMARK_DISCLAIMER);
  });

  it('penaliza clichés de IA, clickbait, menciones a medios externos y falta de estructura', () => {
    const report = evaluateEditorialQuality({
      title: 'NO VAS A CREER ESTE IMPERDIBLE ANUNCIO QUE REVOLUCIONA LA CIUDAD',
      summary: 'En un mundo cada vez más complejo, cabe destacar que todo cambió.',
      bodyParagraphs: [
        'Según El Mercurio, no es solo un cambio, es un hito histórico indignante y escandaloso que revoluciona todo sin lugar a dudas.',
      ],
    });

    assert.ok(report.score < 55, `score esperado <55, obtenido ${report.score}`);
    assert.equal(report.grade, 'D');
    assert.equal(report.requiresHumanReview, true);
    assert.equal(report.indicators.readability.status, 'fail');
    assert.ok(report.indicators.headlinePrecision.score <= 5);
    assert.ok(report.indicators.sourceAttribution.score <= 6);
    assert.ok(report.recommendations.length >= 3);
  });

  it('activa bandera de revisión humana ante posible identificación de menor o placa vehicular', () => {
    const report = evaluateEditorialQuality({
      title: 'Policía Nacional reporta operativo tras incidente en el centro de Cuenca',
      summary: 'Un vehículo ABC-1234 fue retenido durante la madrugada tras un procedimiento.',
      bodyParagraphs: [
        'Un adolescente llamado Carlos Pérez fue aprehendido junto al vehículo de placas ABC-1234 en Cuenca.',
        'La Policía Nacional indicó que el procedimiento se ejecutó cerca del Parque Calderón.',
        'No se reportaron heridos en el sector durante la intervención.',
        'Las autoridades recomiendan circular con precaución.',
      ],
      sources: [{ name: 'Policía Nacional' }],
    });

    assert.equal(report.requiresHumanReview, true);
    assert.equal(report.indicators.minorAndSensitiveSafety.score, 0);
    assert.ok(report.safetyFlags.some((f) => /menor/i.test(f)));
    assert.ok(report.safetyFlags.some((f) => /placa/i.test(f)));
  });

  it('refuerza en paraphraser.ts separación fáctica, discrepancias entre fuentes y protección de menores', () => {
    const paraphraserSrc = fs.readFileSync(
      path.join(ROOT, 'apps/pipeline/src/ai/paraphraser.ts'),
      'utf8'
    );
    assert.match(paraphraserSrc, /Separa SIEMPRE hechos verificados de versiones oficiales/i);
    assert.match(paraphraserSrc, /PROTECCIÓN DE MENORES Y VÍCTIMAS/i);
    assert.match(paraphraserSrc, /se contradicen/i);
  });
});
