export type NeighborRankName = 'Vecino' | 'Vigía del Barrio' | 'Referente de Cuenca';

export interface NeighborRankInput {
  approvedCount: number;
  confirmationsCount: number;
  referralsCount: number;
  helpedNeighborsCount: number;
}

export interface NeighborRankInfo {
  rank: NeighborRankName;
  nextRank: Exclude<NeighborRankName, 'Vecino'> | null;
  points: number;
  pointsToNext: number;
  progressPct: number;
  helpedNeighbors: number;
}

export interface DenunciasEntryContext {
  reportId: string;
  sector: string;
  referralCode: string;
  category: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF_CODE_RE = /^[A-Z0-9]{6,12}$/;
const SAFE_SECTOR_RE = /^[\p{L}\p{N} .,'()/\-]{2,80}$/u;
const SAFE_CAT_RE = /^[a-z_]{2,32}$/i;

export function sanitizeReferralCode(raw: string | null | undefined): string {
  const code = String(raw || '').trim().toUpperCase();
  return REF_CODE_RE.test(code) ? code : '';
}

function sanitizeSectorParam(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .replace(/https?:\/\/\S+|www\.\S+/gi, '')
    .replace(/[<>"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return SAFE_SECTOR_RE.test(cleaned) ? cleaned : '';
}

export function parseDenunciasEntryContext(search: string): DenunciasEntryContext {
  const params = new URLSearchParams(search || '');
  const rawReport = String(params.get('alerta') || '').trim();
  const rawCat = String(params.get('cat') || '').trim();
  return {
    reportId: UUID_RE.test(rawReport) ? rawReport.toLowerCase() : '',
    sector: sanitizeSectorParam(params.get('sector')),
    referralCode: sanitizeReferralCode(params.get('ref')),
    category: SAFE_CAT_RE.test(rawCat) ? rawCat.toLowerCase() : '',
  };
}

export function computeNeighborRank(input: NeighborRankInput): NeighborRankInfo {
  const approved = Math.max(0, Math.floor(Number(input.approvedCount) || 0));
  const confirmations = Math.max(0, Math.floor(Number(input.confirmationsCount) || 0));
  const referrals = Math.max(0, Math.floor(Number(input.referralsCount) || 0));
  const helpedNeighbors = Math.max(0, Math.floor(Number(input.helpedNeighborsCount) || 0));

  const points = approved * 10 + referrals * 15 + confirmations * 2;
  if (points >= 50) {
    return {
      rank: 'Referente de Cuenca',
      nextRank: null,
      points,
      pointsToNext: 0,
      progressPct: 100,
      helpedNeighbors,
    };
  }
  if (points >= 15) {
    return {
      rank: 'Vigía del Barrio',
      nextRank: 'Referente de Cuenca',
      points,
      pointsToNext: 50 - points,
      progressPct: Math.min(100, Math.max(0, Math.round(((points - 15) / 35) * 100))),
      helpedNeighbors,
    };
  }
  return {
    rank: 'Vecino',
    nextRank: 'Vigía del Barrio',
    points,
    pointsToNext: 15 - points,
    progressPct: Math.min(100, Math.max(0, Math.round((points / 15) * 100))),
    helpedNeighbors,
  };
}

export function buildAlertShareLink(
  origin: string,
  input: { reportId: string; sector?: string | null; referralCode?: string | null }
): string {
  const base = String(origin || 'https://cholofino.com').replace(/\/+$/, '');
  const params = new URLSearchParams();
  if (UUID_RE.test(String(input.reportId || '').trim())) {
    params.set('alerta', String(input.reportId).trim().toLowerCase());
  }
  const cleanSector = sanitizeSectorParam(input.sector);
  if (cleanSector) params.set('sector', cleanSector);
  const cleanRef = sanitizeReferralCode(input.referralCode);
  if (cleanRef) params.set('ref', cleanRef);
  const qs = params.toString();
  return qs ? `${base}/denuncias/?${qs}` : `${base}/denuncias/`;
}

export function buildAlertWhatsAppText(input: {
  title: string;
  sector: string;
  categoryLabel: string;
  confirmationsCount: number;
  stillActiveCount?: number;
  resolvedVotesCount?: number;
  url: string;
}): string {
  const count = Math.max(1, Math.floor(Number(input.confirmationsCount) || 1));
  const still = Math.max(0, Math.floor(Number(input.stillActiveCount) || 0));
  const resolved = Math.max(0, Math.floor(Number(input.resolvedVotesCount) || 0));
  const statusLine =
    resolved >= 2 && resolved > still
      ? 'Estado en vivo: vecinos indican que ya despejó'
      : still >= 1
        ? `Estado en vivo: confirmado activo (${still})`
        : `${count} ${count === 1 ? 'vecino lo vio' : 'vecinos lo vieron'}`;

  return [
    `Alerta en ${input.sector}, Cuenca (${input.categoryLabel}):`,
    `${input.title}`,
    statusLine,
    `Ver foto y punto exacto en Cholofino: ${input.url}`,
  ].join('\n');
}

export function buildInviteLink(
  origin: string,
  input: { referralCode: string; neighborhood?: string | null }
): string {
  const base = String(origin || 'https://cholofino.com').replace(/\/+$/, '');
  const params = new URLSearchParams();
  const code = sanitizeReferralCode(input.referralCode);
  if (code) params.set('ref', code);
  const sector = sanitizeSectorParam(input.neighborhood);
  if (sector) params.set('sector', sector);
  const qs = params.toString();
  return qs ? `${base}/denuncias/?${qs}` : `${base}/denuncias/`;
}

export function buildInviteWhatsAppText(input: {
  neighborhood?: string | null;
  url: string;
}): string {
  const sector = sanitizeSectorParam(input.neighborhood);
  const place = sector ? `${sector} (Cuenca)` : 'Cuenca';
  return [
    `Vecinos de ${place}: les comparto el mapa ciudadano de Cholofino para avisarnos en vivo de robos, vías cerradas y cortes de agua o luz en el barrio.`,
    `Entra gratis en un toque con Google: ${input.url}`,
  ].join('\n');
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let line = '';
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const testLine = line ? `${line} ${word}` : word;
    if (ctx.measureText(testLine).width <= maxWidth) {
      line = testLine;
    } else {
      if (line) lines.push(line);
      line = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = `${lines[maxLines - 1]!.replace(/[.,;:!?]+$/, '').slice(0, 42)}…`;
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadImageWithTimeout(src: string, timeoutMs = 4500): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => reject(new Error('timeout')), timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('load error'));
    };
    img.src = src;
  });
}

function drawFallbackSectorVisual(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  sector: string,
  accentColor: string
) {
  ctx.fillStyle = '#e8ecf2';
  ctx.fillRect(x, y, w, h);

  // Trazado cartográfico limpio tipo calles de Cuenca
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  for (let i = 1; i <= 5; i++) {
    ctx.beginPath();
    ctx.moveTo(x, y + (h / 6) * i + (i % 2 === 0 ? 12 : -10));
    ctx.lineTo(x + w, y + (h / 6) * i - (i % 2 === 0 ? 14 : -10));
    ctx.stroke();
  }
  for (let i = 1; i <= 4; i++) {
    ctx.beginPath();
    ctx.moveTo(x + (w / 5) * i - 25, y);
    ctx.lineTo(x + (w / 5) * i + 30, y + h);
    ctx.stroke();
  }

  // Río estilizado
  ctx.strokeStyle = '#93c5fd';
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.moveTo(x, y + h * 0.72);
  ctx.bezierCurveTo(x + w * 0.35, y + h * 0.62, x + w * 0.68, y + h * 0.85, x + w, y + h * 0.68);
  ctx.stroke();

  const cx = x + w / 2;
  const cy = y + h * 0.44;
  ctx.fillStyle = 'rgba(192, 22, 29, 0.16)';
  ctx.beginPath();
  ctx.arc(cx, cy, 74, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = accentColor || '#c0161d';
  ctx.beginPath();
  ctx.arc(cx, cy - 16, 28, Math.PI, 0, false);
  ctx.lineTo(cx, cy + 38);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy - 16, 11, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '700 28px system-ui, -apple-system, sans-serif';
  const badgeText = `${sector} · Cuenca`;
  const tw = Math.min(w - 80, ctx.measureText(badgeText).width + 48);
  drawRoundedRect(ctx, cx - tw / 2, cy + 58, tw, 52, 26);
  ctx.fillStyle = '#040C1B';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.fillText(badgeText, cx, cy + 93);
  ctx.textAlign = 'left';
}

export async function renderAlertShareCardBlob(input: {
  title: string;
  description: string;
  sector: string;
  categoryLabel: string;
  categoryColor: string;
  confirmationsCount: number;
  stillActiveCount: number;
  resolvedVotesCount: number;
  createdLabel: string;
  photoUrl?: string | null;
}): Promise<Blob> {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas no disponible');

  // Fondo papel editorial
  ctx.fillStyle = '#f8f7f3';
  ctx.fillRect(0, 0, W, H);

  // Cabecera institucional
  ctx.fillStyle = '#040C1B';
  ctx.fillRect(0, 0, W, 132);
  ctx.fillStyle = '#c0161d';
  ctx.fillRect(0, 124, W, 8);

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 34px system-ui, -apple-system, sans-serif';
  ctx.fillText('CHOLOFINO', 60, 66);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('DENUNCIAS CUENCA · REPORTE VERIFICADO', 60, 102);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  ctx.fillText(input.createdLabel || 'Cuenca en vivo', W - 60, 82);
  ctx.textAlign = 'left';

  // Pastilla categoría y sector
  const catColor = input.categoryColor || '#c0161d';
  ctx.font = '700 24px system-ui, -apple-system, sans-serif';
  const catText = input.categoryLabel.toUpperCase();
  const pillW = Math.min(440, ctx.measureText(catText).width + 44);
  drawRoundedRect(ctx, 60, 166, pillW, 48, 24);
  ctx.fillStyle = catColor;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(catText, 82, 198);

  ctx.fillStyle = '#141414';
  ctx.font = '700 26px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Sector: ${input.sector}`, 60 + pillW + 24, 199);

  // Imagen o mapa ilustrativo de sector
  const mediaX = 60;
  const mediaY = 242;
  const mediaW = W - 120;
  const mediaH = 500;
  ctx.save();
  drawRoundedRect(ctx, mediaX, mediaY, mediaW, mediaH, 24);
  ctx.clip();
  let photoDrawn = false;
  if (input.photoUrl) {
    try {
      const img = await loadImageWithTimeout(input.photoUrl);
      const scale = Math.max(mediaW / img.width, mediaH / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, mediaX + (mediaW - dw) / 2, mediaY + (mediaH - dh) / 2, dw, dh);
      photoDrawn = true;
    } catch {
      photoDrawn = false;
    }
  }
  if (!photoDrawn) {
    drawFallbackSectorVisual(ctx, mediaX, mediaY, mediaW, mediaH, input.sector, catColor);
  }
  ctx.restore();

  ctx.strokeStyle = '#dcd9d0';
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, mediaX, mediaY, mediaW, mediaH, 24);
  ctx.stroke();

  // Titular y resumen
  ctx.fillStyle = '#141414';
  ctx.font = '700 46px Georgia, "Times New Roman", serif';
  const titleLines = wrapCanvasText(ctx, input.title, W - 120, 3);
  let textY = 810;
  for (const line of titleLines) {
    ctx.fillText(line, 60, textY);
    textY += 56;
  }

  ctx.fillStyle = '#3d3d3a';
  ctx.font = '400 30px system-ui, -apple-system, sans-serif';
  const descLines = wrapCanvasText(ctx, input.description, W - 120, 3);
  textY += 12;
  for (const line of descLines) {
    ctx.fillText(line, 60, textY);
    textY += 40;
  }

  // Métricas sociales
  const metricY = 1138;
  const confCount = Math.max(1, Math.floor(Number(input.confirmationsCount) || 1));
  const confLabel = `${confCount} ${confCount === 1 ? 'vecino lo vio' : 'vecinos lo vieron'}`;
  ctx.font = '700 24px system-ui, -apple-system, sans-serif';
  const confW = ctx.measureText(confLabel).width + 44;
  drawRoundedRect(ctx, 60, metricY, confW, 50, 25);
  ctx.fillStyle = '#ebe8df';
  ctx.fill();
  ctx.fillStyle = '#141414';
  ctx.fillText(confLabel, 82, metricY + 33);

  const liveLabel =
    input.resolvedVotesCount >= 2 && input.resolvedVotesCount > input.stillActiveCount
      ? `Ya despejó (${input.resolvedVotesCount})`
      : input.stillActiveCount >= 1
        ? `Sigue pasando (${input.stillActiveCount})`
        : 'Confirmado en Cuenca';
  const liveBg =
    input.resolvedVotesCount >= 2 && input.resolvedVotesCount > input.stillActiveCount
      ? '#dcfce7'
      : '#fee2e2';
  const liveInk =
    input.resolvedVotesCount >= 2 && input.resolvedVotesCount > input.stillActiveCount
      ? '#166534'
      : '#991b1b';
  const liveW = ctx.measureText(liveLabel).width + 44;
  drawRoundedRect(ctx, 60 + confW + 18, metricY, liveW, 50, 25);
  ctx.fillStyle = liveBg;
  ctx.fill();
  ctx.fillStyle = liveInk;
  ctx.fillText(liveLabel, 60 + confW + 40, metricY + 33);

  // Pie de llamada a la acción
  ctx.fillStyle = '#040C1B';
  ctx.fillRect(0, H - 116, W, 116);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 25px system-ui, -apple-system, sans-serif';
  ctx.fillText('Mira la foto y ubicación exacta en:', 60, H - 64);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 28px system-ui, -apple-system, sans-serif';
  ctx.fillText('cholofino.com/denuncias', 60, H - 28);

  drawRoundedRect(ctx, W - 290, H - 86, 230, 56, 28);
  ctx.fillStyle = '#c0161d';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = '700 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('ABRIR MAPA', W - 175, H - 50);
  ctx.textAlign = 'left';

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('No se pudo generar la tarjeta PNG'))),
      'image/png'
    );
  });
}
