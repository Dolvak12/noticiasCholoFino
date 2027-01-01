import { leerContratos } from '@cholofino/shared';
import config from '../content/contratos.json';

export const { datos: CONTRATOS } = leerContratos(config);

/** Montos en palabras que se dicen en voz alta: 8,08 millones, 373.781. */
export function dolares(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }).replace('.', ',')} millones`;
  return `$${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}
