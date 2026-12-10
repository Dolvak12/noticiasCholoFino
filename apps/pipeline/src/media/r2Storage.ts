import { createHash, createHmac } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { basename, resolve } from 'node:path';

export interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
}

export interface SignedR2Request {
  url: string;
  headers: Record<string, string>;
}

export interface OffloadArticleMediaInput {
  repoRoot: string;
  webPublicDir: string;
  webCoverRelativePath: string;
  webCoverSmRelativePath: string;
  fbCardRelativePath: string;
  storyCardRelativePath: string;
  webCoverAbsolutePath: string;
  webCoverSmAbsolutePath: string;
  fbCardAbsolutePath: string;
  storyCardAbsolutePath: string;
  mapImageRelativePath?: string;
  audioUrl?: string;
  videoAbsolutePath?: string;
  dryRun?: boolean;
}

export interface OffloadArticleMediaResult {
  coverImage: string;
  coverImageSm: string;
  fbCardImage: string;
  storyCardImage: string;
  mapImage?: string;
  audioUrl?: string;
  nativeVideoUrl?: string;
  fbCardLocalPath: string;
  storyCardLocalPath: string;
  uploadedCount: number;
}

export function getR2Config(): R2Config | null {
  const endpoint = process.env.R2_ENDPOINT?.trim().replace(/\/$/, '') || '';
  const bucket = process.env.R2_BUCKET?.trim() || '';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/$/, '') || '';

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey || !publicBaseUrl) {
    return null;
  }
  return { endpoint, bucket, accessKeyId, secretAccessKey, publicBaseUrl };
}

