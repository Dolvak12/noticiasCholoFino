const ECUADOR_TZ = 'America/Guayaquil';

export function formatDateEc(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('es-EC', {
    timeZone: ECUADOR_TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatDateTimeEc(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('es-EC', {
    timeZone: ECUADOR_TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatHeaderDateEc(now = new Date()): string {
  return new Intl.DateTimeFormat('es-EC', {
    timeZone: ECUADOR_TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
}

export function estimateReadingMinutes(text: string): number {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 185));
}

const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/**
 * Quita el día de la semana cuando no corresponde a la fecha: "este jueves 25 de diciembre" (era viernes) queda "este 25 de diciembre".
 * No se cambia por el correcto: no se sabe si el error está en el día o en el número.
 */
export function quitarDiaEquivocado(texto: string, ahora = new Date()): string {
  return texto.replace(
    /\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo),?\s+(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|sept?iembre|octubre|noviembre|diciembre)(?:(\s+(?:de|del)\s+)(20\d\d))?/gi,
    (todo, dia: string, numero: string, mes: string, _de: string | undefined, anio: string | undefined) => {
      const m = MESES.indexOf(mes.toLowerCase().replace('setiembre', 'septiembre'));
      const [d, este] = [Number(numero), ahora.getUTCFullYear()];
      // Sin año, el que deja la fecha más cerca de hoy.
      const anios = anio ? [Number(anio)] : [este - 1, este, este + 1].sort((a, b) => Math.abs(Date.UTC(a, m, d) - ahora.getTime()) - Math.abs(Date.UTC(b, m, d) - ahora.getTime())).slice(0, 1);
      const fecha = new Date(Date.UTC(anios[0]!, m, d));
      if (fecha.getUTCMonth() !== m) return todo;
      const dicho = dia.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      return DIAS[fecha.getUTCDay()] === dicho ? todo : todo.replace(/^\S+\s+/, '');
    }
  );
}
