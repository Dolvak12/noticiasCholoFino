import type { Contrato } from './contratos.js';
import {
  computeContractSnapshotHash,
  type AutonomyLevel,
  type CivicEntity,
} from './intelligence.js';

export type CuencaTerritoryKind = 'parroquia_rural' | 'sector_urbano' | 'cantonal';

export interface CuencaTerritory {
  id: string;
  name: string;
  kind: CuencaTerritoryKind;
  lat: number;
  lng: number;
  aliases: readonly string[];
}

export interface CuencaTerritoryMatch extends CuencaTerritory {
  matchedBy: string | null;
  cantonal: boolean;
}

export type ContractChangeType =
  | 'new_contract'
  | 'amount_increase'
  | 'amount_decrease'
  | 'deadline_extended'
  | 'supplier_changed'
  | 'modality_changed';

export interface ContractChangeAlert {
  ocid: string;
  codigo: string;
  entidad: string;
  changeType: ContractChangeType;
  summary: string;
  deltaUsd?: number;
  deltaPct?: number;
  previousValue?: string;
  currentValue?: string;
  suggestedAutonomyLevel: Extract<AutonomyLevel, 'B' | 'C'>;
}

/**
 * Catálogo territorial determinista del cantón Cuenca (21 parroquias rurales + sectores urbanos clave).
 * Todas las coordenadas cumplen la geocerca SQL de migraciones 001 y 005:
 * lat ∈ [-3.12, -2.68], lng ∈ [-79.42, -78.75].
 */
export const CUENCA_TERRITORIES: readonly CuencaTerritory[] = [
  // 21 parroquias rurales del cantón Cuenca
  { id: 'banos', name: 'Baños', kind: 'parroquia_rural', lat: -2.9222, lng: -79.0642, aliases: ['banos', 'parroquia banos'] },
  { id: 'chaucha', name: 'Chaucha', kind: 'parroquia_rural', lat: -2.9125, lng: -79.3547, aliases: ['chaucha'] },
  { id: 'checa', name: 'Checa', kind: 'parroquia_rural', lat: -2.8153, lng: -78.9936, aliases: ['checa', 'jidcay'] },
  { id: 'chiquintad', name: 'Chiquintad', kind: 'parroquia_rural', lat: -2.8253, lng: -79.0086, aliases: ['chiquintad'] },
  { id: 'cumbe', name: 'Cumbe', kind: 'parroquia_rural', lat: -3.0897, lng: -79.0075, aliases: ['cumbe'] },
  { id: 'el-valle', name: 'El Valle', kind: 'parroquia_rural', lat: -2.9367, lng: -78.9675, aliases: ['el valle', 'parroquia el valle'] },
  { id: 'llacao', name: 'Llacao', kind: 'parroquia_rural', lat: -2.8389, lng: -78.9436, aliases: ['llacao'] },
  { id: 'molleturo', name: 'Molleturo', kind: 'parroquia_rural', lat: -2.7662, lng: -79.3969, aliases: ['molleturo', 'cajas molleturo'] },
  { id: 'nulti', name: 'Nulti', kind: 'parroquia_rural', lat: -2.8528, lng: -78.9261, aliases: ['nulti'] },
  { id: 'octavio-cordero', name: 'Octavio Cordero Palacios', kind: 'parroquia_rural', lat: -2.8017, lng: -78.9428, aliases: ['octavio cordero palacios', 'octavio cordero'] },
  { id: 'paccha', name: 'Paccha', kind: 'parroquia_rural', lat: -2.9006, lng: -78.9322, aliases: ['paccha'] },
  { id: 'quingeo', name: 'Quingeo', kind: 'parroquia_rural', lat: -3.0289, lng: -78.9325, aliases: ['quingeo'] },
  { id: 'ricaurte', name: 'Ricaurte', kind: 'parroquia_rural', lat: -2.8608, lng: -78.9678, aliases: ['ricaurte'] },
  { id: 'san-joaquin', name: 'San Joaquín', kind: 'parroquia_rural', lat: -2.8936, lng: -79.0517, aliases: ['san joaquin'] },
  { id: 'santa-ana', name: 'Santa Ana', kind: 'parroquia_rural', lat: -2.9506, lng: -78.9183, aliases: ['santa ana'] },
  { id: 'sayausi', name: 'Sayausí', kind: 'parroquia_rural', lat: -2.8732, lng: -79.0731, aliases: ['sayausi'] },
  { id: 'sidcay', name: 'Sidcay', kind: 'parroquia_rural', lat: -2.8286, lng: -78.9708, aliases: ['sidcay'] },
  { id: 'sinincay', name: 'Sinincay', kind: 'parroquia_rural', lat: -2.8472, lng: -79.0283, aliases: ['sinincay'] },
  { id: 'tarqui', name: 'Tarqui', kind: 'parroquia_rural', lat: -3.0125, lng: -79.0358, aliases: ['tarqui'] },
  { id: 'turi', name: 'Turi', kind: 'parroquia_rural', lat: -2.9278, lng: -79.0053, aliases: ['turi', 'mirador de turi'] },
  { id: 'victoria-del-portete', name: 'Victoria del Portete', kind: 'parroquia_rural', lat: -3.0631, lng: -79.0644, aliases: ['victoria del portete'] },

  // Sectores urbanos principales
  { id: 'feria-libre', name: 'Feria Libre / El Arenal', kind: 'sector_urbano', lat: -2.9056, lng: -79.0281, aliases: ['feria libre', 'el arenal', 'arenal'] },
  { id: 'parque-el-paraiso', name: 'Parque El Paraíso', kind: 'sector_urbano', lat: -2.9128, lng: -78.9889, aliases: ['el paraiso', 'parque el paraiso'] },
  { id: 'totoracocha', name: 'Totoracocha', kind: 'sector_urbano', lat: -2.8939, lng: -78.9806, aliases: ['totoracocha'] },
  { id: 'monay', name: 'Monay', kind: 'sector_urbano', lat: -2.9039, lng: -78.9742, aliases: ['monay'] },
  { id: 'racar', name: 'Racar', kind: 'sector_urbano', lat: -2.8744, lng: -79.0394, aliases: ['racar'] },
  { id: 'miraflores', name: 'Miraflores', kind: 'sector_urbano', lat: -2.8781, lng: -79.0022, aliases: ['miraflores'] },
  { id: 'challuabamba', name: 'Challuabamba', kind: 'sector_urbano', lat: -2.8453, lng: -78.9114, aliases: ['challuabamba'] },
  { id: 'el-batan', name: 'El Batán', kind: 'sector_urbano', lat: -2.9089, lng: -79.0189, aliases: ['el batan', 'batan'] },
  { id: 'yanuncay', name: 'Yanuncay', kind: 'sector_urbano', lat: -2.9197, lng: -79.0256, aliases: ['yanuncay'] },

  // Fallback cantonal
  { id: 'centro-canton-cuenca', name: 'Cantón Cuenca (Centro / Urbano)', kind: 'cantonal', lat: -2.9001, lng: -79.0059, aliases: ['centro historico', 'parque calderon', 'cuenca'] },
];

