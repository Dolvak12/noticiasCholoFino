import {
  createTraceId,
  logPipelineEvent,
  redactSecrets,
  type LogService,
} from './structuredLogger.js';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  cooldownMs?: number;
  service?: LogService;
  logFilePath?: string;
}

/**
 * Circuit breaker to halt bursts against an unhealthy external API after consecutive transient failures.
 */
export class CircuitBreaker {
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly service: LogService;
  private readonly logFilePath?: string;
  private consecutiveFailures = 0;
  private openedAtMs: number | null = null;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 5);
    this.cooldownMs = Math.max(1000, options.cooldownMs ?? 300_000);
    this.service = options.service ?? 'facebook';
    this.logFilePath = options.logFilePath;
  }

  getFailureCount(): number {
    return this.consecutiveFailures;
  }

  getState(nowMs = Date.now()): CircuitState {
    if (this.openedAtMs === null) return 'CLOSED';
    if (nowMs - this.openedAtMs >= this.cooldownMs) return 'HALF_OPEN';
    return 'OPEN';
  }

  canExecute(nowMs = Date.now()): boolean {
    return this.getState(nowMs) !== 'OPEN';
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openedAtMs = null;
  }

  recordFailure(nowMs = Date.now(), errorCode?: string | null, traceId?: string): CircuitState {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold && this.openedAtMs === null) {
      this.openedAtMs = nowMs;
      logPipelineEvent(
        {
          event_type: 'circuit_open',
          service: this.service,
          status_code: null,
          duration_ms: 0,
          error_code: errorCode || 'CIRCUIT_OPEN',
          trace_id: traceId || createTraceId('cb'),
          message: `Circuit breaker opened after ${this.consecutiveFailures} consecutive failures`,
          details: { cooldownMs: this.cooldownMs },
        },
        { logFilePath: this.logFilePath }
      );
    }
    return this.getState(nowMs);
  }

  reset(): void {
    this.consecutiveFailures = 0;
    this.openedAtMs = null;
  }
}

export interface RetryOptions<T = unknown> {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  exponentialBase?: number;
  jitter?: boolean;
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
  circuitBreaker?: CircuitBreaker;
  sleepFn?: (ms: number) => Promise<void>;
  traceId?: string;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export function computeBackoffDelayMs(
  attempt: number,
  options?: { baseDelayMs?: number; maxDelayMs?: number; exponentialBase?: number; jitter?: boolean }
): number {
  const base = Math.max(10, options?.baseDelayMs ?? 1000);
  const exp = Math.max(1, options?.exponentialBase ?? 2);
  const maxDelay = Math.max(base, options?.maxDelayMs ?? 30_000);
  const raw = Math.min(maxDelay, base * Math.pow(exp, Math.max(0, attempt - 1)));
  if (options?.jitter === false) return Math.round(raw);
  // Full jitter bounded between 50% and 100% of raw delay to avoid thundering herd
  const factor = 0.5 + Math.random() * 0.5;
  return Math.round(raw * factor);
}

/**
 * Executes an async operation with exponential backoff, jitter, and optional circuit breaker.
 */
export async function retryWithBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions<T> = {}
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4);
  const sleepFn = options.sleepFn ?? defaultSleep;
  const breaker = options.circuitBreaker;

  if (breaker && !breaker.canExecute()) {
    const err = new Error('Circuit breaker is OPEN; skipping request') as Error & { code?: string };
    err.code = 'CIRCUIT_OPEN';
    throw err;
  }

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await fn(attempt);
      if (breaker) breaker.recordSuccess();
      return result;
    } catch (err) {
      lastErr = err;
      const retryAllowed =
        attempt < maxAttempts && (options.shouldRetry ? options.shouldRetry(err, attempt) : true);
      if (!retryAllowed) {
        if (breaker) {
          breaker.recordFailure(Date.now(), (err as { code?: string })?.code || 'RETRY_EXHAUSTED', options.traceId);
        }
        throw err;
      }

      const explicitDelay =
        typeof (err as { retryAfterMs?: number })?.retryAfterMs === 'number'
          ? Math.min(options.maxDelayMs ?? 30_000, Math.max(100, (err as { retryAfterMs: number }).retryAfterMs))
          : null;
      const delayMs =
        explicitDelay ??
        computeBackoffDelayMs(attempt, {
          baseDelayMs: options.baseDelayMs,
          maxDelayMs: options.maxDelayMs,
          exponentialBase: options.exponentialBase,
          jitter: options.jitter,
        });
      options.onRetry?.(err, attempt, delayMs);
      await sleepFn(delayMs);
    }
  }

  throw lastErr;
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

export function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10) * 1000;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

