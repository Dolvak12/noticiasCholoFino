import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { leerContratos, preguntasDe, type Contrato } from '@cholofino/shared';
import { evaluateEditorialGuard } from '../ai/guard.js';
import { acusacionesSinRespaldo, hablaDeDineroPublico } from '../editorial/dineroPublico.js';
import { hallazgosDeRedaccion } from '../editorial/redaccion.js';
import { enMinusculas, esDelCantonCuenca, esPersonaNatural, fichaDe, type Registro } from '../ingest/sercop.js';

const CONFIG = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../../apps/web/src/content/contratos.json'), 'utf-8'));
const nota = (title: string, cuerpo = 'El contrato público fue adjudicado por el Municipio de Cuenca.') => ({ title, summary: 'Contrato público de Cuenca.', bodyParagraphs: [cuerpo] });

/** Registro real de ETAPA EP, recortado (SERCOP, 29 dic 2026). */
const ETAPA: Registro = {
  ocid: 'ocds-5wno2w-SIE-ETAPA-2026-01-312203',
  buyer: { id: 'EC-RUC-0160050020001-312203', name: 'Empresa Pública Municipal de Telecomunicaciones, Agua Potable, Alcantarillado y Saneamiento de Cuenca ETAPA EP' },
  parties: [{ id: 'EC-RUC-0160050020001-312203', address: { region: 'AZUAY', locality: 'CUENCA' } }],
  tender: {
    title: 'SIE-ETAPA-2026-01-312203',
    description: 'ARRENDAMIENTO DE EQUIPOS INFORMÁTICOS PARA EL DESARROLLO DE LAS ACTIVIDADES ADMINISTRATIVAS',
    procurementMethod: 'open',
    procurementMethodDetails: 'Subasta Inversa Electrónica',
    numberOfTenderers: 5,
    lots: [{ value: { amount: 8526051.31 } }],
  },
  awards: [{ id: 'a', date: '2026-04-16T09:59:21-05:00', value: { amount: 8080138.53 }, suppliers: [{ id: 'EC-RUC-0190078825001-67664', name: 'REPYCOM C. LTDA' }] }],
  contracts: [{ awardID: 'a', dateSigned: '2026-05-14T00:00:00-05:00', period: { endDate: '2030-09-11T00:00:00-05:00' } }],
};

describe('Dinero público: contar sin acusar', () => {
  it('una acusación propia no pasa, y la misma con quien la hace sí', () => {
    for (const t of ['Sobreprecio en el contrato de las luminarias de Cuenca', 'Contrato a dedo para la feria de Cuenca']) {
      assert.equal(acusacionesSinRespaldo(nota(t)).length, 1, t);
    }
    for (const t of ['Contraloría halla sobreprecio en el contrato de las luminarias', 'Concejal denuncia un contrato a dedo para la feria', 'Fiscalía investiga peculado en contratos de Cañar']) {
      assert.deepEqual(acusacionesSinRespaldo(nota(t)), [], t);
    }
  });

  it('también mira el texto de Facebook y el guion del video', () => {
    const n = { ...nota('ETAPA alquila computadoras'), fbCaption: 'Otro contrato amarrado en Cuenca.', videoScript: { hook: '¿Se robaron el dinero de las computadoras?' } };
    assert.equal(acusacionesSinRespaldo(n).length, 2);
  });

  it('los datos firmes y las notas de otros temas no se tocan', () => {
    assert.deepEqual(acusacionesSinRespaldo(nota('ETAPA alquila computadoras por 8,08 millones', 'El contrato público se adjudicó con un solo participante.')), []);
    assert.deepEqual(acusacionesSinRespaldo({ title: 'Saquearon un local en Azogues', summary: 'Robo en Azogues.', bodyParagraphs: ['Desconocidos saquearon un local.'] }), []);
    assert.equal(hablaDeDineroPublico('Cierre de la vía Cuenca-Molleturo'), false);
    assert.equal(hablaDeDineroPublico('El SERCOP publicó la licitación'), true);
  });

  it('la compuerta la detiene y antes el redactor recibe el aviso para corregirla', () => {
    const p = 'El contrato público de Cuenca fue adjudicado por el Municipio para cambiar las luminarias de varios barrios de la ciudad durante este año. ';
    const articulo = {
      ...nota('Sobreprecio en el contrato de luminarias de Cuenca'),
      bodyParagraphs: Array.from({ length: 9 }, () => p),
      keyPoints: [], category: 'politica', zone: 'Cuenca', badge: 'Cuenca', tags: ['cuenca'], fbCaption: 'Contrato de luminarias en Cuenca.',
    } as unknown as Parameters<typeof evaluateEditorialGuard>[1];
    const raw = { link: 'https://www.cuenca.gob.ec/x', sourceType: 'official', title: '', rawSummary: '' } as unknown as Parameters<typeof evaluateEditorialGuard>[0];
    assert.match(evaluateEditorialGuard(raw, articulo).reason ?? '', /Acusación sin decir quién/);
    assert.equal(evaluateEditorialGuard(raw, { ...articulo, title: 'Cuenca contrata el cambio de luminarias en varios barrios' }).approved, true);
    assert.ok(hallazgosDeRedaccion(articulo).some((h) => h.startsWith('Acusación sin respaldo')));
  });
});

