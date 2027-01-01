import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export interface AgentRoleAudit {
  roleId:
    | 'observador_territorial'
    | 'detector_deduplicador'
    | 'investigador_documental'
    | 'verificador_osint'
    | 'redactor_profesional'
    | 'editor_autonomo'
    | 'distribuidor_multicanal';
  label: string;
  status: 'operativo' | 'parcial';
  modulesPresent: string[];
  modulesMissing: string[];
  realGaps: string[];
}

export interface EditorialAgentBoardReport {
  checkedAt: string;
  budgetMode: '$0/mes (Oracle 952 MiB + Supabase Free + Vercel Hobby + R2 Free)';
  agents: AgentRoleAudit[];
  summary: {
    totalRoles: number;
    operativo: number;
    parcial: number;
  };
}

const ROLE_DEFINITIONS: ReadonlyArray<{
  roleId: AgentRoleAudit['roleId'];
  label: string;
  files: readonly string[];
  gaps: readonly string[];
  forcePartial?: boolean;
}> = [
  {
    roleId: 'observador_territorial',
    label: 'Agente 1 · Observador territorial',
    files: [
      'apps/pipeline/src/ingest/rssIngestor.ts',
      'apps/pipeline/src/ingest/sercop.ts',
      'apps/pipeline/src/ingest/vigiaSucesos.ts',
      'apps/pipeline/src/ingest/youtubeRadar.ts',
      'apps/pipeline/src/ingest/approvedDossierInbox.ts',
    ],
    gaps: ['Requiere ejecución continua en Oracle VPS para poblar tablas 005 en vivo.'],
  },
  {
    roleId: 'detector_deduplicador',
    label: 'Agente 2 · Detector de noticias y patrones',
    files: [
      'apps/pipeline/src/editorial/proponerHistorias.ts',
      'apps/pipeline/src/editorial/patternDetector.ts',
      'apps/pipeline/src/editorial/repetidas.ts',
      'packages/shared/src/cuencaGeo.ts',
    ],
    gaps: ['Confirmar primer ciclo real de runAutonomousPulse en Oracle (20–22h EC).'],
  },
  {
    roleId: 'investigador_documental',
    label: 'Agente 3 · Investigador autónomo y documental',
    files: [
      'packages/shared/src/documentIntelligence.ts',
      'apps/pipeline/src/ingest/lightweightPdfExtractor.ts',
      'apps/pipeline/src/ingest/ocrDocumentParser.ts',
      'apps/pipeline/src/parseOfficialDocument.ts',
      'apps/pipeline/src/editorial/civicContextBridge.ts',
    ],
    gaps: ['PDFs escaneados sin capa digital siguen requiriendo OCRia-nano (INSTALL_LITEPARSE=false en 952 MiB).'],
  },
  {
    roleId: 'verificador_osint',
    label: 'Agente 4 · Verificador periodístico y OSINT',
    files: [
      'apps/pipeline/src/media/osintMediaVerifier.ts',
      'apps/pipeline/src/verifyMediaOsint.ts',
      'apps/pipeline/src/editorial/coherencia.ts',
      'apps/pipeline/src/editorial/consejo.ts',
    ],
    gaps: ['Búsqueda inversa de imágenes web no automatizada ($0/mes sin API de pago).'],
  },
  {
    roleId: 'redactor_profesional',
    label: 'Agente 5 · Redactor profesional',
    files: [
      'apps/pipeline/src/editorial/redaccion.ts',
      'apps/pipeline/src/editorial/dineroPublico.ts',
      'apps/pipeline/src/run.ts',
      'apps/pipeline/src/runTopic.ts',
    ],
    gaps: ['Sin presentador virtual con lip-sync (no viable con calidad en $0/mes / 952 MiB).'],
  },
  {
    roleId: 'editor_autonomo',
    label: 'Agente 6 · Editor autónomo y compuerta Nivel C',
    files: [
      'apps/pipeline/src/editorial/gate.ts',
      'apps/pipeline/src/editorial/qualityBenchmark.ts',
      'apps/pipeline/src/runAutonomousPulse.ts',
      'api/telegram-webhook.ts',
      'apps/pipeline/src/security/safeHtmlParser.ts',
    ],
    gaps: ['Verificar que el webhook de Telegram en producción use barra final /api/telegram-webhook/.'],
  },
  {
    roleId: 'distribuidor_multicanal',
    label: 'Agente 7 · Distribuidor multicanal',
    files: [
      'apps/pipeline/src/publish/fbPublisher.ts',
      'apps/pipeline/src/publish/multichannelDistributor.ts',
      'apps/pipeline/src/publish/igPublisher.ts',
      'apps/pipeline/src/publish/youtubeShortsPublisher.ts',
      'apps/pipeline/src/publish/telegramPublisher.ts',
      'apps/pipeline/src/flushOutbox.ts',
    ],
    gaps: [
      'Instagram, TikTok y YouTube Shorts requieren activar ENABLE_IG_AUTOPUBLISH / ENABLE_TIKTOK_AUTOPUBLISH / ENABLE_YT_SHORTS_AUTOPUBLISH y credenciales vigentes.',
    ],
    forcePartial: true,
  },
];

/**
 * Audita en disco la existencia real de los módulos de los 7 agentes del Prompt Maestro 2027.
 */
export function auditEditorialAgentBoard(repoRoot: string): EditorialAgentBoardReport {
  const agents: AgentRoleAudit[] = ROLE_DEFINITIONS.map((def) => {
    const modulesPresent: string[] = [];
    const modulesMissing: string[] = [];
    for (const rel of def.files) {
      if (existsSync(resolve(repoRoot, rel))) {
        modulesPresent.push(rel);
      } else {
        modulesMissing.push(rel);
      }
    }
    const status: AgentRoleAudit['status'] =
      modulesMissing.length === 0 && !def.forcePartial ? 'operativo' : 'parcial';
    return {
      roleId: def.roleId,
      label: def.label,
      status,
      modulesPresent,
      modulesMissing,
      realGaps: [...def.gaps],
    };
  });

  const operativo = agents.filter((a) => a.status === 'operativo').length;
  return {
    checkedAt: new Date().toISOString(),
    budgetMode: '$0/mes (Oracle 952 MiB + Supabase Free + Vercel Hobby + R2 Free)',
    agents,
    summary: {
      totalRoles: agents.length,
      operativo,
      parcial: agents.length - operativo,
    },
  };
}
