export const DEFAULT_FB_GRAPH_VERSION = 'v24.0';

export function resolveFbGraphVersion(raw = process.env.FB_GRAPH_VERSION): string {
  const value = (raw || '').trim();
  return value || DEFAULT_FB_GRAPH_VERSION;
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
