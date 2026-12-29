/**
 * Horario del tranvía de Cuenca, copiado de los dos itinerarios que publica el Tranvía en
 * https://tranvia.cuenca.gob.ec/#/uso (consultados el 29 dic 2026). No escribir horas de memoria:
 * si cambian, se vuelven a leer esos PDF. La primera y la última salida son iguales todos los días;
 * lo que cambia entre semana y domingo es cada cuánto pasa.
 */
export const ITINERARIO_AL_PARQUE =
  'https://tranvia.cuenca.gob.ec/fileServer/mL/pdf/PIN%20(Rio%20Tarqui%20a%20Parque%20Industrial).pdf';
export const ITINERARIO_A_RIO_TARQUI =
  'https://tranvia.cuenca.gob.ec/fileServer/mL/pdf/RTA%20(Parque%20Industrial%20a%20Rio%20Tarqui).pdf';

export interface SalidaDeParada {
  parada: string;
  primera: string;
  ultima: string;
}

const fila = ([parada, primera, ultima]: [string, string, string]): SalidaDeParada => ({ parada, primera, ultima });

export const HACIA_PARQUE_INDUSTRIAL: readonly SalidaDeParada[] = (
  [
    ['Río Tarqui', '05:50', '22:00'],
    ['El Salado', '05:51', '22:01'],
    ['Misicata', '05:53', '22:03'],
    ['Río Yanuncay', '05:54', '22:04'],
    ['Avenida México', '05:56', '22:06'],
    ['El Arenal', '05:58', '22:08'],
    ['Río Tomebamba', '05:59', '22:09'],
    ['Gran Colombia', '06:01', '22:11'],
    ['Unidad Nacional', '06:03', '22:13'],
    ['Corazón de Jesús', '06:04', '22:14'],
    ['Coronel Talbot', '06:06', '22:16'],
    ['Santo Domingo', '06:08', '22:18'],
    ['Hermano Miguel', '06:10', '22:20'],
    ['Huayna Cápac', '06:13', '22:23'],
    ['Chola Cuencana', '06:14', '22:24'],
    ['Terminal Terrestre', '06:16', '22:26'],
    ['Aeropuerto', '06:17', '22:27'],
    ['Milchichig', '06:19', '22:29'],
  ] as Array<[string, string, string]>
).map(fila);

export const HACIA_RIO_TARQUI: readonly SalidaDeParada[] = (
  [
    ['Parque Industrial', '05:50', '22:00'],
    ['Milchichig', '05:52', '22:02'],
    ['Aeropuerto', '05:54', '22:04'],
    ['Terminal Terrestre', '05:56', '22:06'],
    ['Chola Cuencana', '05:57', '22:07'],
    ['Gaspar Sangurima', '05:59', '22:09'],
    ['Antonio Borrero', '06:01', '22:11'],
    ['Padre Aguirre', '06:03', '22:13'],
    ['Mercado 3 de Noviembre', '06:04', '22:14'],
    ['Convención del 45', '06:06', '22:16'],
    ['Sector La Cuadra', '06:08', '22:18'],
    ['Parque del Molinero', '06:09', '22:19'],
    ['Ordóñez Lasso', '06:11', '22:21'],
    ['Río Tomebamba', '06:12', '22:22'],
    ['El Arenal', '06:14', '22:24'],
    ['Avenida México', '06:16', '22:26'],
    ['Río Yanuncay', '06:17', '22:27'],
    ['Misicata', '06:19', '22:29'],
    ['El Salado', '06:20', '22:30'],
  ] as Array<[string, string, string]>
).map(fila);

/** Paradas distintas, contando las dos de los extremos. */
export const TOTAL_DE_PARADAS = new Set(
  [...HACIA_PARQUE_INDUSTRIAL, ...HACIA_RIO_TARQUI].map((s) => s.parada)
).size;
