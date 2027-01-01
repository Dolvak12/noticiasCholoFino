import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';

/**
 * Verificador OSINT forense ligero (0 dependencias externas, bajo consumo de RAM).
 * Inspecciona magic bytes, dimensiones, EXIF JPEG (fecha, software, GPS sin datos personales),
 * chunks PNG tEXt/iTXt y firmas C2PA/XMP de edición o generación por IA.
 *
 * Honestidad técnica: la ausencia de EXIF es normal en archivos de WhatsApp o redes sociales;
 * nunca se presenta como prueba de manipulación ni de autenticidad absoluta.
 */

export const MAX_OSINT_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_SCAN_SLICE_BYTES = 512 * 1024; // 512 KB para escaneo de metadatos

const CUENCA_BOUNDS = {
  minLat: -3.12,
  maxLat: -2.68,
  minLng: -79.42,
  maxLng: -78.75,
};

export type MediaForensicVerdict = 'verificado' | 'revisar' | 'alerta_manipulacion';

export interface MediaForensicReport {
  sha256: string | null;
  byteSize: number;
  detectedMime: 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'application/pdf' | 'unknown';
  declaredExtension: string;
  extensionMismatch: boolean;
  dimensions?: { width: number; height: number };
  hasExif: boolean;
  capturedAt?: string;
  gps?: { lat: number; lng: number; insideCuenca: boolean };
  hasC2paManifest: boolean;
  editingSoftware: string[];
  aiSignals: string[];
  flags: string[];
  verdict: MediaForensicVerdict;
  requiresHumanReview: boolean;
  notes: string[];
}

export interface MediaForensicOptions {
  filename?: string;
  claimedDateIso?: string;
  expectCuenca?: boolean;
}

const EDITING_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'Adobe Photoshop', re: /adobe\s*photoshop/i },
  { label: 'GIMP', re: /\bgimp\b/i },
  { label: 'Canva', re: /\bcanva\b/i },
  { label: 'Adobe Lightroom', re: /adobe\s*(?:photoshop\s*)?lightroom/i },
  { label: 'Snapseed', re: /\bsnapseed\b/i },
];

const AI_SIGNAL_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'Midjourney', re: /\bmidjourney\b/i },
  { label: 'DALL-E', re: /\bdall[- ]?e\b/i },
  { label: 'Stable Diffusion', re: /stable\s*diffusion/i },
  { label: 'ComfyUI', re: /\bcomfyui\b/i },
  { label: 'Adobe Firefly', re: /adobe\s*firefly/i },
  { label: 'c2pa.ai_generated', re: /c2pa\.ai_generated|trainedalgorithmicmedia/i },
  { label: 'Google Imagen / Gemini', re: /\bgoogle\s+imagen\b|\bmade\s+with\s+google\s+ai\b/i },
];

const EXPECTED_EXT_BY_MIME: Record<MediaForensicReport['detectedMime'], readonly string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'video/mp4': ['.mp4', '.m4v', '.mov'],
  'application/pdf': ['.pdf'],
  unknown: [],
};

function detectMime(buf: Buffer): MediaForensicReport['detectedMime'] {
  if (buf.byteLength >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.byteLength >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    buf.byteLength >= 12 &&
    buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buf.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.byteLength >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
    return 'video/mp4';
  }
  if (buf.byteLength >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    return 'application/pdf';
  }
  return 'unknown';
}

function readDimensions(
  buf: Buffer,
  mime: MediaForensicReport['detectedMime']
): { width: number; height: number } | undefined {
  if (mime === 'image/png' && buf.byteLength >= 24) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w > 0 && h > 0 && w < 50_000 && h < 50_000) return { width: w, height: h };
  }
  if (mime === 'image/jpeg') {
    let i = 2;
    while (i + 9 < buf.byteLength) {
      if (buf[i] !== 0xff) break;
      const marker = buf[i + 1]!;
      if (marker === 0xc0 || marker === 0xc2) {
        const h = buf.readUInt16BE(i + 5);
        const w = buf.readUInt16BE(i + 7);
        if (w > 0 && h > 0) return { width: w, height: h };
        break;
      }
      const len = buf.readUInt16BE(i + 2);
      if (len < 2) break;
      i += 2 + len;
    }
  }
  if (mime === 'image/webp' && buf.byteLength >= 30) {
    const chunk = buf.subarray(12, 16).toString('latin1');
    if (chunk === 'VP8X') {
      const w = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16));
      const h = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16));
      if (w > 0 && h > 0) return { width: w, height: h };
    }
  }
  return undefined;
}

