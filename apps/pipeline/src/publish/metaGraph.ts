export const DEFAULT_FB_GRAPH_VERSION = 'v24.0';
const MIN_SUPPORTED_MAJOR = 24;
let warnedLegacyGraphVersion = false;

export function resolveFbGraphVersion(raw = process.env.FB_GRAPH_VERSION): string {
  const value = (raw || '').trim();
  if (!value) return DEFAULT_FB_GRAPH_VERSION;
  const m = value.match(/^v(\d+)(?:\.(\d+))?$/i);
  if (m) {
    const major = Number.parseInt(m[1]!, 10);
    if (Number.isFinite(major) && major < MIN_SUPPORTED_MAJOR) {
      if (!warnedLegacyGraphVersion) {
        warnedLegacyGraphVersion = true;
        console.warn(
          `[metaGraph] FB_GRAPH_VERSION="${value}" está obsoleta (< v${MIN_SUPPORTED_MAJOR}); elevando a ${DEFAULT_FB_GRAPH_VERSION}.`
        );
      }
      return DEFAULT_FB_GRAPH_VERSION;
    }
    return `v${major}.${m[2] ?? '0'}`;
  }
  return value;
}

export function metaAuthHeaders(
  token: string,
  extra?: Record<string, string>
): Record<string, string> {
  return {
    ...(extra ?? {}),
    Authorization: `Bearer ${token}`,
  };
}
