import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { auditEditorialAgentBoard } from '../editorial/editorialAgentBoard.js';
import { verifyMediaBufferForensics } from '../media/osintMediaVerifier.js';
import {
  publishReelToInstagram,
  publishReelToTikTok,
} from '../publish/igPublisher.js';
import { adaptContentForPlatforms } from '../publish/multichannelDistributor.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const ORIGINAL_ENV = {
  ENABLE_IG_AUTOPUBLISH: process.env.ENABLE_IG_AUTOPUBLISH,
  IG_USER_ID: process.env.IG_USER_ID,
  IG_ACCESS_TOKEN: process.env.IG_ACCESS_TOKEN,
  FB_PAGE_TOKEN: process.env.FB_PAGE_TOKEN,
  FB_GRAPH_VERSION: process.env.FB_GRAPH_VERSION,
  ENABLE_TIKTOK_AUTOPUBLISH: process.env.ENABLE_TIKTOK_AUTOPUBLISH,
  TIKTOK_ACCESS_TOKEN: process.env.TIKTOK_ACCESS_TOKEN,
};

afterEach(() => {
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** Construye un JPEG mínimo válido con segmento APP1 EXIF little-endian (fecha, software y GPS opcional). */
function buildJpegWithExif(params: {
  dateTime?: string;
  software?: string;
  lat?: { deg: number; min: number; sec: number; ref: 'N' | 'S' };
  lng?: { deg: number; min: number; sec: number; ref: 'E' | 'W' };
}): Buffer {
  const ifd0Entries: Array<{ tag: number; type: number; count: number; valueOrOffset: number; payload?: Buffer }> = [];
  const gpsEntries: Array<{ tag: number; type: number; count: number; valueOrOffset: number; payload?: Buffer }> = [];

  if (params.software) {
    const p = Buffer.from(`${params.software}\0`, 'latin1');
    ifd0Entries.push({ tag: 0x0131, type: 2, count: p.byteLength, valueOrOffset: 0, payload: p });
  }
  if (params.dateTime) {
    const p = Buffer.from(`${params.dateTime}\0`, 'latin1');
    ifd0Entries.push({ tag: 0x0132, type: 2, count: p.byteLength, valueOrOffset: 0, payload: p });
  }

  const hasGps = Boolean(params.lat && params.lng);
  if (hasGps && params.lat && params.lng) {
    const mkRational = (d: number, m: number, s: number) => {
      const b = Buffer.alloc(24);
      b.writeUInt32LE(Math.round(d * 100), 0);
      b.writeUInt32LE(100, 4);
      b.writeUInt32LE(Math.round(m * 100), 8);
      b.writeUInt32LE(100, 12);
      b.writeUInt32LE(Math.round(s * 100), 16);
      b.writeUInt32LE(100, 20);
      return b;
    };
    gpsEntries.push({ tag: 0x0001, type: 2, count: 2, valueOrOffset: params.lat.ref.charCodeAt(0) });
    gpsEntries.push({ tag: 0x0002, type: 5, count: 3, valueOrOffset: 0, payload: mkRational(params.lat.deg, params.lat.min, params.lat.sec) });
    gpsEntries.push({ tag: 0x0003, type: 2, count: 2, valueOrOffset: params.lng.ref.charCodeAt(0) });
    gpsEntries.push({ tag: 0x0004, type: 5, count: 3, valueOrOffset: 0, payload: mkRational(params.lng.deg, params.lng.min, params.lng.sec) });
    ifd0Entries.push({ tag: 0x8825, type: 4, count: 1, valueOrOffset: 0 });
  }

  const tiffParts: Buffer[] = [];
  const header = Buffer.alloc(8);
  header.write('II', 0, 'latin1');
  header.writeUInt16LE(42, 2);
  header.writeUInt32LE(8, 4);
  tiffParts.push(header);

  const ifd0Size = 2 + ifd0Entries.length * 12 + 4;
  let dataCursor = 8 + ifd0Size;
  const ifd0Buf = Buffer.alloc(ifd0Size);
  ifd0Buf.writeUInt16LE(ifd0Entries.length, 0);
  const extraData: Buffer[] = [];

  let gpsIfdOffset = 0;
  for (let i = 0; i < ifd0Entries.length; i += 1) {
    const e = ifd0Entries[i]!;
    const off = 2 + i * 12;
    ifd0Buf.writeUInt16LE(e.tag, off);
    ifd0Buf.writeUInt16LE(e.type, off + 2);
    ifd0Buf.writeUInt32LE(e.count, off + 4);
    if (e.payload) {
      ifd0Buf.writeUInt32LE(dataCursor, off + 8);
      extraData.push(e.payload);
      dataCursor += e.payload.byteLength;
    } else if (e.tag === 0x8825) {
      gpsIfdOffset = dataCursor;
      ifd0Buf.writeUInt32LE(gpsIfdOffset, off + 8);
      const gpsIfdSize = 2 + gpsEntries.length * 12 + 4;
      const gpsBuf = Buffer.alloc(gpsIfdSize);
      gpsBuf.writeUInt16LE(gpsEntries.length, 0);
      let gpsDataCursor = gpsIfdOffset + gpsIfdSize;
      const gpsExtra: Buffer[] = [];
      for (let g = 0; g < gpsEntries.length; g += 1) {
        const ge = gpsEntries[g]!;
        const go = 2 + g * 12;
        gpsBuf.writeUInt16LE(ge.tag, go);
        gpsBuf.writeUInt16LE(ge.type, go + 2);
        gpsBuf.writeUInt32LE(ge.count, go + 4);
        if (ge.payload) {
          gpsBuf.writeUInt32LE(gpsDataCursor, go + 8);
          gpsExtra.push(ge.payload);
          gpsDataCursor += ge.payload.byteLength;
        } else {
          gpsBuf.writeUInt32LE(ge.valueOrOffset, go + 8);
        }
      }
      extraData.push(gpsBuf, ...gpsExtra);
      dataCursor = gpsDataCursor;
    } else {
      ifd0Buf.writeUInt32LE(e.valueOrOffset, off + 8);
    }
  }
  tiffParts.push(ifd0Buf, ...extraData);

  const exifBody = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.concat(tiffParts)]);
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(exifBody.byteLength + 2, 0);

  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
    app1Len,
    exifBody,
    Buffer.from([0xff, 0xd9]),
  ]);
}

