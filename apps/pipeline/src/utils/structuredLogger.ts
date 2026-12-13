import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(__dirname, '../../../..');

export type LogEventType =
  | 'publish'
  | 'retry'
  | 'fail'
  | 'success'
  | 'filter'
  | 'healthcheck'
  | 'circuit_open';

export type LogService = 'facebook' | 'github' | 'ai' | 'maps' | 'pipeline' | 'telegram';

export interface StructuredLogInput {
  event_type: LogEventType;
  service: LogService;
  status_code?: number | null;
  duration_ms?: number;
  error_code?: string | null;
  trace_id?: string;
  message?: string;
  details?: Record<string, unknown>;
}

export interface StructuredLogRecord {
  timestamp: string;
  event_type: LogEventType;
  service: LogService;
  status_code: number | null;
  duration_ms: number;
  error_code: string | null;
  trace_id: string;
  message?: string;
  details?: Record<string, unknown>;
}

/**
 * Redacts secrets, OAuth tokens, Telegram bot tokens, and API keys from logs before serialization.
 */
export function redactSecrets(text: string): string {
  return String(text || '')
    .replace(/([?&](?:access_token|token|api_key|key|secret)=)[^&\s"']+/gi, '$1***REDACTED***')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi, '$1***REDACTED***')
    .replace(/(\/bot)\d+:[A-Za-z0-9_-]+/g, '$1***REDACTED***')
    .replace(/(x-access-token:)[^\s@"']+/gi, '$1***REDACTED***');
}

function sanitizeUnknown(val: unknown): unknown {
  if (typeof val === 'string') return redactSecrets(val);
  if (Array.isArray(val)) return val.map(sanitizeUnknown);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (/(token|secret|password|authorization|api_?key)/i.test(k)) {
        out[k] = '***REDACTED***';
      } else {
        out[k] = sanitizeUnknown(v);
      }
    }
    return out;
  }
  return val;
}

/**
 * Creates a compact correlation ID for multi-step operations.
 */
export function createTraceId(prefix = 'tr'): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${ts}-${rand}`;
}

/**
 * Emits a structured JSONL event with all required observability fields.
 */
export function logPipelineEvent(
  entry: StructuredLogInput,
  options?: { logFilePath?: string; repoRoot?: string }
): StructuredLogRecord {
  const record: StructuredLogRecord = {
    timestamp: new Date().toISOString(),
    event_type: entry.event_type,
    service: entry.service,
    status_code: entry.status_code ?? null,
    duration_ms: Math.max(0, Math.round(entry.duration_ms ?? 0)),
    error_code: entry.error_code ?? null,
    trace_id: entry.trace_id || createTraceId(entry.service.slice(0, 3)),
    ...(entry.message ? { message: redactSecrets(entry.message) } : {}),
    ...(entry.details ? { details: sanitizeUnknown(entry.details) as Record<string, unknown> } : {}),
  };

  try {
    const repoRoot = options?.repoRoot || DEFAULT_REPO_ROOT;
    const targetPath =
      options?.logFilePath || resolve(repoRoot, 'apps/pipeline/out/logs/pipeline-events.jsonl');
    const dir = dirname(targetPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    appendFileSync(targetPath, `${JSON.stringify(record)}\n`, 'utf-8');
  } catch {
    // Non-fatal: logging failure must never abort publication
  }

  return record;
}
