import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');

if (!fs.existsSync(DIST_DIR)) {
  console.error(`❌ No existe el directorio compilado: ${DIST_DIR}. Ejecuta "npm run build" primero.`);
  process.exit(1);
}

const errors = [];
let htmlFilesCount = 0;
let schemaCount = 0;
let internalLinksChecked = 0;

function walkHtmlFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkHtmlFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      results.push(fullPath);
    }
  }
  return results;
}

function addError(relPage, message) {
  errors.push(`[${relPage}] ${message}`);
}

function isValidHttpUrl(val) {
  return typeof val === 'string' && /^https?:\/\/[^/\s]+/i.test(val);
}

function containsUndefinedToken(value) {
  if (typeof value === 'string') {
    return value === 'undefined' || /\bundefined\b/.test(value);
  }
  if (Array.isArray(value)) {
    return value.some(containsUndefinedToken);
  }
  if (value && typeof value === 'object') {
    return Object.values(value).some(containsUndefinedToken);
  }
  return false;
}

function containsVercelDomain(value) {
  if (typeof value === 'string') {
    return value.includes('.vercel.app') && !value.includes('tecnano-solutions.vercel.app');
  }
  if (Array.isArray(value)) {
    return value.some(containsVercelDomain);
  }
  if (value && typeof value === 'object') {
    return Object.values(value).some(containsVercelDomain);
  }
  return false;
}

function validateImageField(relPage, typeName, imageField) {
  const list = Array.isArray(imageField) ? imageField : imageField ? [imageField] : [];
  if (list.length === 0) {
    addError(relPage, `${typeName}: "image" vacío o ausente.`);
    return;
  }
  for (const img of list) {
    const url = typeof img === 'string' ? img : img?.url;
    if (!isValidHttpUrl(url)) {
      addError(relPage, `${typeName}: image URL inválida (${String(url)}).`);
    }
  }
}

function validateAuthorField(relPage, typeName, authorField) {
  const list = Array.isArray(authorField) ? authorField : authorField ? [authorField] : [];
  if (list.length === 0) {
    addError(relPage, `${typeName}: "author" vacío o ausente.`);
    return;
  }
  for (const author of list) {
    if (!author?.name || !isValidHttpUrl(author?.url)) {
      addError(relPage, `${typeName}: author debe incluir "name" y "url" válidos.`);
    }
  }
}

