import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerNotas } from './historias.js';
import { proponerHistorias } from './editorial/proponerHistorias.js';
import {
  buildDossierFromPattern,
  buildDossierFromStoryProposal,
  detectRecurringPatterns,
  type DossierBundle,
} from './editorial/patternDetector.js';
import {
  recordPipelineTelemetry,
  upsertInvestigationDossierWithLinks,
} from './store/intelligenceDb.js';

function readNumberArg(argv: string[], prefix: string, fallback: number): number {
  const hit = argv.find((a) => a.startsWith(prefix));
  if (!hit) return fallback;
  const parsed = Number(hit.slice(prefix.length).trim());
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

async function main() {
  const startedAt = Date.now();
  const argv = process.argv.slice(2);
  const dryRun =
    argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true';
  const persist = argv.includes('--persist') && !dryRun;
  const windowDays = readNumberArg(argv, '--window-days=', 90);
  const minOccurrences = readNumberArg(argv, '--min-occurrences=', 3);

  const notas = leerNotas();
  const storyClusters = proponerHistorias(notas);
  const patterns = detectRecurringPatterns(notas, { windowDays, minOccurrences });

  const bundles: DossierBundle[] = [
    ...patterns.map((p) => buildDossierFromPattern(p)),
    ...storyClusters.slice(0, 10).map((s) => buildDossierFromStoryProposal(s)),
  ];

  console.log(
    `[investigar] Corpus analizado: ${notas.length} notas | ventana: ${windowDays} días | mínimo: ${minOccurrences} ocurrencias`
  );
  console.log(
    `[investigar] Clústeres de hechos (proponerHistorias): ${storyClusters.length} | Patrones territoriales recurrentes: ${patterns.length}`
  );
  console.log('');

  for (const p of patterns) {
    console.log(
      `[Nivel ${p.autonomyLevel}] ${p.territoryName} · ${p.topicLabel} — ${p.occurrences} nota(s), ${p.uniqueSources} fuente(s) (${p.firstDate} → ${p.lastDate})`
    );
    if (p.institutions.length > 0) {
      console.log(`  Instituciones: ${p.institutions.join(', ')}`);
    }
    for (const a of p.articles.slice(0, 5)) {
      console.log(`  - ${a.publishedAt.slice(0, 10)} · ${a.title}`);
    }
    if (p.articles.length > 5) {
      console.log(`  ... y ${p.articles.length - 5} nota(s) adicional(es)`);
    }
    console.log('');
  }

  let persistedCount = 0;
  let failedCount = 0;

  if (persist) {
    for (const bundle of bundles) {
      const res = await upsertInvestigationDossierWithLinks(bundle.dossier, bundle.links);
      if (res.ok) {
        persistedCount += 1;
      } else {
        failedCount += 1;
      }
    }
    await recordPipelineTelemetry({
      service: 'investigaciones',
      stage: 'pattern_scan',
      status: failedCount === 0 ? 'ok' : 'warn',
      durationMs: Date.now() - startedAt,
      metrics: {
        articlesScanned: notas.length,
        storyClusters: storyClusters.length,
        recurringPatterns: patterns.length,
        dossiersPrepared: bundles.length,
        persistedCount,
        failedCount,
      },
    });
    console.log(
      `[investigar] Persistencia Supabase: ${persistedCount}/${bundles.length} expedientes guardados (fallos: ${failedCount}).`
    );
  } else {
    console.log(
      `[investigar] Modo lectura (${dryRun ? '--dry-run' : 'sin --persist'}): ${bundles.length} borrador(es) preparado(s), 0 escritos en Supabase.`
    );
  }

  console.log('Ningún expediente se publica sin aprobación humana.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[investigar] Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
