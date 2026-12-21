import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { basename, dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import type { NewsReelProps } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ENTRY_POINT = resolve(__dirname, 'index.ts');

let cachedBundleUrl: string | null = null;

function mimeTypeForPath(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.ogg') return 'audio/ogg';
  return 'application/octet-stream';
}

/**
 * Serves local media files over 127.0.0.1 for Chromium headless so local paths work reliably
 * on both Windows and Linux Docker containers without file:// origin blocks.
 */
async function startLocalMediaServer(filePaths: string[]): Promise<{
  baseUrl: string;
  urlMap: Map<string, string>;
  close: () => Promise<void>;
}> {
  const uniquePaths = Array.from(
    new Set(filePaths.filter((p) => Boolean(p) && !/^https?:\/\//i.test(p) && existsSync(p)))
  );
  const routeToPath = new Map<string, string>();
  const pathToRoute = new Map<string, string>();

  uniquePaths.forEach((absPath, idx) => {
    const cleanName = basename(absPath).replace(/[^a-zA-Z0-9._-]/g, '_');
    const route = `/media/${idx}-${cleanName}`;
    routeToPath.set(route, absPath);
    pathToRoute.set(absPath, route);
  });

  const server: Server = createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    const targetPath = routeToPath.get(reqUrl);
    if (!targetPath || !existsSync(targetPath)) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
    const stat = statSync(targetPath);
    const mime = mimeTypeForPath(targetPath);
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? Number.parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(stat.size - 1, Number.parseInt(m[2], 10)) : stat.size - 1;
        res.statusCode = 206;
        res.setHeader('Content-Type', mime);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', String(end - start + 1));
        createReadStream(targetPath, { start, end }).pipe(res);
        return;
      }
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', mime);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(stat.size));
    createReadStream(targetPath).pipe(res);
  });

  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolvePromise());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind local media server');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const urlMap = new Map<string, string>();
  for (const [absPath, route] of pathToRoute.entries()) {
    urlMap.set(absPath, `${baseUrl}${route}`);
  }

  return {
    baseUrl,
    urlMap,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

export async function ensureRemotionBundle(): Promise<string> {
  if (cachedBundleUrl && existsSync(cachedBundleUrl)) {
    return cachedBundleUrl;
  }
  cachedBundleUrl = await bundle({
    entryPoint: ENTRY_POINT,
    webpackOverride: (config) => ({
      ...config,
      resolve: {
        ...config.resolve,
        extensionAlias: {
          ...(config.resolve?.extensionAlias || {}),
          '.js': ['.ts', '.tsx', '.js'],
        },
      },
    }),
  });
  return cachedBundleUrl;
}

export interface RenderNewsReelOptions {
  props: NewsReelProps;
  outputPath: string;
  concurrency?: number;
}

/**
 * Converts file:// URIs to filesystem paths so the local media server can serve
 * them over 127.0.0.1 instead of hitting Chromium's file:// origin restrictions.
 */
export function normalizeLocalMediaPath(mediaPath?: string): string | undefined {
  if (!mediaPath) return undefined;
  const trimmed = mediaPath.trim();
  if (!trimmed) return undefined;
  if (/^file:\/\//i.test(trimmed)) {
    try {
      return fileURLToPath(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export function resolveLocalMediaCandidates(props: NewsReelProps): string[] {
  const normalizedLogo = normalizeLocalMediaPath(props.logoPath);
  const normalizedAudio = normalizeLocalMediaPath(props.audioPath);
  const sceneImages = props.scenes.map((s) => normalizeLocalMediaPath(s.imagePath));
  return [
    ...sceneImages,
    normalizedAudio,
    normalizedLogo,
  ].filter((p): p is string => Boolean(p));
}

export async function renderNewsReelWithRemotion(
  options: RenderNewsReelOptions
): Promise<{ outputPath: string; durationInFrames: number; renderMs: number }> {
  const started = Date.now();
  const normalizedLogo = normalizeLocalMediaPath(options.props.logoPath);
  const normalizedAudio = normalizeLocalMediaPath(options.props.audioPath) || options.props.audioPath;
  const normalizedScenes = options.props.scenes.map((s) => ({
    ...s,
    imagePath: normalizeLocalMediaPath(s.imagePath) || s.imagePath,
  }));
  const localPaths = resolveLocalMediaCandidates({
    ...options.props,
    audioPath: normalizedAudio,
    logoPath: normalizedLogo,
    scenes: normalizedScenes,
  });
  const mediaServer = await startLocalMediaServer(localPaths);

  try {
    const mappedProps: NewsReelProps = {
      ...options.props,
      audioPath: mediaServer.urlMap.get(normalizedAudio) || normalizedAudio,
      logoPath: normalizedLogo ? mediaServer.urlMap.get(normalizedLogo) || normalizedLogo : options.props.logoPath,
      scenes: normalizedScenes.map((s) => ({
        ...s,
        imagePath: mediaServer.urlMap.get(s.imagePath) || s.imagePath,
      })),
    };

    const serveUrl = await ensureRemotionBundle();
    const composition = await selectComposition({
      serveUrl,
      id: 'NewsReel',
      inputProps: mappedProps,
    });

    const parsedConcurrency = Number.parseInt(
      process.env.REMOTION_CONCURRENCY || '',
      10
    );
    const concurrency =
      options.concurrency ??
      (Number.isFinite(parsedConcurrency) && parsedConcurrency > 0
        ? parsedConcurrency
        : 2);

    await renderMedia({
      composition,
      serveUrl,
      codec: 'h264',
      pixelFormat: 'yuv420p',
      outputLocation: options.outputPath,
      inputProps: mappedProps,
      concurrency,
      chromiumOptions: {
        enableMultiProcessOnLinux: true,
        gl: 'angle',
      },
    });

    return {
      outputPath: options.outputPath,
      durationInFrames: composition.durationInFrames,
      renderMs: Date.now() - started,
    };
  } finally {
    await mediaServer.close();
  }
}

export type { NewsReelProps, NewsScene, WordCaption, LowerThird } from './types.js';