function validateJsonLdSchema(relPage, schema) {
  if (!schema || typeof schema !== 'object') {
    addError(relPage, 'Schema JSON-LD no es un objeto válido.');
    return;
  }
  if (schema['@context'] !== 'https://schema.org') {
    addError(relPage, `Schema sin @context="https://schema.org" (recibido: ${String(schema['@context'])}).`);
  }
  const type = schema['@type'];
  if (!type || typeof type !== 'string') {
    addError(relPage, 'Schema sin @type válido.');
    return;
  }
  if (containsUndefinedToken(schema)) {
    addError(relPage, `${type}: contiene el literal "undefined".`);
  }
  if (containsVercelDomain(schema)) {
    addError(relPage, `${type}: contiene un dominio *.vercel.app heredado de Cholofino.`);
  }

  if (type === 'NewsArticle' || type === 'Article') {
    if (!schema.headline) addError(relPage, `${type}: falta headline.`);
    if (!schema.description) addError(relPage, `${type}: falta description.`);
    validateImageField(relPage, type, schema.image);
    if (!schema.datePublished) addError(relPage, `${type}: falta datePublished.`);
    if (!schema.dateModified) addError(relPage, `${type}: falta dateModified.`);
    validateAuthorField(relPage, type, schema.author);
    if (!isValidHttpUrl(schema.publisher?.logo?.url)) {
      addError(relPage, `${type}: falta publisher.logo.url válido.`);
    }
    if (!isValidHttpUrl(schema.mainEntityOfPage?.['@id'])) {
      addError(relPage, `${type}: falta mainEntityOfPage['@id'] válido.`);
    }
    if (type === 'NewsArticle') {
      if (!Array.isArray(schema.speakable?.cssSelector) || schema.speakable.cssSelector.length === 0) {
        addError(relPage, 'NewsArticle: falta speakable.cssSelector.');
      }
    }
  } else if (type === 'FAQPage') {
    if (!Array.isArray(schema.mainEntity) || schema.mainEntity.length === 0) {
      addError(relPage, 'FAQPage: mainEntity debe ser un arreglo no vacío.');
    } else {
      for (const item of schema.mainEntity) {
        if (item?.['@type'] !== 'Question' || !item?.name || !item?.acceptedAnswer?.text) {
          addError(relPage, 'FAQPage: pregunta mal formada en mainEntity.');
        }
      }
    }
  } else if (type === 'BreadcrumbList') {
    if (!Array.isArray(schema.itemListElement) || schema.itemListElement.length === 0) {
      addError(relPage, 'BreadcrumbList: itemListElement vacío.');
    } else {
      schema.itemListElement.forEach((el, idx) => {
        if (el?.position !== idx + 1 || !el?.name || !isValidHttpUrl(el?.item)) {
          addError(relPage, `BreadcrumbList: elemento #${idx + 1} inválido (${JSON.stringify(el)}).`);
        }
      });
    }
  } else if (type === 'NewsMediaOrganization') {
    if (schema.url !== 'https://cholofino.com') {
      addError(relPage, `NewsMediaOrganization: url esperada https://cholofino.com (recibida: ${String(schema.url)}).`);
    }
    if (!isValidHttpUrl(schema.logo?.url)) addError(relPage, 'NewsMediaOrganization: falta logo.url.');
    if (!isValidHttpUrl(schema.publishingPrinciples)) addError(relPage, 'NewsMediaOrganization: falta publishingPrinciples.');
    if (!isValidHttpUrl(schema.correctionsPolicy)) addError(relPage, 'NewsMediaOrganization: falta correctionsPolicy.');
    if (!isValidHttpUrl(schema.masthead)) addError(relPage, 'NewsMediaOrganization: falta masthead.');
  } else if (type === 'VideoObject') {
    if (!schema.name) addError(relPage, 'VideoObject: falta name.');
    if (!schema.description) addError(relPage, 'VideoObject: falta description.');
    if (!schema.uploadDate) addError(relPage, 'VideoObject: falta uploadDate.');
    const thumbs = Array.isArray(schema.thumbnailUrl)
      ? schema.thumbnailUrl
      : schema.thumbnailUrl
        ? [schema.thumbnailUrl]
        : [];
    if (thumbs.length === 0 || !thumbs.every(isValidHttpUrl)) {
      addError(relPage, 'VideoObject: thumbnailUrl inválido.');
    }
    if (!isValidHttpUrl(schema.contentUrl) && !isValidHttpUrl(schema.embedUrl)) {
      addError(relPage, 'VideoObject: falta contentUrl o embedUrl válido.');
    }
  } else if (type === 'CollectionPage') {
    if (!Array.isArray(schema.mainEntity?.itemListElement) || schema.mainEntity.itemListElement.length === 0) {
      addError(relPage, 'CollectionPage: mainEntity.itemListElement vacío.');
    }
  }
}

function internalHrefExistsInDist(href) {
  const clean = href.split('#')[0].split('?')[0];
  if (!clean || clean === '/') {
    return fs.existsSync(path.join(DIST_DIR, 'index.html'));
  }
  if (clean === '/404.html') {
    return fs.existsSync(path.join(DIST_DIR, '404.html'));
  }
  const rel = clean.replace(/^\/+/, '').replace(/\/+$/, '');
  const asDirIndex = path.join(DIST_DIR, rel, 'index.html');
  const asDirectFile = path.join(DIST_DIR, rel);
  return fs.existsSync(asDirIndex) || fs.existsSync(asDirectFile);
}

const TRACKED_INTERNAL_PREFIXES = [
  '/guias/',
  '/noticias/',
  '/sobre/',
  '/cuenca-hoy/',
  '/promesas/',
  '/tema/',
  '/marca/',
  '/envivo/',
  '/videos/',
  '/resumen-diario/',
  '/contacto/',
  '/privacidad/',
  '/terminos/',
  '/anunciate/',
  '/buscar/',
];

