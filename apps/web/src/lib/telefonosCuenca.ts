/**
 * Teléfonos copiados del directorio "Números importantes" de ETAPA EP
 * (https://www.etapa.net.ec/telecomunicaciones/telefonia/telefonia-fija/numeros-importantes/),
 * consultado el 29 dic 2026; esa página se actualizó por última vez en junio de 2024.
 * Son números fijos de Azuay: desde un celular se marca 07 antes. No agregar ninguno de memoria.
 */
export const DIRECTORIO_ETAPA =
  'https://www.etapa.net.ec/telecomunicaciones/telefonia/telefonia-fija/numeros-importantes/';

export type Telefono = readonly [nombre: string, numero: string];

export const enlaceTel = (numero: string): string => `tel:+5937${numero.replace(/\D/g, '')}`;

export const UPC_CUENCA: readonly Telefono[] = [
  ['Avenida Cayambe', '282 5377'],
  ['Baños', '289 3228'],
  ['Barrial Blanco', '280 6915'],
  ['Barrio El Cóndor', '280 5875'],
  ['Buenos Aires, Sayausí', '289 5099'],
  ['Checa', '289 7686'],
  ['Chiquintad', '247 0008'],
  ['Ciudadela Banco Ecuatoriano de la Vivienda', '286 6799'],
  ['Ciudadela Calderón', '286 0326'],
  ['Ciudadela Jaime Roldós', '408 7208'],
  ['Cochapamba, El Valle', '248 0069'],
  ['Cristo del Consuelo', '285 5152'],
  ['Cruce del Carmen', '287 7228'],
  ['El Arenal', '409 3633'],
  ['El Carmen de Sinincay', '287 7155'],
  ['El Cebollar', '285 7255'],
  ['El Paraíso', '280 3244'],
  ['El Valle', '248 0312'],
  ['El Verde, Tarqui', '281 1488'],
  ['El Vergel', '499 6300'],
  ['Gullanzhapa', '244 0237'],
  ['Huagibamba', '287 6665'],
  ['La Caldera, Sidcay', '236 5633'],
  ['La Dolorosa de Ricaurte', '247 6372'],
  ['La Dolorosa, Santa Ana', '285 1378'],
  ['Lazareto', '285 8689'],
  ['Mayancela', '289 9489'],
  ['Patamarca II', '289 9039'],
  ['Perezpata', '280 6628'],
  ['Plaza San Francisco', '284 0476'],
  ['Plazoleta El Otorongo', '282 8326'],
  ['Rayoloma', '235 0303'],
  ['San Joaquín', '237 6856'],
  ['San Luis de Parcoloma', '236 5628'],
  ['San Pedro de Escaleras', '287 8040'],
  ['San Vicente de Caleras', '285 8359'],
  ['Santa María, Sayausí', '237 6947'],
  ['Sayausí', '237 0360'],
  ['Sector Siccho', '287 7224'],
  ['Sinincay', '289 8094'],
  ['Tixán', '289 9011'],
  ['Turi', '288 4902'],
  ['Ucubamba', '289 1447'],
  ['Zhucay', '248 5019'],
];

export const HOSPITALES_CUENCA: readonly Telefono[] = [
  ['Hospital Vicente Corral Moscoso (público)', '409 6000'],
  ['Hospital del IESS José Carrasco Arteaga', '286 1500'],
  ['SOLCA', '409 5999'],
  ['Hospital Militar', '282 6410'],
  ['Hospital Universitario Católico', '283 6334'],
  ['Hospital Monte Sinaí', '288 5595'],
  ['Hospital Santa Inés', '281 7888'],
  ['Hospital Latinoamericano', '284 6666'],
  ['Hospital San Juan de Dios', '281 0526'],
];