function readU16(buf: Buffer, off: number, le: boolean): number {
  return le ? buf.readUInt16LE(off) : buf.readUInt16BE(off);
}
function readU32(buf: Buffer, off: number, le: boolean): number {
  return le ? buf.readUInt32LE(off) : buf.readUInt32BE(off);
}

function readAsciiAt(buf: Buffer, tiffStart: number, off: number, count: number): string {
  const start = tiffStart + off;
  const end = Math.min(buf.byteLength, start + count);
  if (start < 0 || start >= buf.byteLength || end <= start) return '';
  return buf.subarray(start, end).toString('latin1').replace(/\0.*$/, '').trim();
}

function readRationalTriple(
  buf: Buffer,
  tiffStart: number,
  off: number,
  le: boolean
): [number, number, number] | null {
  const base = tiffStart + off;
  if (base < 0 || base + 24 > buf.byteLength) return null;
  const vals: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const num = readU32(buf, base + i * 8, le);
    const den = readU32(buf, base + i * 8 + 4, le);
    if (den === 0) return null;
    vals.push(num / den);
  }
  return [vals[0]!, vals[1]!, vals[2]!];
}

function parseExifDateToIso(raw: string): string | undefined {
  const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return undefined;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
  return Number.isFinite(Date.parse(iso)) ? iso : undefined;
}

function parseJpegExif(buf: Buffer): {
  hasExif: boolean;
  capturedAt?: string;
  software?: string;
  gps?: { lat: number; lng: number };
} {
  let i = 2;
  while (i + 4 < buf.byteLength) {
    if (buf[i] !== 0xff) break;
    const marker = buf[i + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.byteLength) break;

    if (marker === 0xe1 && buf.subarray(i + 4, i + 10).toString('latin1') === 'Exif\0\0') {
      const tiffStart = i + 10;
      if (tiffStart + 8 > buf.byteLength) return { hasExif: true };
      const byteOrder = buf.subarray(tiffStart, tiffStart + 2).toString('latin1');
      const le = byteOrder === 'II';
      if (!le && byteOrder !== 'MM') return { hasExif: true };

      const ifd0Off = readU32(buf, tiffStart + 4, le);
      let capturedAt: string | undefined;
      let software: string | undefined;
      let exifIfdOff: number | undefined;
      let gpsIfdOff: number | undefined;

      const scanIfd = (relOff: number, cb: (tag: number, type: number, count: number, valOff: number) => void) => {
        const base = tiffStart + relOff;
        if (base < 0 || base + 2 > buf.byteLength) return;
        const entries = Math.min(128, readU16(buf, base, le));
        for (let e = 0; e < entries; e += 1) {
          const entryOff = base + 2 + e * 12;
          if (entryOff + 12 > buf.byteLength) break;
          cb(
            readU16(buf, entryOff, le),
            readU16(buf, entryOff + 2, le),
            readU32(buf, entryOff + 4, le),
            readU32(buf, entryOff + 8, le)
          );
        }
      };

      scanIfd(ifd0Off, (tag, type, count, valOff) => {
        if (tag === 0x0131 && type === 2 && count > 0 && count <= 128) {
          software = readAsciiAt(buf, tiffStart, valOff, count);
        } else if (tag === 0x0132 && type === 2 && count >= 19 && count <= 64 && !capturedAt) {
          capturedAt = parseExifDateToIso(readAsciiAt(buf, tiffStart, valOff, count));
        } else if (tag === 0x8769) {
          exifIfdOff = valOff;
        } else if (tag === 0x8825) {
          gpsIfdOff = valOff;
        }
      });

      if (exifIfdOff !== undefined) {
        scanIfd(exifIfdOff, (tag, type, count, valOff) => {
          if (tag === 0x9003 && type === 2 && count >= 19 && count <= 64) {
            capturedAt = parseExifDateToIso(readAsciiAt(buf, tiffStart, valOff, count)) ?? capturedAt;
          }
        });
      }

      let gps: { lat: number; lng: number } | undefined;
      if (gpsIfdOff !== undefined) {
        let latRef = '';
        let lngRef = '';
        let latDms: [number, number, number] | null = null;
        let lngDms: [number, number, number] | null = null;

        scanIfd(gpsIfdOff, (tag, _type, count, valOff) => {
          const entryRefChar = () => {
            const c = le ? valOff & 0xff : (valOff >>> 24) & 0xff;
            return String.fromCharCode(c).toUpperCase();
          };
          if (tag === 0x0001) latRef = entryRefChar();
          else if (tag === 0x0003) lngRef = entryRefChar();
          else if (tag === 0x0002 && count === 3) latDms = readRationalTriple(buf, tiffStart, valOff, le);
          else if (tag === 0x0004 && count === 3) lngDms = readRationalTriple(buf, tiffStart, valOff, le);
        });

        if (latDms && lngDms) {
          const [ld, lm, ls] = latDms as [number, number, number];
          const [gd, gm, gs] = lngDms as [number, number, number];
          let lat = ld + lm / 60 + ls / 3600;
          let lng = gd + gm / 60 + gs / 3600;
          if (latRef === 'S') lat = -Math.abs(lat);
          if (lngRef === 'W') lng = -Math.abs(lng);
          if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
            gps = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
          }
        }
      }

      return {
        hasExif: true,
        ...(capturedAt ? { capturedAt } : {}),
        ...(software ? { software } : {}),
        ...(gps ? { gps } : {}),
      };
    }

    i += 2 + len;
  }
  return { hasExif: false };
}

