import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeParseHtml } from '../security/safeHtmlParser.js';
import { isCrimeOrPoliceNews } from '@cholofino/shared';
import type { FeaturedPersonCandidate } from './entityPortraitResolver.js';

/**
 * Banco de caras de FUNCIONARIOS y figuras públicas locales (Cholofino v7).
 *
 * Problema: concejales, gerentes de ETAPA/EMOV/Centrosur o directores casi nunca tienen foto en Wikidata/Commons.
 * Solución: cada vez que el pipeline lee una página OFICIAL (.gob.ec, .net.ec, .edu.ec) cuyo pie de foto o texto
 * alternativo nombra a una persona de la nota, guarda esa foto aquí. La próxima nota sobre esa persona ya tiene cara.
 *
 * Reglas duras:
 *  - Solo dominios oficiales; nunca medios privados (derechos de autor).
 *  - Nunca páginas de policía/fiscalía/justicia ni pies de foto de detenidos, víctimas o fallecidos.
 *  - Solo si el pie nombra a UNA persona conocida (nada de fotos grupales).
 *  - Sin reconocimiento facial: la identidad sale del pie de foto oficial. En uso, visualResolver aún pasa Vision QA.
 */

export interface PeopleBankPhoto {
  url: string;
  credit: string;
  sourcePage: string;
  caption: string;
  addedAt: string;
}

export interface PeopleBankPerson {
  name: string;
  aliases?: string[];
  role?: string;
  photos: PeopleBankPhoto[];
}

interface PeopleBankFile {
  updatedAt: string;
  people: Record<string, PeopleBankPerson>;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(__dirname, '../../../..');
const MAX_PHOTOS_PER_PERSON = 5;

const OFFICIAL_HOST_RE = /\.(gob|net|edu)\.ec$/i;
const BLOCKED_HOST_RE = /(policia|fiscalia|funcionjudicial|ministeriodelinterior|snai|ecu911)\./i;
const SENSITIVE_CAPTION_RE =
  /(detenid|aprehendid|procesad|sospechos|investigad|v[ií]ctima|fallecid|herid|occis|capturad|sentenciad|menor de edad|ni[ñn][oa]s?\b)/i;
const GROUP_CAPTION_RE =
  /(autoridades|asistentes|participantes|junto a|reuni[oó]n|delegaci[oó]n|equipo|integrantes|comitiva|moradores|vecinos)/i;
const BAD_IMAGE_RE = /(logo|icon|banner|sprite|avatar-default|placeholder|escudo|\.svg|\.gif)(\?|$|[-_.])/i;

export function foldName(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function bankPath(repoRoot: string): string {
  return resolve(repoRoot, 'data/people-bank.json');
}

export function loadPeopleBank(repoRoot = DEFAULT_REPO_ROOT): PeopleBankFile {
  const path = bankPath(repoRoot);
  if (!existsSync(path)) return { updatedAt: new Date(0).toISOString(), people: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as PeopleBankFile;
    return parsed && parsed.people ? parsed : { updatedAt: new Date(0).toISOString(), people: {} };
  } catch {
    return { updatedAt: new Date(0).toISOString(), people: {} };
  }
}

function savePeopleBank(bank: PeopleBankFile, repoRoot = DEFAULT_REPO_ROOT): void {
  const path = bankPath(repoRoot);
  mkdirSync(dirname(path), { recursive: true });
  bank.updatedAt = new Date().toISOString();
  writeFileSync(path, JSON.stringify(bank, null, 2) + '\n', 'utf-8');
}

/** Fotos ya verificadas para una persona (por nombre o alias), listas para visualResolver. */
export function lookupPeopleBank(name: string, repoRoot = DEFAULT_REPO_ROOT): FeaturedPersonCandidate[] {
  const key = foldName(name);
  if (!key || key.split(' ').length < 2) return [];
  const bank = loadPeopleBank(repoRoot);
  const person =
    bank.people[key] ||
    Object.values(bank.people).find((p) => (p.aliases || []).some((a) => foldName(a) === key));
  if (!person) return [];
  return person.photos.map((ph) => ({
    url: ph.url,
    creditLabel: ph.credit,
    isPortrait: true as const,
    personName: person.name,
  }));
}

export function addPersonPhoto(
  input: { name: string; role?: string; photo: Omit<PeopleBankPhoto, 'addedAt'> },
  repoRoot = DEFAULT_REPO_ROOT
): boolean {
  const key = foldName(input.name);
  if (!key || key.split(' ').length < 2) return false;
  const bank = loadPeopleBank(repoRoot);
  const person = bank.people[key] || { name: input.name.trim(), photos: [] };
  if (input.role && !person.role) person.role = input.role;
  if (person.photos.some((p) => p.url === input.photo.url)) return false;
  person.photos.unshift({ ...input.photo, addedAt: new Date().toISOString() });
  person.photos = person.photos.slice(0, MAX_PHOTOS_PER_PERSON);
  bank.people[key] = person;
  savePeopleBank(bank, repoRoot);
  return true;
}

/**
 * Lee las fotos de una página oficial y guarda las que tienen un pie que nombra a UNA de las personas dadas.
 * Devuelve cuántas fotos nuevas se agregaron.
 */
export function harvestOfficialPortraits(
  html: string,
  pageUrl: string,
  personNames: string[],
  pageContext: { title?: string; text?: string } = {},
  repoRoot = DEFAULT_REPO_ROOT
): number {
  let host = '';
  try {
    host = new URL(pageUrl).hostname.toLowerCase();
  } catch {
    return 0;
  }
  if (!OFFICIAL_HOST_RE.test(host) || BLOCKED_HOST_RE.test(host)) return 0;
  if (isCrimeOrPoliceNews(pageContext.title || '', (pageContext.text || '').slice(0, 1500))) return 0;

  const names = Array.from(new Set(personNames.map((n) => n.trim()).filter((n) => foldName(n).split(' ').length >= 2)));
  if (names.length === 0) return 0;

  let added = 0;
  try {
    const dom = safeParseHtml(html);
    if (!dom.ok) return 0;
    const { document } = dom;
    for (const img of Array.from(document.querySelectorAll('img')).slice(0, 60)) {
      const srcRaw = img.getAttribute('src') || img.getAttribute('data-src') || '';
      if (!srcRaw || BAD_IMAGE_RE.test(srcRaw)) continue;
      let src = '';
      try {
        src = new URL(srcRaw, pageUrl).toString();
      } catch {
        continue;
      }
      const width = Number.parseInt(img.getAttribute('width') || '0', 10);
      if (width > 0 && width < 200) continue;

      const figcaption = img.closest('figure')?.querySelector('figcaption')?.textContent || '';
      const caption = `${img.getAttribute('alt') || ''} ${img.getAttribute('title') || ''} ${figcaption}`
        .replace(/\s+/g, ' ')
        .trim();
      if (caption.length < 6 || SENSITIVE_CAPTION_RE.test(caption) || GROUP_CAPTION_RE.test(caption)) continue;

      const foldedCaption = ` ${foldName(caption)} `;
      const matched = names.filter((n) => foldedCaption.includes(` ${foldName(n)} `));
      if (matched.length !== 1) continue;

      if (
        addPersonPhoto(
          {
            name: matched[0],
            photo: {
              url: src,
              credit: `Foto: ${matched[0]} · ${host.replace(/^www\./, '')}`,
              sourcePage: pageUrl,
              caption: caption.slice(0, 200),
            },
          },
          repoRoot
        )
      ) {
        added++;
      }
    }
  } catch {
    return added;
  }
  return added;
}