describe('Contratos del SERCOP', () => {
  it('lee el registro real', () => {
    const f = fichaDe(ETAPA)!;
    assert.equal(f.codigo, 'SIE-ETAPA-2026-01');
    assert.equal(f.adjudicado, 8080138.53);
    assert.equal(f.participantes, 5);
    assert.equal(f.proveedor, 'Repycom C. LTDA');
    assert.equal(f.terminaPlazo, '2030-09-11');
    assert.deepEqual(preguntasDe(f, '2026-12-29'), []);
  });

  it('nunca publica el nombre de una persona natural', () => {
    assert.equal(esPersonaNatural('EC-RUC-0102030405001-1'), true);
    assert.equal(esPersonaNatural(undefined), true);
    // Así está escrito en el SERCOP el RUC de ETAPA cuando es proveedor: con un dígito de más.
    assert.equal(esPersonaNatural('EC-RUC-01600500200011-319914'), false);
    const f = fichaDe({ ...ETAPA, awards: [{ ...ETAPA.awards![0]!, suppliers: [{ id: 'EC-RUC-0102030405001-1', name: 'PERSONA DE PRUEBA' }] }] })!;
    assert.equal(f.proveedor, undefined);
    assert.doesNotMatch(JSON.stringify(f), /persona de prueba/i);
  });

  it('sin adjudicación o fuera de Cuenca no hay ficha', () => {
    assert.equal(fichaDe({ ...ETAPA, awards: [] }), null);
    assert.equal(fichaDe({ ...ETAPA, parties: [{ id: ETAPA.buyer!.id!, address: { region: 'GUAYAS', locality: 'GUAYAQUIL' } }] }), null);
    assert.equal(fichaDe({ ...ETAPA, parties: [{ id: ETAPA.buyer!.id!, address: { region: 'AZUAY', locality: 'GUALACEO' } }] }), null);
  });

  it('solo entra lo del cantón Cuenca, aunque la oficina esté en la ciudad', () => {
    const c = (entidad: string, objeto: string, localidad = 'CUENCA') => esDelCantonCuenca({ region: 'AZUAY', localidad, entidad, objeto });
    assert.equal(c('EMAC EP', 'Recolección de desechos sólidos'), true);
    assert.equal(c('GOBIERNO PROVINCIAL DEL AZUAY', 'Mantenimiento de la vía Tarqui - Victoria del Portete'), true);
    assert.equal(c('GOBIERNO PROVINCIAL DEL AZUAY', 'Mantenimiento de la vía Paute - Guachapala'), false);
    assert.equal(c('GOBIERNO PROVINCIAL DEL AZUAY', 'Compra de vehículos'), false);
    assert.equal(c('CENTROSUR', 'Redes eléctricas en el cantón Nabón'), false);
    assert.equal(c('GAD MUNICIPAL', 'Feria con delegación de Cuenca', 'GUALACEO'), false);
    assert.equal(esDelCantonCuenca({ region: 'CAÑAR', localidad: 'AZOGUES', entidad: 'EMAPAL', objeto: 'Agua potable' }), false);
  });

  it('las preguntas salen de un dato y no insinúan un delito', () => {
    const f = fichaDe(ETAPA)!;
    const textos = [{ ...f, participantes: 1 }, { ...f, modalidad: 'directa' }, { ...f, terminaPlazo: '2026-10-01' }].flatMap((c) => preguntasDe(c as Contrato, '2026-12-29'));
    assert.equal(textos.length, 3);
    assert.doesNotMatch(JSON.stringify(textos), /sobreprecio|corrup|a dedo|irregular|rob/i);
  });

  it('los contratos del sitio pasan la revisión', () => {
    const { datos, errores } = leerContratos(CONFIG);
    assert.deepEqual(errores, []);
    assert.equal(datos!.contratos.length, CONFIG.contratos.length);
  });

  it('pasa a minúsculas sin romper las siglas', () => {
    assert.equal(enMinusculas('GOBIERNO AUTONOMO DESCENTRALIZADO MUNICIPAL DEL CANTON CUENCA'), 'Gobierno Autónomo Descentralizado Municipal del Cantón Cuenca');
    assert.equal(enMinusculas('EMPRESA PUBLICA EMAC EP'), 'Empresa Pública EMAC EP');
  });
});