export interface FetchRetryOptions {
  operation: string;
  service?: LogService;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  circuitBreaker?: CircuitBreaker;
  traceId?: string;
  logFilePath?: string;
  sleepFn?: (ms: number) => Promise<void>;
}

class RetryableHttpResponseError extends Error {
  readonly response: Response;
  readonly retryAfterMs?: number;
  readonly code: string;

  constructor(response: Response, retryAfterMs?: number) {
    super(`HTTP ${response.status}`);
    this.response = response;
    this.retryAfterMs = retryAfterMs;
    this.code = `HTTP_${response.status}`;
  }
}

/**
 * Wrapper around `fetch` that retries network/timeout errors and HTTP 429/5xx with exponential backoff + jitter,
 * logs structured JSON events, and respects a shared CircuitBreaker. Non-retryable 4xx responses are returned as-is.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: FetchRetryOptions
): Promise<Response> {
  const service = options.service ?? 'facebook';
  const traceId = options.traceId || createTraceId(service.slice(0, 3));
  const timeoutMs = Math.max(1000, options.timeoutMs ?? 20_000);
  const startedAt = Date.now();
  const safeUrl = redactSecrets(url);

  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);

  try {
    const response = await retryWithBackoff<Response>(
      async (attempt) => {
        const attemptStart = Date.now();
        const signal = init.signal ?? AbortSignal.timeout(timeoutMs);
        const res = await fetch(url, { ...init, signal });

        if (isRetryableHttpStatus(res.status)) {
          const retryHeader = typeof res.headers?.get === 'function' ? res.headers.get('retry-after') : null;
          const retryAfterMs = parseRetryAfterMs(retryHeader) ?? undefined;
          // Drain body only before retrying; on final attempt preserve body for caller error messages.
          if (attempt < maxAttempts) {
            await res.text().catch(() => '');
          }
          throw new RetryableHttpResponseError(res, retryAfterMs);
        }

        const durationMs = Date.now() - attemptStart;
        logPipelineEvent(
          {
            event_type: res.ok ? 'success' : 'fail',
            service,
            status_code: res.status,
            duration_ms: durationMs,
            error_code: res.ok ? null : `HTTP_${res.status}`,
            trace_id: traceId,
            message: `${options.operation} (attempt ${attempt})`,
            details: { url: safeUrl, attempt },
          },
          { logFilePath: options.logFilePath }
        );
        return res;
      },
      {
        maxAttempts: options.maxAttempts ?? 3,
        baseDelayMs: options.baseDelayMs ?? 1200,
        maxDelayMs: options.maxDelayMs ?? 20_000,
        jitter: true,
        circuitBreaker: options.circuitBreaker,
        sleepFn: options.sleepFn,
        traceId,
        shouldRetry: (err) => {
          if (err instanceof RetryableHttpResponseError) return true;
          const name = (err as Error)?.name || '';
          const msg = (err as Error)?.message || '';
          return (
            name === 'AbortError' ||
            name === 'TimeoutError' ||
            err instanceof TypeError ||
            /timeout|econnreset|econnrefused|enotfound|etimedout|socket|network|fetch failed/i.test(msg)
          );
        },
        onRetry: (err, attempt, delayMs) => {
          const status = err instanceof RetryableHttpResponseError ? err.response.status : null;
          const errorCode =
            err instanceof RetryableHttpResponseError
              ? err.code
              : (err as { code?: string })?.code || (err as Error)?.name || 'NETWORK_ERROR';
          logPipelineEvent(
            {
              event_type: 'retry',
              service,
              status_code: status,
              duration_ms: Date.now() - startedAt,
              error_code: errorCode,
              trace_id: traceId,
              message: `${options.operation} retry after attempt ${attempt}`,
              details: { url: safeUrl, attempt, delayMs },
            },
            { logFilePath: options.logFilePath }
          );
        },
      }
    );

    return response;
  } catch (err) {
    if (err instanceof RetryableHttpResponseError) {
      logPipelineEvent(
        {
          event_type: 'fail',
          service,
          status_code: err.response.status,
          duration_ms: Date.now() - startedAt,
          error_code: err.code,
          trace_id: traceId,
          message: `${options.operation} exhausted retries`,
          details: { url: safeUrl },
        },
        { logFilePath: options.logFilePath }
      );
      return err.response;
    }

    logPipelineEvent(
      {
        event_type: 'fail',
        service,
        status_code: null,
        duration_ms: Date.now() - startedAt,
        error_code: (err as { code?: string })?.code || (err as Error)?.name || 'REQUEST_FAILED',
        trace_id: traceId,
        message: `${options.operation} failed: ${(err as Error)?.message || String(err)}`,
        details: { url: safeUrl },
      },
      { logFilePath: options.logFilePath }
    );
    throw err;
  }
}
