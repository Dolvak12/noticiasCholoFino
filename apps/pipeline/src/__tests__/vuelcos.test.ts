import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { esHechoDuro } from '../editorial/hechosDuros.js';
import { esVuelco } from '../editorial/vuelcos.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import { distillBreakingSignal } from '../ingest/signalDistiller.js';
import { vigilarSucesos } from '../ingest/vigiaSucesos.js';
import { escenasParaResumen } from '../media/escenaTinta.js';
import { classifyIncidentDiagramArchetype } from '../media/incidentDiagramGenerator.js';

const TAHUAL = [
  'Camión se vuelca en el sector de Tahual, en Paute',
  'Un carro se acaba de volcar en la vía Gualaceo - Cuenca, sector Tahual. Circule con precaución',
  'Vehículo volcado en la vía a Paute',
  'Vuelco de una camioneta en Gualaceo',
];

describe('vuelcos', () => {
  it('el volcamiento de Tahual pasa todos los filtros, lo cuenten como lo cuenten', () => {
    for (const t of TAHUAL) {
      assert.ok(esHechoDuro(t), t);
      const s = distillBreakingSignal({ title: t, summary: t, link: 'https://www.facebook.com/x/posts/1', publishedAt: new Date().toISOString(), origin: 'rsshub-social' });
      assert.equal(s.tier, 'P0_CRIME_EMERGENCY', t);
      const archetype = classifyIncidentDiagramArchetype(t);
      assert.equal(archetype, 'traffic_crash', t);
      const e = escenasParaResumen({ archetype, title: t, dato: '', textoCompleto: t });
      // Un camión volcado se dibuja como camión, no como un auto cualquiera.
      assert.equal(e.hecho, /cami[oó]n\b/i.test(t) ? 'camion-parado' : 'vehiculo', t);
      assert.equal(e.volcado, true, t);
    }
  });

  it('no confunde a la gente que se vuelca ni a un volcán con un accidente', () => {
    for (const t of [
      'Cuencanos se vuelcan a las calles por el Pase del Niño',
      'Ciudadanos volcados en ayudar a los damnificados de Cuenca',
      'Conductores de buses se vuelcan a las calles de Cuenca',
      'Volcán Sangay emite ceniza sobre Cuenca y los carros se cubren de polvo',
      'El caso da un vuelco tras la audiencia en Cuenca',
    ]) assert.ok(!esVuelco(t), t);
  });

  it('asaltos y balaceras en barrios de Cuenca cuentan como hechos duros', () => {
    assert.ok(esHechoDuro('Asalto a mano armada en Totoracocha'));
    assert.ok(esHechoDuro('Balacera en Yanuncay deja un herido'));
  });

  it('una /alerta de la redacción despierta al motor una sola vez', async () => {
    const raiz = mkdtempSync(resolve(tmpdir(), 'chf-'));
    const store = { isDuplicate: () => ({ duplicate: false }) } as unknown as Parameters<typeof vigilarSucesos>[1];
    const alerta = { title: TAHUAL[0], link: 'https://cholofino.com/denuncias/#editorial-tip-1' } as RawNewsItem;
    const op = { leer: async () => [], alertas: async () => [alerta] };
    const t = Date.now();
    assert.equal((await vigilarSucesos(raiz, store, { ...op, ahora: t })).length, 1);
    assert.ok(existsSync(resolve(raiz, 'apps/pipeline/out/wake-urgent')));
    assert.equal((await vigilarSucesos(raiz, store, { ...op, ahora: t + 11 * 60_000 })).length, 0);
  });
});