function collectMetadataTextFromBuffer(buf: Buffer, mime: MediaForensicReport['detectedMime']): string {
  const parts: string[] = [];
  if (mime === 'image/png') {
    let off = 8;
    while (off + 8 <= buf.byteLength) {
      const length = buf.readUInt32BE(off);
      const type = buf.subarray(off + 4, off + 8).toString('latin1');
      if (off + 12 + length > buf.byteLength) break;
      if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
        parts.push(buf.subarray(off + 8, off + 8 + Math.min(length, 16_384)).toString('latin1'));
      }
      if (type === 'IEND') break;
      off += 12 + length;
    }
  }
  const headSlice = buf.subarray(0, Math.min(buf.byteLength, MAX_SCAN_SLICE_BYTES)).toString('latin1');
  parts.push(headSlice);
  return parts.join('\n');
}

function isInsideCuencaBounds(lat: number, lng: number): boolean {
  return (
    lat >= CUENCA_BOUNDS.minLat &&
    lat <= CUENCA_BOUNDS.maxLat &&
    lng >= CUENCA_BOUNDS.minLng &&
    lng <= CUENCA_BOUNDS.maxLng
  );
}

/**
 * Ejecuta verificación forense determinista sobre un Buffer de imagen/video/PDF.
 */
export function verifyMediaBufferForensics(
  buf: Buffer,
  options: MediaForensicOptions = {}
): MediaForensicReport {
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const detectedMime = detectMime(buf);
  const declaredExtension = options.filename ? extname(options.filename).toLowerCase() : '';
  const expectedExts = EXPECTED_EXT_BY_MIME[detectedMime];
  const extensionMismatch = Boolean(
    declaredExtension &&
      detectedMime !== 'unknown' &&
      expectedExts.length > 0 &&
      !expectedExts.includes(declaredExtension)
  );
  const dimensions = readDimensions(buf, detectedMime);

  const exif = detectedMime === 'image/jpeg' ? parseJpegExif(buf) : { hasExif: false };
  const metadataBlob = collectMetadataTextFromBuffer(buf, detectedMime);
  const combinedScan = `${exif.software || ''}\n${metadataBlob}`;

  const hasC2paManifest = /\bjumb\b|\bc2pa\b|c2pa\.actions|c2pa\.assertions/i.test(metadataBlob);
  const editingSoftware = EDITING_PATTERNS.filter((p) => p.re.test(combinedScan)).map((p) => p.label);
  const aiSignals = AI_SIGNAL_PATTERNS.filter((p) => p.re.test(combinedScan)).map((p) => p.label);

  const flags: string[] = [];
  const notes: string[] = [];

  if (extensionMismatch) {
    flags.push('extension_mime_mismatch');
    notes.push(`La extensión "${declaredExtension}" no coincide con el formato real ${detectedMime}.`);
  }

  let gpsReport: MediaForensicReport['gps'];
  if (exif.gps) {
    const insideCuenca = isInsideCuencaBounds(exif.gps.lat, exif.gps.lng);
    gpsReport = { ...exif.gps, insideCuenca };
    if (options.expectCuenca !== false && !insideCuenca) {
      flags.push('gps_outside_cuenca');
      notes.push(
        `Coordenadas EXIF (${exif.gps.lat}, ${exif.gps.lng}) fuera de la geocerca de Cuenca/Azuay.`
      );
    }
  } else if (detectedMime === 'image/jpeg' && !exif.hasExif) {
    notes.push(
      'Sin metadatos EXIF (habitual en archivos compartidos por WhatsApp o redes sociales; no prueba manipulación ni autenticidad).'
    );
  }

  if (options.claimedDateIso && exif.capturedAt) {
    const claimedMs = Date.parse(options.claimedDateIso);
    const capturedMs = Date.parse(exif.capturedAt);
    if (Number.isFinite(claimedMs) && Number.isFinite(capturedMs)) {
      const diffHours = Math.abs(claimedMs - capturedMs) / 3_600_000;
      if (diffHours > 48) {
        flags.push('exif_date_drift_gt_48h');
        notes.push(
          `La fecha EXIF (${exif.capturedAt}) difiere más de 48 h de la fecha declarada (${options.claimedDateIso}).`
        );
      }
    }
  }

  if (editingSoftware.length > 0) {
    flags.push('editing_software_detected');
    notes.push(`Marcadores de edición detectados: ${editingSoftware.join(', ')}.`);
  }
  if (aiSignals.length > 0) {
    flags.push('ai_generation_signal');
    notes.push(`Señales de generación sintética/IA detectadas: ${aiSignals.join(', ')}.`);
  }
  if (hasC2paManifest) {
    notes.push('Se detectó estructura de manifiesto C2PA/JUMBF.');
  }

  let verdict: MediaForensicVerdict = 'verificado';
  if (aiSignals.length > 0) {
    verdict = 'alerta_manipulacion';
  } else if (flags.length > 0) {
    verdict = 'revisar';
  }

  return {
    sha256,
    byteSize: buf.byteLength,
    detectedMime,
    declaredExtension,
    extensionMismatch,
    ...(dimensions ? { dimensions } : {}),
    hasExif: exif.hasExif,
    ...(exif.capturedAt ? { capturedAt: exif.capturedAt } : {}),
    ...(gpsReport ? { gps: gpsReport } : {}),
    hasC2paManifest,
    editingSoftware,
    aiSignals,
    flags,
    verdict,
    requiresHumanReview: verdict !== 'verificado',
    notes,
  };
}

