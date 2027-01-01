/**
 * Adaptador determinista de copy por plataforma (sin costo extra de LLM).
 * Facebook conserva su caption actual; Instagram y TikTok evitan URLs muertas;
 * YouTube Shorts añade #Shorts y conserva el enlace canónico en la descripción.
 */

export interface MultichannelContentInput {
  title: string;
  summary?: string;
  caption?: string;
  articleUrl: string;
  zone?: string;
  categoryLabel?: string;
  tags?: string[];
  sourceName?: string;
}

export interface MultichannelContentPack {
  facebook: { caption: string };
  instagram: { caption: string; hashtags: string[] };
  tiktok: { caption: string; hashtags: string[] };
  youtubeShorts: { title: string; description: string };
}

function cleanSpaces(text: string): string {
  return (text || '').replace(/\s+/g, ' ').trim();
}

function stripUrls(text: string): string {
  return cleanSpaces((text || '').replace(/https?:\/\/\S+/gi, ''));
}

function buildHashtags(input: MultichannelContentInput, maxCount: number): string[] {
  const tags: string[] = [];
  const push = (raw: string) => {
    const clean = raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]/g, '');
    if (clean.length < 3) return;
    const tag = `#${clean}`;
    if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      tags.push(tag);
    }
  };

  push(input.zone || 'Cuenca');
  push('Cuenca');
  push('Azuay');
  push('Ecuador');
  if (input.categoryLabel) push(input.categoryLabel);
  for (const t of input.tags || []) {
    if (tags.length >= maxCount) break;
    push(t);
  }
  return tags.slice(0, maxCount);
}

function truncateClean(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, Math.max(0, maxLen - 1)).trimEnd();
  const lastSpace = slice.lastIndexOf(' ');
  const trimmed = lastSpace > maxLen * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${trimmed}…`;
}

export function adaptContentForPlatforms(
  input: MultichannelContentInput
): MultichannelContentPack {
  const title = cleanSpaces(input.title);
  const rawBody = stripUrls(input.summary || input.caption || title);
  const firstSentence = rawBody.split(/(?<=[.!?])\s+/)[0] || rawBody;

  const fbCaption = (input.caption || `${title}\n\n${rawBody}`).trim();

  // Instagram: gancho + dato breve + CTA enlace en bio + máx 5 hashtags (sin URL muerta)
  const igHashtags = buildHashtags(input, 5);
  const igBody =
    firstSentence.toLowerCase() === title.toLowerCase()
      ? rawBody
      : firstSentence;
  const igDraft = [
    title,
    igBody && igBody !== title ? igBody : '',
    'Lee la nota completa en cholofino.com (enlace en bio).',
    igHashtags.join(' '),
  ]
    .filter(Boolean)
    .join('\n\n');
  const instagramCaption = igDraft.length <= 2200 ? igDraft : truncateClean(igDraft, 2200);

  // TikTok: ultra corto <= 300 chars con 3–5 hashtags locales, sin URL muerta
  const ttHashtags = buildHashtags(input, 4);
  const ttTagLine = ttHashtags.join(' ');
  const maxTtLead = Math.max(40, 298 - ttTagLine.length);
  const ttLead = truncateClean(title, maxTtLead);
  const tiktokCaption = `${ttLead} ${ttTagLine}`.trim().slice(0, 300);

  // YouTube Shorts: título <= 100 chars terminando con #Shorts
  const shortsSuffix = ' #Shorts';
  const shortsTitle = `${truncateClean(title, 100 - shortsSuffix.length)}${shortsSuffix}`;
  const ytLines = [
    rawBody,
    input.sourceName ? `Fuente: ${cleanSpaces(input.sourceName)}` : '',
    `Nota completa: ${input.articleUrl}`,
    igHashtags.slice(0, 4).join(' '),
  ].filter(Boolean);
  const ytDesc = ytLines.join('\n\n').slice(0, 1500);

  return {
    facebook: { caption: fbCaption },
    instagram: { caption: instagramCaption, hashtags: igHashtags },
    tiktok: { caption: tiktokCaption, hashtags: ttHashtags },
    youtubeShorts: { title: shortsTitle, description: ytDesc },
  };
}