export function isR2Configured(): boolean {
  return getR2Config() !== null;
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeR2ObjectPath(bucket: string, objectKey: string): string {
  const cleanKey = objectKey.replace(/^\/+/, '');
  const segments = [bucket, ...cleanKey.split('/').filter(Boolean)].map((seg) =>
    encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  );
  return `/${segments.join('/')}`;
}

export function signR2Request(input: {
  method: 'PUT' | 'DELETE' | 'GET' | 'HEAD';
  endpoint: string;
  bucket: string;
  objectKey: string;
  accessKeyId: string;
  secretAccessKey: string;
  body?: Buffer;
  contentType?: string;
  cacheControl?: string;
  now?: Date;
}): SignedR2Request {
  const parsedEndpoint = new URL(input.endpoint);
  const host = parsedEndpoint.host;
  const canonicalUri = encodeR2ObjectPath(input.bucket, input.objectKey);
  const now = input.now || new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const payloadHash = sha256Hex(input.body ?? Buffer.alloc(0));

  const headerPairs: Array<[string, string]> = [
    ['host', host],
    ['x-amz-content-sha256', payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (input.cacheControl) {
    headerPairs.push(['cache-control', input.cacheControl]);
  }
  if (input.contentType) {
    headerPairs.push(['content-type', input.contentType]);
  }
  headerPairs.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = headerPairs.map(([k, v]) => `${k}:${v.trim()}\n`).join('');
  const signedHeaders = headerPairs.map(([k]) => k).join(';');
  const canonicalRequest = [
    input.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${input.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {
    Authorization: authorization,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (input.contentType) outHeaders['Content-Type'] = input.contentType;
  if (input.cacheControl) outHeaders['Cache-Control'] = input.cacheControl;

  return {
    url: `${parsedEndpoint.origin}${canonicalUri}`,
    headers: outHeaders,
  };
}

export async function uploadBufferToR2(
  buf: Buffer,
  objectKey: string,
  contentType: string
): Promise<string | null> {
  const cfg = getR2Config();
  if (!cfg) return null;

  const cleanKey = objectKey.replace(/^\/+/, '');
  const signed = signR2Request({
    method: 'PUT',
    endpoint: cfg.endpoint,
    bucket: cfg.bucket,
    objectKey: cleanKey,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    body: buf,
    contentType,
    cacheControl: 'public, max-age=31536000, immutable',
  });

  try {
    const res = await fetch(signed.url, {
      method: 'PUT',
      headers: signed.headers,
      body: new Uint8Array(buf),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      console.warn(`[R2] Error PUT ${cleanKey}: HTTP ${res.status} ${bodyText.slice(0, 140)}`);
      return null;
    }
    return `${cfg.publicBaseUrl}/${cleanKey}`;
  } catch (err) {
    console.warn(`[R2] Fallo subiendo ${cleanKey}:`, (err as Error).message);
    return null;
  }
}

export async function deleteObjectFromR2(objectKey: string): Promise<boolean> {
  const cfg = getR2Config();
  if (!cfg) return false;

  const cleanKey = objectKey.replace(/^\/+/, '');
  const signed = signR2Request({
    method: 'DELETE',
    endpoint: cfg.endpoint,
    bucket: cfg.bucket,
    objectKey: cleanKey,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
  });

  try {
    const res = await fetch(signed.url, {
      method: 'DELETE',
      headers: signed.headers,
      signal: AbortSignal.timeout(12000),
    });
    return res.ok || res.status === 204;
  } catch {
    return false;
  }
}

async function verifyPublicR2Url(url: string): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(8000),
    });
    return { ok: res.status === 200, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

async function uploadAndCleanupLocalAsset(
  absPath: string,
  objectKey: string,
  contentType: string,
  stagePath?: string
): Promise<{ publicUrl?: string; localStagedPath: string }> {
  if (!existsSync(absPath)) {
    return { localStagedPath: absPath };
  }

  const buf = readFileSync(absPath);
  const publicUrl = await uploadBufferToR2(buf, objectKey, contentType);
  if (!publicUrl) {
    return { localStagedPath: absPath };
  }

  let localStagedPath = absPath;
  if (stagePath) {
    mkdirSync(resolve(stagePath, '..'), { recursive: true });
    copyFileSync(absPath, stagePath);
    localStagedPath = stagePath;
  }

  try {
    unlinkSync(absPath);
  } catch {
    // No bloquear si Windows/sistema retiene temporalmente el archivo
  }

  return { publicUrl, localStagedPath };
}

/**
 * Uploads an article MP4 Reel to Cloudflare R2 (`videos/<file>.mp4`) if R2 is configured
 * and publicly accessible, preserving the local file so Facebook Outbox can upload it too.
 */
export async function uploadVideoToR2IfConfigured(
  videoAbsolutePath?: string,
  dryRun = false
): Promise<string | undefined> {
  if (dryRun || !videoAbsolutePath || !existsSync(videoAbsolutePath) || !isR2Configured()) {
    return undefined;
  }
  try {
    const videoBuf = readFileSync(videoAbsolutePath);
    const videoUrl = await uploadBufferToR2(
      videoBuf,
      `videos/${basename(videoAbsolutePath)}`,
      'video/mp4'
    );
    if (!videoUrl) return undefined;
    const probe = await verifyPublicR2Url(videoUrl);
    if (!probe.ok) {
      console.warn(
        `[R2] Video MP4 no accesible públicamente (HTTP ${probe.status}); usando respaldo Facebook.`
      );
      return undefined;
    }
    return videoUrl;
  } catch (err) {
    console.warn(`[R2] Error subiendo video MP4 (${(err as Error).message}); usando respaldo.`);
    return undefined;
  }
}

/**
 * Offloads newly generated article images, audio MP3, and optional MP4 video to Cloudflare R2
 * while staging copies for Facebook Outbox inside `apps/pipeline/out/r2-staged/` (gitignored).
 */
export async function offloadArticleMediaToR2(
  input: OffloadArticleMediaInput
): Promise<OffloadArticleMediaResult> {
  const defaultOut: OffloadArticleMediaResult = {
    coverImage: input.webCoverRelativePath,
    coverImageSm: input.webCoverSmRelativePath,
    fbCardImage: input.fbCardRelativePath,
    storyCardImage: input.storyCardRelativePath,
    mapImage: input.mapImageRelativePath,
    audioUrl: input.audioUrl,
    fbCardLocalPath: input.fbCardAbsolutePath,
    storyCardLocalPath: input.storyCardAbsolutePath,
    uploadedCount: 0,
  };

  if (input.dryRun || !isR2Configured()) {
    return defaultOut;
  }

  const stagedDir = resolve(input.repoRoot, 'apps/pipeline/out/r2-staged');
  let uploadedCount = 0;

  if (existsSync(input.webCoverAbsolutePath)) {
    const coverBuf = readFileSync(input.webCoverAbsolutePath);
    const coverUrl = await uploadBufferToR2(
      coverBuf,
      `news/${basename(input.webCoverAbsolutePath)}`,
      'image/webp'
    );
    if (coverUrl) {
      const probe = await verifyPublicR2Url(coverUrl);
      if (!probe.ok) {
        console.warn(
          `[R2] URL pública no accesible (HTTP ${probe.status}); conservando archivos locales para evitar portadas rotas.`
        );
        return defaultOut;
      }
      try {
        unlinkSync(input.webCoverAbsolutePath);
      } catch {
        // No bloquear si Windows/sistema retiene temporalmente el archivo
      }
      defaultOut.coverImage = coverUrl;
      uploadedCount++;
    }
  }

  const coverSmUp = await uploadAndCleanupLocalAsset(
    input.webCoverSmAbsolutePath,
    `news/${basename(input.webCoverSmAbsolutePath)}`,
    'image/webp'
  );
  if (coverSmUp.publicUrl) {
    defaultOut.coverImageSm = coverSmUp.publicUrl;
    uploadedCount++;
  }

  const fbUp = await uploadAndCleanupLocalAsset(
    input.fbCardAbsolutePath,
    `news/${basename(input.fbCardAbsolutePath)}`,
    'image/jpeg',
    resolve(stagedDir, basename(input.fbCardAbsolutePath))
  );
  if (fbUp.publicUrl) {
    defaultOut.fbCardImage = fbUp.publicUrl;
    defaultOut.fbCardLocalPath = fbUp.localStagedPath;
    uploadedCount++;
  }

  const storyUp = await uploadAndCleanupLocalAsset(
    input.storyCardAbsolutePath,
    `news/${basename(input.storyCardAbsolutePath)}`,
    'image/jpeg',
    resolve(stagedDir, basename(input.storyCardAbsolutePath))
  );
  if (storyUp.publicUrl) {
    defaultOut.storyCardImage = storyUp.publicUrl;
    defaultOut.storyCardLocalPath = storyUp.localStagedPath;
    uploadedCount++;
  }

  if (input.mapImageRelativePath && input.mapImageRelativePath.startsWith('/images/news/')) {
    const mapAbs = resolve(input.webPublicDir, input.mapImageRelativePath.slice(1));
    const mapMime = mapAbs.toLowerCase().endsWith('.png') ? 'image/png' : 'image/webp';
    const mapUp = await uploadAndCleanupLocalAsset(
      mapAbs,
      `news/${basename(mapAbs)}`,
      mapMime
    );
    if (mapUp.publicUrl) {
      defaultOut.mapImage = mapUp.publicUrl;
      uploadedCount++;
    }
  }

  if (input.audioUrl && input.audioUrl.startsWith('/audio/news/')) {
    const audioAbs = resolve(input.webPublicDir, input.audioUrl.slice(1));
    const audioUp = await uploadAndCleanupLocalAsset(
      audioAbs,
      `audio/${basename(audioAbs)}`,
      'audio/mpeg'
    );
    if (audioUp.publicUrl) {
      defaultOut.audioUrl = audioUp.publicUrl;
      uploadedCount++;
    }
  }

  if (input.videoAbsolutePath) {
    const nativeVideoUrl = await uploadVideoToR2IfConfigured(input.videoAbsolutePath, input.dryRun);
    if (nativeVideoUrl) {
      defaultOut.nativeVideoUrl = nativeVideoUrl;
      uploadedCount++;
    }
  }

  defaultOut.uploadedCount = uploadedCount;
  if (uploadedCount > 0) {
    console.log(`[R2] ${uploadedCount} activos subidos a R2 y retirados de Git local.`);
  }
  return defaultOut;
}
