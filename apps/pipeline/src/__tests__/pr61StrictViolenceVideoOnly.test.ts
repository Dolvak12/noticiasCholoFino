import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isStrictVideoOnlyCrimeStory } from '../ingest/enricher.js';
import {
  countRegularDispatchedFacebookTodayEc,
  resolveOutboxVideoDispatchDecision,
  selectOutboxDispatchOrder,
} from '../publish/outboxPolicy.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

describe('PR #61 · Guard estricto Solo-Video en asaltos/robos/asesinatos/abusos y recuperación MP4', () => {
  it('isStrictVideoOnlyCrimeStory detecta robos, asaltos, asesinatos, tentativas y abusos pero excluye apps informativas', () => {
    assert.equal(
      isStrictVideoOnlyCrimeStory(
        'Robo de vehículo a pocos metros de una UPC en el sector de Barrial Blanco genera malestar ciudadano'
      ),
      true
    );
    assert.equal(
      isStrictVideoOnlyCrimeStory('Asalto armado en local comercial del centro histórico de Cuenca'),
      true
    );
    assert.equal(
      isStrictVideoOnlyCrimeStory('Investigan intento de asesinato en el sector sur de Cuenca'),
      true
    );
    assert.equal(
      isStrictVideoOnlyCrimeStory('Sentencian a procesado por abuso sexual a menor en Azuay'),
      true
    );
    assert.equal(
      isStrictVideoOnlyCrimeStory(
        'Visor: aplicación gratuita en Ecuador para reportar delitos y emergencias en tiempo real'
      ),
      false
    );
  });

  it('resolveOutboxVideoDispatchDecision bloquea fallback a foto si falta MP4 en crimen violento y recupera MP4 remoto', () => {
    assert.equal(
      resolveOutboxVideoDispatchDecision({
        mode: 'video',
        videoOnly: true,
        strictViolenceCrime: true,
        localVideoExists: false,
      }),
      'block_photo_fallback'
    );
    assert.equal(
      resolveOutboxVideoDispatchDecision({
        mode: 'photo',
        strictViolenceCrime: true,
        localVideoExists: false,
      }),
      'block_photo_fallback'
    );
    assert.equal(
      resolveOutboxVideoDispatchDecision({
        mode: 'video',
        videoOnly: true,
        strictViolenceCrime: true,
        localVideoExists: false,
        remoteVideoUrl: 'https://cdn.example.com/reel.mp4',
      }),
      'download_and_publish_video'
    );
    assert.equal(
      resolveOutboxVideoDispatchDecision({
        mode: 'video',
        videoOnly: true,
        strictViolenceCrime: true,
        localVideoExists: true,
      }),
      'publish_local_video'
    );
  });

  it('countRegularDispatchedFacebookTodayEc excluye videoOnly y selectOutboxDispatchOrder despacha videos violentos consecutivos sin esperar foto', () => {
    const now = new Date('2026-12-13T14:00:00Z').getTime();
    const counted = countRegularDispatchedFacebookTodayEc(
      [
        { status: 'done', updatedAt: '2026-12-13T12:00:00Z', videoOnly: true },
        { status: 'done', updatedAt: '2026-12-13T13:00:00Z', breakingOverflowEligible: true },
        { status: 'done', updatedAt: '2026-12-13T11:00:00Z', breakingOverflowEligible: false },
      ],
      now
    );
    assert.equal(counted, 1);

    const ordered = selectOutboxDispatchOrder(
      [
        {
          id: 'prev-v',
          status: 'done',
          mode: 'video',
          createdAt: '2026-12-13T11:00:00Z',
          updatedAt: '2026-12-13T11:15:00Z',
        },
        {
          id: 'photo-rutina',
          status: 'pending',
          mode: 'photo',
          priorityScore: 14,
          isBreaking: false,
          createdAt: '2026-12-13T12:00:00Z',
        },
        {
          id: 'robo-video-2',
          status: 'pending',
          mode: 'video',
          videoOnly: true,
          breakingOverflowEligible: true,
          priorityScore: 14,
          isBreaking: true,
          createdAt: '2026-12-13T12:30:00Z',
        },
      ],
      now
    );
    assert.equal(ordered[0]?.id, 'robo-video-2');
  });

  it('.gitlab-ci.yml y run.ts eliminan fugas de vercel.app y bloquean fallback a foto inmediata o encolada', () => {
    const ci = readRepoFile('.gitlab-ci.yml');
    assert.ok(ci.includes('vercel\\.app'));
    assert.ok(ci.includes('export SITE_URL="https://cholofino.com"'));

    const runSrc = readRepoFile('apps/pipeline/src/run.ts');
    assert.ok(runSrc.includes('isStrictVideoOnlyCrimeStory'));
    assert.ok(runSrc.includes('videoOnly: true'));
    assert.ok(runSrc.includes('!forceViolenceVideo'));
  });
});
