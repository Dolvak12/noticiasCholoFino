import { existsSync, readFileSync, statSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

/**
 * Extractor ligero de capa de texto digital en PDFs oficiales (SERCOP, Municipio, ETAPA, etc.)
 * sin dependencias externas ni ONNX, diseñado para el techo de 952 MiB de RAM en Oracle Always Free.
 *
 * Si el PDF es escaneado (sin capa de texto digital suficiente), devuelve `scanned_needs_ocr`
 * y jamás inventa contenido.
 */

export const MAX_PDF_FILE_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_STREAM_INFLATE_BYTES = 2 * 1024 * 1024; // 2 MB por stream
export const MAX_TOTAL_INFLATED_BYTES = 12 * 1024 * 1024; // 12 MB acumulados
export const MAX_EXTRACTED_TEXT_CHARS = 120_000;
export const MIN_DIGITAL_TEXT_CHARS = 40;

export type LightweightPdfStatus =
  | 'ok'
  | 'scanned_needs_ocr'
  | 'encrypted_pdf'
  | 'too_large'
  | 'not_a_pdf'
  | 'file_missing'
  | 'parse_error';

export interface LightweightPdfResult {
  status: LightweightPdfStatus;
  text: string;
  isLikelyScanned: boolean;
  streamsScanned: number;
  flateStreamsDecoded: number;
  warnings: string[];
}

export interface LightweightPdfOptions {
  maxFileBytes?: number;
  maxStreamInflateBytes?: number;
  maxTotalInflatedBytes?: number;
  maxChars?: number;
}

function winAnsiByteToChar(code: number): string {
  const specials: Record<number, string> = {
    0x80: '\u20AC',
    0x82: '\u201A',
    0x84: '\u201E',
    0x85: '\u2026',
    0x91: '\u2018',
    0x92: '\u2019',
    0x93: '\u201C',
    0x94: '\u201D',
    0x95: '\u2022',
    0x96: '\u2013',
    0x97: '\u2014',
  };
  if (specials[code]) return specials[code]!;
  return String.fromCharCode(code & 0xff);
}

function decodePdfLiteralString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch !== '\\') {
      out += winAnsiByteToChar(ch.charCodeAt(0));
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const next = raw[i]!;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '(' || next === ')' || next === '\\') out += next;
    else if (next === '\r' && raw[i + 1] === '\n') i += 1;
    else if (next === '\n' || next === '\r') {
      // continuación de línea PDF
    } else if (/[0-7]/.test(next)) {
      let oct = next;
      if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1]!)) {
        i += 1;
        oct += raw[i]!;
      }
      if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1]!)) {
        i += 1;
        oct += raw[i]!;
      }
      out += winAnsiByteToChar(Number.parseInt(oct, 8));
    } else {
      out += next;
    }
  }
  return out;
}

function parseToUnicodeMap(content: string, map: Map<number, string>): void {
  if (!content.includes('beginbfchar') && !content.includes('beginbfrange')) return;

  for (const block of content.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const entry of block[1]!.matchAll(/<([0-9A-Fa-f]{2,4})>\s*<([0-9A-Fa-f]{2,16})>/g)) {
      const code = Number.parseInt(entry[1]!, 16);
      const hex = entry[2]!;
      let decoded = '';
      for (let i = 0; i + 4 <= hex.length; i += 4) {
        decoded += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16));
      }
      if (!decoded && hex.length === 2) {
        decoded = winAnsiByteToChar(Number.parseInt(hex, 16));
      }
      if (decoded) map.set(code, decoded);
    }
  }

  for (const block of content.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const entry of block[1]!.matchAll(
      /<([0-9A-Fa-f]{2,4})>\s*<([0-9A-Fa-f]{2,4})>\s*<([0-9A-Fa-f]{2,4})>/g
    )) {
      const start = Number.parseInt(entry[1]!, 16);
      const end = Number.parseInt(entry[2]!, 16);
      let dest = Number.parseInt(entry[3]!, 16);
      if (end >= start && end - start <= 512) {
        for (let c = start; c <= end; c += 1) {
          map.set(c, String.fromCharCode(dest));
          dest += 1;
        }
      }
    }
  }
}