const htmlFiles = walkHtmlFiles(DIST_DIR);
for (const filePath of htmlFiles) {
  const relPage = path.relative(DIST_DIR, filePath).replace(/\\/g, '/');
  if (/^google[a-z0-9]+\.html$/i.test(relPage)) {
    continue;
  }
  htmlFilesCount += 1;
  const html = fs.readFileSync(filePath, 'utf8');

  if (relPage !== '404.html') {
    const canonicalMatch = html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i);
    if (!canonicalMatch) {
      addError(relPage, 'Falta <link rel="canonical">.');
    } else if (!canonicalMatch[1].startsWith('https://cholofino.com')) {
      addError(relPage, `Canonical inválido o fuera de cholofino.com: ${canonicalMatch[1]}`);
    }
  }

  const ldJsonRegex = /<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let foundOrg = false;
  let foundArticleOnNews = false;
  let foundVideoOnWatch = false;

  while ((match = ldJsonRegex.exec(html)) !== null) {
    schemaCount += 1;
    const raw = match[1].trim();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      addError(relPage, `JSON-LD inválido (${err.message}): ${raw.slice(0, 140)}...`);
      continue;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      validateJsonLdSchema(relPage, item);
      if (item?.['@type'] === 'NewsMediaOrganization') foundOrg = true;
      if (item?.['@type'] === 'NewsArticle') foundArticleOnNews = true;
      if (item?.['@type'] === 'VideoObject') foundVideoOnWatch = true;
    }
  }

  if (!foundOrg && relPage !== '404.html') {
    addError(relPage, 'Falta schema NewsMediaOrganization en la página.');
  }
  if (relPage.startsWith('noticias/') && relPage !== 'noticias/index.html' && !foundArticleOnNews) {
    addError(relPage, 'Página de noticia sin schema NewsArticle.');
  }
  if (relPage.startsWith('videos/') && relPage !== 'videos/index.html' && !foundVideoOnWatch) {
    addError(relPage, 'Página dedicada de video sin schema VideoObject.');
  }
  if (relPage.startsWith('guias/') && !html.includes('"@type":"CollectionPage"') && !html.includes('"@type":"Article"')) {
    addError(relPage, 'Página de guía sin schema Article ni CollectionPage.');
  }

  if (html.includes('class="data-chart"')) {
    const proseMatch = html.match(/id="articleBodyProse"[\s\S]*?<\/div>/);
    const sectionToCheck = proseMatch ? proseMatch[0] : html;
    if (/<pre\b/i.test(sectionToCheck)) {
      addError(relPage, 'Detectado bloque <pre> dentro del cuerpo en artículo con gráficos SVG data-chart.');
    }
    if (/&lt;(svg|rect|text|line)\b/i.test(sectionToCheck)) {
      addError(relPage, 'Detectado SVG escapado (&lt;svg/rect/text) dentro del artículo.');
    }
  }

  const hrefRegex = /\bhref=["'](\/[^"']+)["']/gi;
  let hrefMatch;
  while ((hrefMatch = hrefRegex.exec(html)) !== null) {
    const href = hrefMatch[1];
    if (!TRACKED_INTERNAL_PREFIXES.some((prefix) => href.startsWith(prefix))) {
      continue;
    }
    internalLinksChecked += 1;
    if (!internalHrefExistsInDist(href)) {
      addError(relPage, `Enlace interno roto en dist/: ${href}`);
    }
  }
}

const videoSitemapPath = path.join(DIST_DIR, 'video-sitemap.xml');
if (!fs.existsSync(videoSitemapPath)) {
  addError('video-sitemap.xml', 'Falta dist/video-sitemap.xml generado.');
} else {
  const vsXml = fs.readFileSync(videoSitemapPath, 'utf8');
  if (!vsXml.includes('<video:video>') || !vsXml.includes('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"')) {
    addError('video-sitemap.xml', 'video-sitemap.xml inválido o sin entradas <video:video>.');
  }
}

const robotsDistPath = path.join(DIST_DIR, 'robots.txt');
if (fs.existsSync(robotsDistPath)) {
  const robotsTxt = fs.readFileSync(robotsDistPath, 'utf8');
  if (!robotsTxt.includes('https://cholofino.com/video-sitemap.xml')) {
    addError('robots.txt', 'Falta Sitemap: https://cholofino.com/video-sitemap.xml en robots.txt.');
  }
}

if (errors.length > 0) {
  console.error(`❌ Falló validate-seo-schemas con ${errors.length} error(es):`);
  for (const err of errors.slice(0, 50)) {
    console.error(`  - ${err}`);
  }
  if (errors.length > 50) {
    console.error(`  ... y ${errors.length - 50} errores más.`);
  }
  process.exit(1);
}

console.log(
  `✅ SEO & JSON-LD OK: ${htmlFilesCount} páginas, ${schemaCount} bloques JSON-LD y ${internalLinksChecked} enlaces internos verificados (0 errores).`
);