const CANTONAL_FALLBACK = CUENCA_TERRITORIES[CUENCA_TERRITORIES.length - 1]!;

function normalizeGeoText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Ubica un contrato, obra o documento en una parroquia rural o sector urbano de Cuenca.
 * Si no nombra un punto específico, lo asigna al nivel cantonal (Centro Histórico / Urbano).
 */
export function locateCuencaTerritory(text: string): CuencaTerritoryMatch {
  const norm = normalizeGeoText(text);
  if (!norm) {
    return { ...CANTONAL_FALLBACK, matchedBy: null, cantonal: true };
  }

  for (const territory of CUENCA_TERRITORIES) {
    if (territory.kind === 'cantonal') continue;
    for (const alias of territory.aliases) {
      const re = new RegExp(`\\b${escapeRegex(alias)}\\b`, 'i');
      if (re.test(norm)) {
        return { ...territory, matchedBy: alias, cantonal: false };
      }
    }
  }

  return { ...CANTONAL_FALLBACK, matchedBy: norm.includes('cuenca') ? 'cuenca' : null, cantonal: true };
}

export function slugifyCivicEntity(prefix: string, name: string): string {
  const cleanPrefix = normalizeGeoText(prefix).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'entidad';
  const cleanName = normalizeGeoText(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sin-nombre';
  return `${cleanPrefix}-${cleanName}`.slice(0, 140);
}

/**
 * Extrae entidades cívicas normalizadas desde un contrato SERCOP.
 * Privacidad: solo crea supplier_org si `proveedor` existe (personas naturales ya vienen redactadas).
 */
export function extractCivicEntitiesFromContract(contract: Contrato): CivicEntity[] {
  const entities: CivicEntity[] = [];
  const territory = locateCuencaTerritory(`${contract.objeto} ${contract.entidad}`);

  entities.push({
    slug: slugifyCivicEntity('inst', contract.entidad),
    entityType: 'institution',
    displayName: contract.entidad.trim().slice(0, 200),
    canton: contract.canton,
    metadata: { source: 'sercop' },
  });

  entities.push({
    slug: slugifyCivicEntity('geo', territory.id),
    entityType: 'parish_or_sector',
    displayName: territory.name,
    canton: 'Cuenca',
    parishOrSector: territory.name,
    lat: territory.lat,
    lng: territory.lng,
    metadata: { territoryKind: territory.kind },
  });

  const cleanSupplier = contract.proveedor?.trim();
  if (cleanSupplier && cleanSupplier.length >= 2) {
    entities.push({
      slug: slugifyCivicEntity('prov', cleanSupplier),
      entityType: 'supplier_org',
      displayName: cleanSupplier.slice(0, 200),
      canton: 'Cuenca',
      metadata: { source: 'sercop', kind: 'persona_juridica_o_publica' },
    });
  }

  return entities;
}

/**
 * Compara dos snapshots de contratos SERCOP por `ocid` para detectar novedades, variaciones de monto,
 * ampliaciones de plazo o cambios de proveedor/modalidad. Nunca emite acusaciones.
 */
export function detectContractChanges(
  previous: readonly Contrato[],
  current: readonly Contrato[]
): ContractChangeAlert[] {
  const prevByOcid = new Map<string, Contrato>();
  for (const item of previous) {
    prevByOcid.set(item.ocid, item);
  }

  const alerts: ContractChangeAlert[] = [];
  for (const cur of current) {
    const prev = prevByOcid.get(cur.ocid);
    if (!prev) {
      alerts.push({
        ocid: cur.ocid,
        codigo: cur.codigo,
        entidad: cur.entidad,
        changeType: 'new_contract',
        summary: `Nuevo contrato registrado (${cur.codigo}) por $${cur.adjudicado.toFixed(2)}.`,
        currentValue: String(cur.adjudicado),
        suggestedAutonomyLevel: 'B',
      });
      continue;
    }

    if (computeContractSnapshotHash(prev) === computeContractSnapshotHash(cur)) {
      continue;
    }

    if (Math.abs(cur.adjudicado - prev.adjudicado) >= 0.01) {
      const deltaUsd = Number((cur.adjudicado - prev.adjudicado).toFixed(2));
      const deltaPct = Number(((deltaUsd / prev.adjudicado) * 100).toFixed(2));
      if (deltaUsd > 0) {
        alerts.push({
          ocid: cur.ocid,
          codigo: cur.codigo,
          entidad: cur.entidad,
          changeType: 'amount_increase',
          summary: `Monto adjudicado subió de $${prev.adjudicado.toFixed(2)} a $${cur.adjudicado.toFixed(2)} (+${deltaPct}%).`,
          deltaUsd,
          deltaPct,
          previousValue: String(prev.adjudicado),
          currentValue: String(cur.adjudicado),
          suggestedAutonomyLevel: deltaPct >= 15 ? 'C' : 'B',
        });
      } else {
        alerts.push({
          ocid: cur.ocid,
          codigo: cur.codigo,
          entidad: cur.entidad,
          changeType: 'amount_decrease',
          summary: `Monto adjudicado bajó de $${prev.adjudicado.toFixed(2)} a $${cur.adjudicado.toFixed(2)} (${deltaPct}%).`,
          deltaUsd,
          deltaPct,
          previousValue: String(prev.adjudicado),
          currentValue: String(cur.adjudicado),
          suggestedAutonomyLevel: 'B',
        });
      }
    }

    if (prev.terminaPlazo && cur.terminaPlazo && cur.terminaPlazo > prev.terminaPlazo) {
      alerts.push({
        ocid: cur.ocid,
        codigo: cur.codigo,
        entidad: cur.entidad,
        changeType: 'deadline_extended',
        summary: `Plazo extendido de ${prev.terminaPlazo} a ${cur.terminaPlazo}.`,
        previousValue: prev.terminaPlazo,
        currentValue: cur.terminaPlazo,
        suggestedAutonomyLevel: 'B',
      });
    }

    const prevProv = prev.proveedor?.trim() || '';
    const curProv = cur.proveedor?.trim() || '';
    if (prevProv !== curProv && (prevProv || curProv)) {
      alerts.push({
        ocid: cur.ocid,
        codigo: cur.codigo,
        entidad: cur.entidad,
        changeType: 'supplier_changed',
        summary: `Cambio en registro de proveedor adjudicado en ${cur.codigo}.`,
        previousValue: prevProv || undefined,
        currentValue: curProv || undefined,
        suggestedAutonomyLevel: 'C',
      });
    }

    if (prev.modalidad !== cur.modalidad) {
      alerts.push({
        ocid: cur.ocid,
        codigo: cur.codigo,
        entidad: cur.entidad,
        changeType: 'modality_changed',
        summary: `Modalidad cambió de ${prev.modalidad} a ${cur.modalidad}.`,
        previousValue: prev.modalidad,
        currentValue: cur.modalidad,
        suggestedAutonomyLevel: 'B',
      });
    }
  }

  return alerts;
}
