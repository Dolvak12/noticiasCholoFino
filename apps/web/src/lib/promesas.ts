import { estadoVisible, leerPromesas, type EstadoVisible, type Promesa } from '@cholofino/shared';
import config from '../content/promesas.json';

export const { datos: PROMESAS } = leerPromesas(config);

/** Día de Ecuador. El sitio se vuelve a armar varias veces al día, así que un plazo vence solo. */
export const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());

export const ESTADOS: Record<EstadoVisible, { nombre: string; color: string }> = {
  'sin-asumir': { nombre: 'Aún no asume el cargo', color: 'var(--muted)' },
  pendiente: { nombre: 'Pendiente', color: 'var(--muted)' },
  'en-marcha': { nombre: 'En marcha', color: 'var(--amber)' },
  'plazo-vencido': { nombre: 'Plazo vencido', color: 'var(--accent)' },
  cumplida: { nombre: 'Cumplida', color: '#15803d' },
  incumplida: { nombre: 'Incumplida', color: 'var(--accent)' },
};

export function estadoDe(p: Promesa) {
  return ESTADOS[estadoVisible(p, PROMESAS!.asumen, HOY)];
}

export function fechaLarga(dia: string): string {
  return new Intl.DateTimeFormat('es-EC', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${dia}T00:00:00Z`));
}