function decodePdfHexString(hexRaw: string, toUnicode: Map<number, string>): string {
  const clean = hexRaw.replace(/\s+/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  if (padded.toUpperCase().startsWith('FEFF') && padded.length >= 8) {
    let out = '';
    for (let i = 4; i + 4 <= padded.length; i += 4) {
      out += String.fromCharCode(Number.parseInt(padded.slice(i, i + 4), 16));
    }
    return out;
  }

  let out = '';
  if (toUnicode.size > 0 && padded.length % 4 === 0) {
    let hits = 0;
    let mapped = '';
    for (let i = 0; i + 4 <= padded.length; i += 4) {
      const code = Number.parseInt(padded.slice(i, i + 4), 16);
      const ch = toUnicode.get(code);
      if (ch !== undefined) {
        mapped += ch;
        hits += 1;
      } else if (code >= 0x20 && code <= 0xff) {
        mapped += winAnsiByteToChar(code);
      }
    }
    if (hits > 0) return mapped;
  }

  for (let i = 0; i + 2 <= padded.length; i += 2) {
    const code = Number.parseInt(padded.slice(i, i + 2), 16);
    const mapped = toUnicode.get(code);
    if (mapped !== undefined) out += mapped;
    else out += winAnsiByteToChar(code);
  }
  return out;
}

function readLiteralFromBlock(block: string, startParen: number): { value: string; nextIdx: number } {
  let depth = 1;
  let i = startParen + 1;
  let out = '';
  while (i < block.length && depth > 0) {
    const ch = block[i]!;
    if (ch === '\\') {
      out += ch;
      if (i + 1 < block.length) {
        i += 1;
        out += block[i]!;
      }
    } else if (ch === '(') {
      depth += 1;
      out += ch;
    } else if (ch === ')') {
      depth -= 1;
      if (depth > 0) out += ch;
    } else {
      out += ch;
    }
    i += 1;
  }
  return { value: out, nextIdx: i };
}

function extractTextFromContentStream(
  content: string,
  toUnicode: Map<number, string>
): string[] {
  const chunks: string[] = [];
  for (const btMatch of content.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)) {
    const block = btMatch[1]!;
    const tokens: Array<{ kind: 'lit' | 'hex' | 'num'; val: string }> = [];
    let i = 0;
    while (i < block.length) {
      const ch = block[i]!;
      if (ch === '(') {
        const lit = readLiteralFromBlock(block, i);
        tokens.push({ kind: 'lit', val: decodePdfLiteralString(lit.value) });
        i = lit.nextIdx;
        continue;
      }
      if (ch === '<' && block[i + 1] !== '<') {
        const end = block.indexOf('>', i + 1);
        if (end !== -1) {
          tokens.push({ kind: 'hex', val: decodePdfHexString(block.slice(i + 1, end), toUnicode) });
          i = end + 1;
          continue;
        }
      }
      if (ch === '[') {
        const arrEnd = block.indexOf(']', i + 1);
        if (arrEnd !== -1) {
          const arrSlice = block.slice(i + 1, arrEnd);
          let j = 0;
          let joined = '';
          while (j < arrSlice.length) {
            const c = arrSlice[j]!;
            if (c === '(') {
              const lit = readLiteralFromBlock(arrSlice, j);
              joined += decodePdfLiteralString(lit.value);
              j = lit.nextIdx;
            } else if (c === '<' && arrSlice[j + 1] !== '<') {
              const he = arrSlice.indexOf('>', j + 1);
              if (he !== -1) {
                joined += decodePdfHexString(arrSlice.slice(j + 1, he), toUnicode);
                j = he + 1;
              } else {
                j += 1;
              }
            } else if (c === '-' && /^-\d{3,}/.test(arrSlice.slice(j))) {
              const numM = arrSlice.slice(j).match(/^-(\d+(?:\.\d+)?)/);
              if (numM && Number(numM[1]) >= 180) joined += ' ';
              j += numM ? numM[0].length : 1;
            } else {
              j += 1;
            }
          }
          if (joined.trim()) tokens.push({ kind: 'lit', val: joined });
          i = arrEnd + 1;
          continue;
        }
      }
      const rest = block.slice(i);
      const opMatch = rest.match(/^(?:TJ|Tj|T\*|'|")\b/);
      if (opMatch) {
        const op = opMatch[0];
        if (op === 'T*' || op === "'" || op === '"') {
          if (tokens.length > 0) {
            const last = tokens[tokens.length - 1]!;
            if (last.kind !== 'num') chunks.push(last.val);
            tokens.length = 0;
          }
          chunks.push('\n');
        } else if (tokens.length > 0) {
          const last = tokens[tokens.length - 1]!;
          if (last.kind !== 'num') chunks.push(last.val);
          tokens.length = 0;
        }
        i += op.length;
        continue;
      }
      const tdMatch = rest.match(/^(?:TD|Td)\b/);
      if (tdMatch) {
        chunks.push('\n');
        i += tdMatch[0].length;
        continue;
      }
      i += 1;
    }
    chunks.push('\n');
  }
  return chunks;
}

function normalizeExtractedText(raw: string, maxChars: number): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxChars);
}

