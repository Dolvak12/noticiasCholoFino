import type { NewsSource } from '@cholofino/shared';

/**
 * Allowlist estricta de fuentes oficiales y verificadas de Cuenca, Azuay y Ecuador.
 * Todas las URLs fueron verificadas con HTTP 200 y permiso en robots.txt.
 */
export const OFFICIAL_SOURCES: NewsSource[] = [
  {
    id: 'prefectura-azuay',
    name: 'Prefectura del Azuay',
    url: 'https://www.azuay.gob.ec/feed/',
    type: 'rss',
    sourceType: 'official',
    defaultCategory: 'politica',
    defaultZone: 'Azuay',
    allowedHosts: ['www.azuay.gob.ec', 'azuay.gob.ec'],
    active: true,
    trustLevel: 5,
    maxItemsPerFetch: 6,
  },
  {
    id: 'etapa-cuenca',
    name: 'ETAPA EP Cuenca',
    url: 'https://www.etapa.net.ec/feed',
    type: 'rss',
    sourceType: 'official',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
    allowedHosts: ['www.etapa.net.ec', 'etapa.net.ec'],
    active: true,
    trustLevel: 5,
    maxItemsPerFetch: 6,
  },
  {
    id: 'presidencia-ecuador',
    name: 'Presidencia de la República del Ecuador',
    url: 'https://www.presidencia.gob.ec/feed/',
    type: 'rss',
    sourceType: 'official',
    defaultCategory: 'politica',
    defaultZone: 'Ecuador',
    allowedHosts: ['www.presidencia.gob.ec', 'presidencia.gob.ec'],
    active: true,
    trustLevel: 5,
    maxItemsPerFetch: 6,
  },
  {
    id: 'comunicacion-ecuador',
    name: 'Secretaría General de Comunicación',
    url: 'https://www.comunicacion.gob.ec/feed/',
    type: 'rss',
    sourceType: 'official',
    defaultCategory: 'actualidad',
    defaultZone: 'Ecuador',
    allowedHosts: ['www.comunicacion.gob.ec', 'comunicacion.gob.ec'],
    active: true,
    trustLevel: 5,
    maxItemsPerFetch: 6,
  },
  {
    id: 'el-mercurio-cuenca',
    name: 'Diario El Mercurio (Cuenca)',
    url: 'https://elmercurio.com.ec/feed/',
    type: 'rss',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
    allowedHosts: ['elmercurio.com.ec', 'www.elmercurio.com.ec'],
    active: true,
    trustLevel: 4,
    maxItemsPerFetch: 6,
  },
];

export const BOT_USER_AGENT =
  'CholofinoNewsBot/6.0 (+https://cholofino.netlify.app/sobre; contacto@cholofino.ec)';