export function verifyMediaFileForensics(
  filePath: string,
  options: MediaForensicOptions = {}
): MediaForensicReport {
  if (!existsSync(filePath)) {
    return {
      sha256: null,
      byteSize: 0,
      detectedMime: 'unknown',
      declaredExtension: extname(filePath).toLowerCase(),
      extensionMismatch: false,
      hasExif: false,
      hasC2paManifest: false,
      editingSoftware: [],
      aiSignals: [],
      flags: ['file_missing'],
      verdict: 'revisar',
      requiresHumanReview: true,
      notes: [`Archivo no encontrado: ${filePath}`],
    };
  }
  const st = statSync(filePath);
  if (st.size > MAX_OSINT_FILE_BYTES) {
    return {
      sha256: null,
      byteSize: st.size,
      detectedMime: 'unknown',
      declaredExtension: extname(filePath).toLowerCase(),
      extensionMismatch: false,
      hasExif: false,
      hasC2paManifest: false,
      editingSoftware: [],
      aiSignals: [],
      flags: ['file_too_large'],
      verdict: 'revisar',
      requiresHumanReview: true,
      notes: [`Archivo excede el límite seguro (${st.size} > ${MAX_OSINT_FILE_BYTES} bytes).`],
    };
  }
  const buf = readFileSync(filePath);
  return verifyMediaBufferForensics(buf, {
    ...options,
    filename: options.filename ?? filePath,
  });
}