/**
 * Extrae capa de texto digital desde un Buffer PDF en memoria acotada.
 */
export function extractDigitalPdfTextFromBuffer(
  buf: Buffer,
  opts: LightweightPdfOptions = {}
): LightweightPdfResult {
  const maxFileBytes = opts.maxFileBytes ?? MAX_PDF_FILE_BYTES;
  const maxStreamInflateBytes = opts.maxStreamInflateBytes ?? MAX_STREAM_INFLATE_BYTES;
  const maxTotalInflatedBytes = opts.maxTotalInflatedBytes ?? MAX_TOTAL_INFLATED_BYTES;
  const maxChars = opts.maxChars ?? MAX_EXTRACTED_TEXT_CHARS;
  const warnings: string[] = [];

  if (buf.byteLength > maxFileBytes) {
    return {
      status: 'too_large',
      text: '',
      isLikelyScanned: false,
      streamsScanned: 0,
      flateStreamsDecoded: 0,
      warnings: [`PDF excede límite seguro (${buf.byteLength} > ${maxFileBytes} bytes).`],
    };
  }

  const head = buf.subarray(0, Math.min(1024, buf.byteLength)).toString('latin1');
  if (!head.includes('%PDF-')) {
    return {
      status: 'not_a_pdf',
      text: '',
      isLikelyScanned: false,
      streamsScanned: 0,
      flateStreamsDecoded: 0,
      warnings: ['El archivo no contiene una cabecera %PDF- válida.'],
    };
  }

  const fullLatin1 = buf.toString('latin1');
  if (/\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(fullLatin1)) {
    return {
      status: 'encrypted_pdf',
      text: '',
      isLikelyScanned: false,
      streamsScanned: 0,
      flateStreamsDecoded: 0,
      warnings: ['El PDF está cifrado (/Encrypt); no se puede extraer texto sin clave.'],
    };
  }

  const streamMarker = Buffer.from('stream');
  const endStreamMarker = Buffer.from('endstream');
  const decodedStreams: string[] = [];
  const toUnicode = new Map<number, string>();
  let streamsScanned = 0;
  let flateStreamsDecoded = 0;
  let totalInflatedBytes = 0;
  let offset = 0;

  while (offset < buf.byteLength) {
    const streamPos = buf.indexOf(streamMarker, offset);
    if (streamPos === -1) break;

    let dataStart = streamPos + streamMarker.length;
    if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buf[dataStart] === 0x0a || buf[dataStart] === 0x0d) dataStart += 1;
    else {
      offset = streamPos + streamMarker.length;
      continue;
    }

    const endPos = buf.indexOf(endStreamMarker, dataStart);
    if (endPos === -1) break;
    offset = endPos + endStreamMarker.length;

    let dataEnd = endPos;
    if (dataEnd > dataStart && buf[dataEnd - 1] === 0x0a) dataEnd -= 1;
    if (dataEnd > dataStart && buf[dataEnd - 1] === 0x0d) dataEnd -= 1;

    const dictSlice = buf
      .subarray(Math.max(0, streamPos - 512), streamPos)
      .toString('latin1');

    if (/\/Subtype\s*\/Image\b|\/DCTDecode\b|\/JPXDecode\b/.test(dictSlice)) {
      continue;
    }

    streamsScanned += 1;
    const isFlate = /\/FlateDecode\b|\/Fl\b/.test(dictSlice);
    const rawSlice = buf.subarray(dataStart, dataEnd);
    let content = '';

    if (isFlate) {
      if (totalInflatedBytes >= maxTotalInflatedBytes) {
        warnings.push('Límite acumulado de descompresión PDF alcanzado; se omitieron streams restantes.');
        break;
      }
      try {
        const remaining = Math.min(maxStreamInflateBytes, maxTotalInflatedBytes - totalInflatedBytes);
        const inflated = inflateSync(rawSlice, { maxOutputLength: remaining });
        totalInflatedBytes += inflated.byteLength;
        flateStreamsDecoded += 1;
        content = inflated.toString('latin1');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'inflate_error';
        warnings.push(`Stream FlateDecode omitido por límite o formato: ${msg.slice(0, 80)}`);
        continue;
      }
    } else {
      content = rawSlice.toString('latin1');
    }

    parseToUnicodeMap(content, toUnicode);
    if (content.includes('BT') && content.includes('ET')) {
      decodedStreams.push(content);
    }
  }

  const allChunks: string[] = [];
  for (const s of decodedStreams) {
    allChunks.push(...extractTextFromContentStream(s, toUnicode));
  }
  const text = normalizeExtractedText(allChunks.join(' '), maxChars);

  const readableCount = (text.match(/[A-Za-zÁÉÍÓÚÑáéíóúñ0-9]/g) || []).length;
  if (readableCount < MIN_DIGITAL_TEXT_CHARS) {
    warnings.push(
      'No se encontró capa de texto digital suficiente; probablemente es un PDF escaneado que requiere OCR.'
    );
    return {
      status: 'scanned_needs_ocr',
      text: '',
      isLikelyScanned: true,
      streamsScanned,
      flateStreamsDecoded,
      warnings,
    };
  }

  return {
    status: 'ok',
    text,
    isLikelyScanned: false,
    streamsScanned,
    flateStreamsDecoded,
    warnings,
  };
}

export function extractDigitalPdfText(
  filePath: string,
  opts: LightweightPdfOptions = {}
): LightweightPdfResult {
  const maxFileBytes = opts.maxFileBytes ?? MAX_PDF_FILE_BYTES;
  if (!existsSync(filePath)) {
    return {
      status: 'file_missing',
      text: '',
      isLikelyScanned: false,
      streamsScanned: 0,
      flateStreamsDecoded: 0,
      warnings: [`Archivo no encontrado: ${filePath}`],
    };
  }

  try {
    const st = statSync(filePath);
    if (st.size > maxFileBytes) {
      return {
        status: 'too_large',
        text: '',
        isLikelyScanned: false,
        streamsScanned: 0,
        flateStreamsDecoded: 0,
        warnings: [`PDF excede límite seguro (${st.size} > ${maxFileBytes} bytes).`],
      };
    }
    const buf = readFileSync(filePath);
    return extractDigitalPdfTextFromBuffer(buf, opts);
  } catch (err) {
    return {
      status: 'parse_error',
      text: '',
      isLikelyScanned: false,
      streamsScanned: 0,
      flateStreamsDecoded: 0,
      warnings: [err instanceof Error ? err.message : 'Error leyendo PDF.'],
    };
  }
}
