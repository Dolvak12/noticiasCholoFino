import 'dotenv/config';

export interface ChangedetectionWatchSeed {
  url: string;
  title: string;
}

/**
 * Los 7 portales públicos de Cuenca/Ecuador verificados con HTTP 200
 * que no dependen de RSS nativo ni de navegadores pesados (FETCH_BACKEND=html_requests).
 */
export const CUENCA_CHANGEDETECTION_WATCHES: ChangedetectionWatchSeed[] = [
  { url: 'https://www.bomberos.gob.ec/', title: 'Bomberos Voluntarios de Cuenca' },
  { url: 'https://www.funcionjudicial.gob.ec/', title: 'Función Judicial / Corte' },
  { url: 'https://www.ecu911.gob.ec/', title: 'ECU 911 Ecuador' },
  { url: 'https://www.emov.gob.ec/', title: 'EMOV EP Cuenca' },
  { url: 'https://www.guardiaciudadanacuenca.gob.ec/', title: 'Guardia Ciudadana de Cuenca' },
  {
    url: 'https://www.gestionderiesgos.gob.ec/category/noticias/',
    title: 'Gestión de Riesgos · Noticias',
  },
  { url: 'https://cronicacuenca.com/', title: 'Crónica Cuenca · Portada' },
  { url: 'https://www.policia.gob.ec/noticias/', title: 'Policía Nacional del Ecuador · Noticias' },
  { url: 'https://www.etapa.net.ec/', title: 'ETAPA EP Cuenca' },
  { url: 'https://www.centrosur.gob.ec/', title: 'Centrosur Cuenca / Azuay' },
];

function normalizeWatchUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

export async function seedChangedetectionWatches(
  baseUrl: string,
  apiKey?: string,
  seeds: ChangedetectionWatchSeed[] = CUENCA_CHANGEDETECTION_WATCHES
): Promise<{ created: number; skipped: number }> {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!cleanBase) return { created: 0, skipped: seeds.length };

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (apiKey && apiKey.trim()) headers['x-api-key'] = apiKey.trim();

  const existingRes = await fetch(`${cleanBase}/api/v1/watch`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!existingRes.ok) {
    throw new Error(`GET /api/v1/watch devolvió HTTP ${existingRes.status}`);
  }

  const existingMap = (await existingRes.json()) as Record<string, { url?: string }>;
  const existingUrls = new Set(
    Object.values(existingMap || {})
      .map((w) => (w?.url ? normalizeWatchUrl(w.url) : ''))
      .filter(Boolean)
  );

  let created = 0;
  let skipped = 0;

  for (const seed of seeds) {
    const key = normalizeWatchUrl(seed.url);
    if (existingUrls.has(key)) {
      skipped++;
      continue;
    }
    const postRes = await fetch(`${cleanBase}/api/v1/watch`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        url: seed.url,
        title: seed.title,
        tag: 'cuenca-cronica',
        time_between_check: { minutes: 20 },
      }),
    });
    if (!postRes.ok) {
      throw new Error(`POST /api/v1/watch (${seed.url}) devolvió HTTP ${postRes.status}`);
    }
    existingUrls.add(key);
    created++;
  }

  return { created, skipped };
}

// CLI entrypoint
if (process.argv[1]?.endsWith('seedChangedetection.ts')) {
  const baseUrl = process.env.CHANGEDETECTION_BASE_URL || '';
  const apiKey = process.env.CHANGEDETECTION_API_KEY || undefined;
  if (!baseUrl.trim()) {
    console.log('[seed:changedetection] CHANGEDETECTION_BASE_URL no definido; omitido.');
    process.exit(0);
  }
  seedChangedetectionWatches(baseUrl, apiKey)
    .then(({ created, skipped }) => {
      console.log(`[seed:changedetection] OK: created=${created} skipped=${skipped}`);
    })
    .catch((err) => {
      console.warn(`[seed:changedetection] WARN: ${(err as Error).message}`);
      process.exitCode = 1;
    });
}