function buildPngWithTextChunk(keyword: string, text: string): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(640, 0);
  ihdrData.writeUInt32BE(480, 4);
  const mkChunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.byteLength, 0);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    sig,
    mkChunk('IHDR', ihdrData),
    mkChunk('tEXt', Buffer.from(`${keyword}\0${text}`, 'latin1')),
    mkChunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('PR #239 — OSINT forense, distribución multicanal IG/TikTok y tablero de 7 agentes', () => {
  it('verifyMediaBufferForensics valida GPS en Cuenca vs fuera de Cuenca, drift de fecha >48h, IA, C2PA y MIME mismatch', () => {
    const cuencaJpeg = buildJpegWithExif({
      dateTime: '2027:01:01 10:00:00',
      lat: { deg: 2, min: 54, sec: 0, ref: 'S' },
      lng: { deg: 79, min: 0, sec: 20, ref: 'W' },
    });
    const rOk = verifyMediaBufferForensics(cuencaJpeg, {
      filename: 'foto.jpg',
      claimedDateIso: '2027-01-01T15:00:00Z',
    });
    assert.equal(rOk.detectedMime, 'image/jpeg');
    assert.equal(rOk.hasExif, true);
    assert.equal(rOk.gps?.insideCuenca, true);
    assert.equal(rOk.verdict, 'verificado');
    assert.equal(rOk.requiresHumanReview, false);

    const outsideJpeg = buildJpegWithExif({
      dateTime: '2026:12:01 08:00:00',
      lat: { deg: 0, min: 10, sec: 0, ref: 'S' },
      lng: { deg: 78, min: 28, sec: 0, ref: 'W' },
    });
    const rOut = verifyMediaBufferForensics(outsideJpeg, {
      filename: 'denuncia.jpg',
      claimedDateIso: '2027-01-01T12:00:00Z',
    });
    assert.equal(rOut.gps?.insideCuenca, false);
    assert.ok(rOut.flags.includes('gps_outside_cuenca'));
    assert.ok(rOut.flags.includes('exif_date_drift_gt_48h'));
    assert.equal(rOut.verdict, 'revisar');

    const aiPng = buildPngWithTextChunk('parameters', 'Generated with Stable Diffusion XL c2pa.actions');
    const rAi = verifyMediaBufferForensics(aiPng, { filename: 'evidencia.png' });
    assert.equal(rAi.detectedMime, 'image/png');
    assert.deepEqual(rAi.dimensions, { width: 640, height: 480 });
    assert.equal(rAi.hasC2paManifest, true);
    assert.ok(rAi.aiSignals.includes('Stable Diffusion'));
    assert.equal(rAi.verdict, 'alerta_manipulacion');
    assert.equal(rAi.requiresHumanReview, true);

    const fakeJpg = Buffer.from('%PDF-1.4\nfake jpg disguised', 'latin1');
    const rMismatch = verifyMediaBufferForensics(fakeJpg, { filename: 'foto.jpg' });
    assert.equal(rMismatch.detectedMime, 'application/pdf');
    assert.equal(rMismatch.extensionMismatch, true);
    assert.equal(rMismatch.verdict, 'revisar');
  });

  it('adaptContentForPlatforms diferencia copy de IG, TikTok y YouTube Shorts sin URLs muertas en IG/TikTok', () => {
    const pack = adaptContentForPlatforms({
      title: 'ETAPA EP anuncia mantenimiento programado de agua potable en Sayausí este fin de semana',
      summary:
        'Las cuadrillas trabajarán el sábado desde las 08:00 en tres sectores de Sayausí. Más detalles en https://cholofino.com/nota.',
      articleUrl: 'https://cholofino.com/noticias/etapa-sayausi/',
      zone: 'Cuenca',
      categoryLabel: 'Servicios',
      tags: ['agua', 'etapa', 'sayausi'],
      sourceName: 'ETAPA EP',
    });

    assert.ok(pack.instagram.caption.length <= 2200);
    assert.ok(pack.instagram.hashtags.length <= 5);
    assert.equal(pack.instagram.caption.includes('https://'), false);
    assert.ok(pack.tiktok.caption.length <= 300);
    assert.equal(pack.tiktok.caption.includes('https://'), false);
    assert.ok(pack.youtubeShorts.title.length <= 100);
    assert.ok(pack.youtubeShorts.title.endsWith('#Shorts'));
    assert.ok(pack.youtubeShorts.description.includes('https://cholofino.com/noticias/etapa-sayausi/'));
  });

  it('publishReelToInstagram respeta opt-in, usa v24.0 + Bearer sin access_token en URL y no reintenta en HTTP 500', async () => {
    let calls = 0;
    delete process.env.ENABLE_IG_AUTOPUBLISH;
    const skipped = await publishReelToInstagram({
      videoUrl: 'https://cdn.cholofino.com/reel.mp4',
      caption: 'Prueba',
      fetchFn: (async () => {
        calls += 1;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(skipped.skipped, true);
    assert.equal(calls, 0);

    process.env.ENABLE_IG_AUTOPUBLISH = 'true';
    process.env.IG_USER_ID = '178414000000';
    process.env.IG_ACCESS_TOKEN = 'ig_fake_bearer_token';
    delete process.env.FB_GRAPH_VERSION;

    const reqs: Array<{ url: string; auth: string | null }> = [];
    const okRes = await publishReelToInstagram({
      videoUrl: 'https://cdn.cholofino.com/reel.mp4',
      caption: 'Reel Cuenca',
      maxPollAttempts: 3,
      pollIntervalMs: 0,
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        const s = String(url);
        const h = new Headers(init?.headers);
        reqs.push({ url: s, auth: h.get('authorization') });
        if (s.endsWith('/media')) {
          return new Response(JSON.stringify({ id: 'cont_123' }), { status: 200 });
        }
        if (s.includes('/cont_123')) {
          return new Response(JSON.stringify({ status_code: 'FINISHED' }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: 'media_999' }), { status: 200 });
      }) as typeof fetch,
    });

    assert.equal(okRes.ok, true);
    assert.equal(okRes.mediaId, 'media_999');
    assert.equal(reqs.length, 3);
    for (const r of reqs) {
      assert.ok(r.url.includes('/v24.0/'));
      assert.equal(r.url.includes('access_token'), false);
      assert.equal(r.auth, 'Bearer ig_fake_bearer_token');
    }

    let errAttempts = 0;
    const errRes = await publishReelToInstagram({
      videoUrl: 'https://cdn.cholofino.com/reel.mp4',
      caption: 'Reel Error',
      pollIntervalMs: 0,
      fetchFn: (async () => {
        errAttempts += 1;
        return new Response('server error', { status: 500 });
      }) as typeof fetch,
    });
    assert.equal(errRes.ok, false);
    assert.equal(errAttempts, 1);
  });

  it('publishReelToTikTok respeta opt-in, usa PULL_FROM_URL con Bearer y no filtra token en errores', async () => {
    delete process.env.ENABLE_TIKTOK_AUTOPUBLISH;
    let calls = 0;
    const skipped = await publishReelToTikTok({
      videoUrl: 'https://cdn.cholofino.com/reel.mp4',
      caption: 'Prueba TT',
      fetchFn: (async () => {
        calls += 1;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(skipped.skipped, true);
    assert.equal(calls, 0);

    const secretTt = 'tt_fake_token_never_leak';
    process.env.ENABLE_TIKTOK_AUTOPUBLISH = 'true';
    process.env.TIKTOK_ACCESS_TOKEN = secretTt;

    let seenAuth = '';
    let seenSource = '';
    const okRes = await publishReelToTikTok({
      videoUrl: 'https://cdn.cholofino.com/reel.mp4',
      caption: 'Cuenca hoy #Cuenca',
      fetchFn: (async (_url: string | URL | Request, init?: RequestInit) => {
        const h = new Headers(init?.headers);
        seenAuth = h.get('authorization') || '';
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          source_info?: { source?: string };
        };
        seenSource = body.source_info?.source || '';
        return new Response(JSON.stringify({ data: { publish_id: 'tt_pub_1' } }), { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.publishId, 'tt_pub_1');
    assert.equal(seenAuth, `Bearer ${secretTt}`);
    assert.equal(seenSource, 'PULL_FROM_URL');

    const failRes = await publishReelToTikTok({
      videoUrl: 'https://cdn.cholofino.com/reel.mp4',
      caption: 'Fallo',
      fetchFn: (async () => new Response(`bad ${secretTt}`, { status: 500 })) as typeof fetch,
    });
    assert.equal(failRes.ok, false);
    assert.equal(JSON.stringify(failRes).includes(secretTt), false);
  });

  it('auditEditorialAgentBoard verifica los 7 roles reales del Prompt Maestro en disco', () => {
    const report = auditEditorialAgentBoard(REPO_ROOT);
    assert.equal(report.summary.totalRoles, 7);
    assert.equal(report.agents.length, 7);
    for (const a of report.agents) {
      assert.deepEqual(a.modulesMissing, [], `Faltan módulos reales para ${a.roleId}: ${a.modulesMissing.join(', ')}`);
    }
    const dist = report.agents.find((a) => a.roleId === 'distribuidor_multicanal');
    assert.equal(dist?.status, 'parcial');
  });
});
