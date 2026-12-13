import type { APIRoute } from 'astro';
import { buildPipelineStatusSnapshot } from '../lib/pipelineStatus';

export const GET: APIRoute = async () => {
  const snapshot = buildPipelineStatusSnapshot();
  return new Response(JSON.stringify(snapshot, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=120',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
};
