import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

interface GitHubAsset {
  id: number;
  name: string;
  created_at: string;
  browser_download_url: string;
}

interface GitHubRelease {
  id: number;
  assets: GitHubAsset[];
}

function resolveGitHubToken(): string {
  const envToken = process.env.GITHUB_TOKEN?.trim();
  if (envToken) return envToken;
  try {
    const cliToken = execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (cliToken) return cliToken;
  } catch {
    // gh CLI no disponible o sin sesión
  }
  throw new Error('Se requiere GITHUB_TOKEN o sesión activa en gh para alojar videos MP4 en Releases.');
}

async function getOrCreateVideoRelease(repo: string, token: string): Promise<GitHubRelease> {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'CholofinoVideoUploader/8.3',
  };

  const getRes = await fetch(`https://api.github.com/repos/${repo}/releases/tags/videos-latest`, {
    headers,
  });

  if (getRes.ok) {
    return (await getRes.json()) as GitHubRelease;
  }

  if (getRes.status !== 404) {
    throw new Error(`GitHub Release GET HTTP ${getRes.status}: ${await getRes.text()}`);
  }

  const createRes = await fetch(`https://api.github.com/repos/${repo}/releases`, {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      tag_name: 'videos-latest',
      name: 'Cholofino Videos Automáticos',
      body: 'Alojamiento temporal de videos MP4 9:16 generados por el pipeline Cholofino para publicación en Facebook.',
      draft: false,
      prerelease: false,
    }),
  });

  if (!createRes.ok) {
    throw new Error(`GitHub Release POST HTTP ${createRes.status}: ${await createRes.text()}`);
  }

  return (await createRes.json()) as GitHubRelease;
}

/**
 * Sube un video MP4 al Release público `videos-latest` de GitHub y retorna su URL HTTPS directa.
 */
export async function uploadVideoToGitHubRelease(
  videoPath: string,
  repo = process.env.GITHUB_REPO?.trim() || 'Dolvak12/noticiasCholoFino'
): Promise<string> {
  const token = resolveGitHubToken();
  const fileName = basename(videoPath);
  const release = await getOrCreateVideoRelease(repo, token);

  const authHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'CholofinoVideoUploader/8.3',
  };

  const assets = Array.isArray(release.assets) ? release.assets : [];

  // Reemplazar si ya existe un asset con el mismo nombre para evitar HTTP 422
  const duplicate = assets.find((a) => a.name === fileName);
  if (duplicate) {
    await fetch(`https://api.github.com/repos/${repo}/releases/assets/${duplicate.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
  }

  // Conservar como máximo 15 assets recientes para no acumular binarios históricos
  const remaining = assets
    .filter((a) => a.name !== fileName)
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  while (remaining.length >= 15) {
    const oldest = remaining.shift();
    if (!oldest) break;
    await fetch(`https://api.github.com/repos/${repo}/releases/assets/${oldest.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
  }

  const videoBytes = readFileSync(videoPath);
  const uploadUrl = `https://uploads.github.com/repos/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(
    fileName
  )}`;

  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'video/mp4',
      'Content-Length': String(videoBytes.byteLength),
    },
    body: videoBytes,
  });

  if (!uploadRes.ok) {
    throw new Error(`GitHub Release upload HTTP ${uploadRes.status}: ${await uploadRes.text()}`);
  }

  const uploaded = (await uploadRes.json()) as { browser_download_url?: string };
  if (!uploaded.browser_download_url) {
    throw new Error('GitHub Release upload no devolvió browser_download_url');
  }

  return uploaded.browser_download_url;
}
