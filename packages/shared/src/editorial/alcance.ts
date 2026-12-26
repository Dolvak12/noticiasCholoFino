/**
 * De qué se ocupa Cholofino, por decisión del dueño (25 dic 2026): Cuenca y el Austro. Lo demás entra solo si afecta al
 * país entero. Un corte de luz en Esmeraldas no; un cambio en los décimos, sí.
 */

export type Alcance = 'austro' | 'pais' | 'fuera';
export interface DictamenDeAlcance { alcance: Alcance; motivo: string }

const plano = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const hay = (re: RegExp, t: string) => re.test(t);

/**
 * Azuay y Cañar por sus nombres propios. Quedan fuera los que también son otra cosa: "etapa" es una palabra, "Cajas" puede
 * ser una caja, y hay un Baños, un San Fernando y un Tarqui en otras provincias.
 */
const DEL_AUSTRO =
  /\b(cuencan[oa]s?|azuay[oa]?s?|austro|austral|canar|canarej[oa]s?|azogues|biblian|la troncal|suscal|canton (?:el tambo|deleg)|gualaceo|paute|sigsig|chordeleg|nabon|santa isabel|ponce enriquez|guachapala|sevilla de oro|san fernando de azuay|molleturo|sayausi|totoracocha|yanuncay|challuabamba|sinincay|chiquintad|octavio cordero|victoria del portete|quingeo|nulti|sidcay|llacao|misicata|narancay|monay|tomebamba|machangara|etapa ep|emov|emac|centrosur|tranvia(?! de quito)|tranviari[oa]s?|zona 6|elecaustro|morlac[oa]s?|ucuenca|uda|ucacue|pumapungo|parque calderon|feria libre|ordonez lasso|fray vicente solano|parque nacional (?:el )?cajas|macizo del cajas|mazar)\b/i;
/** Cuenca, pero no la de España, ni la de un río, ni la de Papaloapan. */
const CUENCA = /\bcuenca\b(?!\s+(?:del?\s+(?:rio|el|la|los|las|papaloapan|guayas|jubones|amazonas|napo|pastaza|mira|esmeraldas)|hidrografica|alta|media|baja|fluvial|minera|petrolera|amazonica))/i;
const CON_CONTEXTO = /\b(banos|san joaquin|santa ana|tarqui|cumbe|checa|paccha|ricaurte|turi|el valle|el batan|el vecino|giron|pucara|ona|el pan|solano|remigio crespo|huayna capac)\b/i;

/** Provincias, ciudades y cantones que no son del Austro. Con uno de estos en el titular, la noticia es de allá. */
const DE_OTRA_PROVINCIA =
  /\b(quito|quiten[oa]s?|pichincha|guayaquil|guayaquilen[oa]s?|guayas|duran|samborondon|daule|milagro(?= )|naranjal|esmeraldas|esmeralden[oa]s?|atacames|tonsupa|manabi|manabit[oa]s?|manta|portoviejo|chone|jipijapa|montecristi|pedernales|bahia de caraquez|santa elena|salinas|la libertad|los rios|babahoyo|quevedo|vinces|el oro|machala|huaquillas|pasaje|santa rosa|loja|lojan[oa]s?|catamayo|zamora chinchipe|zamora|yantzaza|morona santiago|macas|sucua|pastaza|puyo|napo|tena|orellana|el coca|sucumbios|lago agrio|nueva loja|tungurahua|ambato|pelileo|banos de agua santa|chimborazo|riobamba|bolivar|guaranda|echeandia|cotopaxi|latacunga|imbabura|ibarra|otavalo|cotacachi|carchi|tulcan|santo domingo|galapagos|machachi|cayambe|sangolqui|ruminahui|valle hermoso)\b/i;

/** Otro país. El Ecuador puede salir en la noticia sin que pase aquí. */
const DE_OTRO_PAIS =
  /\b(colombia|colombian[oa]s?|bogota|medellin|peru|peruan[oa]s?|lima|mexico|mexican[oa]s?|ecatepec|temazcal|parana|argentin[oa]s?|argentina|chile|chilen[oa]s?|brasil|brasilen[oa]s?|venezuela|venezolan[oa]s?|bolivia|espana|espanol[a-z]*|minglanilla|estados unidos|ee\.? ?uu|marsella|francia|italia|uefa|mundial 20(?:30|34))\b/i;

/** Lo que le cambia algo a cualquier persona del país. */
const LE_TOCA_A_TODOS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(iva|impuestos?|sri|declaracion(?:es)? tributaria|obligaciones tributarias|matriculacion vehicular|tasa de seguridad|aranceles?)\b/i, 'impuestos y trámites del SRI'],
  [/\b(decim[oa]s? (?:tercer|cuarto|sueldos?|remuneracion|de diciembre)|decimos|salario basico|sueldo basico|salario digno|utilidades|jubilad[oa]s?|pension(?:es)?|aportes? al iess|aportacion(?:es)? al iess|afiliad[oa]s?|bono de desarrollo|bonos?\b.{0,40}\bfamilias)\b/i, 'sueldos, pensiones y bonos'],
  [/\b(gasolina|diesel|combustibles?|ecopais|extra con etanol|gas de uso domestico|subsidios?)\b/i, 'combustibles'],
  [/\b(racionamientos?|apagones|cortes? (?:de luz|de energia|electricos?) (?:programados|a nivel nacional|en todo el pais|en el pais|en ecuador)|cenace|tarifa electrica|deficit de generacion)\b/i, 'luz en todo el país'],
  [/\b(estado de excepcion|toque de queda|emergencia nacional|declara(?:n|r|toria)? (?:de |la |en )?emergencia|decreto ejecutivo|paro nacional|conmocion interna)\b/i, 'medidas del Estado'],
  [/\b(ley(?:es)?|reformas?|coip|codigo (?:del trabajo|de la democracia|organico)|constitucion|asamblea constituyente|consulta popular|referendum|corte constitucional)\b/i, 'leyes'],
  [/\b(elecciones|comicios|tce|cne|tribunal contencioso electoral|consejo nacional electoral|certificados? de votacion|padron electoral|segunda vuelta|candidat[oa]s? presidencial\w*)\b/i, 'elecciones'],
  [/\b(alerta sanitaria|vacunas?|vacunacion|epidemia|pandemia|brote|retira(?:n|r)? del mercado|registro sanitario)\b/i, 'salud pública'],
  [/\b(ano lectivo|inicio de clases|fin de clases|clases presenciales|transforma|examen de admision|becas nacionales|feriados?)\b/i, 'clases y feriados'],
  [/\b(cedulas?|pasaportes?|registro civil|licencias? de conducir|puntos en la licencia)\b/i, 'documentos'],
  [/\b(fenomeno de el nino|fenomeno el nino|el nino)\b/i, 'El Niño'],
  [/\b(inamhi|lluvias|inundaciones|deslaves|temporal|oleaje|tormentas|ola de calor|heladas|sismo|temblor|terremoto|volcan|ceniza)\b/i, 'clima y riesgos'],
  [/\b(precio (?:oficial|del|de la|de los)|canasta basica|inflacion|control de precios|tarifas?)\b/i, 'precios'],
];

/** Dice que es para todo el país, no solo que lo hizo una institución nacional. */
const EN_TODO_EL_PAIS = /\b(en (?:el |todo el )?(?:pais|ecuador)|a nivel nacional|en todo el territorio|del pais|de ecuador|ecuatorian[oa]s|ecuador (?:declara|registra|activa|aprueba|suspende|elimina|sube|baja)|nacional(?:es|mente)?|(?:diez|once|doce|trece|catorce|quince|dieciseis|diecisiete|dieciocho|\d{2}) provincias|todas las provincias|varias provincias)\b/i;

/** Aunque sea nacional, no le cambia el día a nadie en Cuenca. */
const NO_LE_CAMBIA_NADA: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(alianza con|firma (?:alianza|convenio)|convenio (?:con|entre)|capacitacion|plan estrategico institucional|se adhiere a|iniciativa de la (?:oms|ops)|iniciativa publicitaria|estrategia regional|mesa de trabajo|aniversario|anos de (?:trayectoria|servicio)|reconocimiento|distincion|premio|galardon)\b/i, 'acto institucional'],
  [/\b(magnicidio|villavicencio|xavier jordan|recusacion|cooperacion eficaz|procesa a \d+ personas|toneladas de cocaina|audiencia (?:de|contra)|reos? (?:se )?fugan?|fuga(?:n|ron)? de la carcel|hallad[oa] sin vida|issfa|isspol|militares y policias)\b/i, 'caso judicial o suceso puntual'],
  [/\b(lanza en ecuador|linea de (?:altavoces|productos)|marca|huella de calidad|campana publicitaria|aplicacion gratuita|startup|inversion empresarial|minera|farmasol|recetas?|brownie)\b/i, 'empresas y marcas'],
];

const DEPORTE = /\b(futbol\w*|serie a|liga ?pro|copa|campeonato|amistosos?|refuerzo|fichaje|delantero|entrenador|tecnico de|renovacion de|independiente del valle|barcelona sc|emelec|aucas|liga de quito|9 de octubre confirma|clubes?|sad\b|deportistas)\b/i;
const LA_SELECCION = /\b(seleccion (?:de ecuador|ecuatoriana|nacional)|la tri(?:color)?)\b/i;

/** ¿Nombra un lugar del Austro? Los nombres que se repiten en otras provincias necesitan otro que los confirme. */
export function nombraElAustro(texto: string): boolean {
  const t = plano(texto);
  return hay(DEL_AUSTRO, t) || hay(CUENCA, t);
}

/**
 * Señas que solo tiene el Ecuador. El 26 de diciembre de 2026 salió "Fiscalía de Oaxaca… elecciones de 2027": el motor
 * descartaba los países y ciudades de una lista, y Oaxaca no estaba. Ninguna lista los tiene todos, así que ahora es al
 * revés: la noticia tiene que probar que es de aquí. "Fiscalía", "elecciones", "la Costa" o "Cuenca" no prueban nada.
 */
const SENAS_DEL_ECUADOR =
  /\b(ecuador|ecuatorian[oa]s?|cuencan[oa]s?|azuay[oa]?s?|azogues|biblian|gualaceo|sigsig|chordeleg|nabon|guachapala|molleturo|sayausi|totoracocha|yanuncay|challuabamba|sinincay|chiquintad|quingeo|sidcay|llacao|misicata|narancay|tomebamba|pumapungo|parque calderon|ordonez lasso|fray vicente solano|macizo del cajas|parque nacional (?:el )?cajas|ponce enriquez|quito|quiten[oa]s?|pichincha|guayaquil|guayaquilen[oa]s?|guayas|manabi|portoviejo|machala|riobamba|latacunga|ambato|tungurahua|cotopaxi|chimborazo|imbabura|sucumbios|morona santiago|galapagos|emov|etapa ep|centrosur|elecaustro|inamhi|inocar|cenace|cnel|celec|snai|iess|ecu ?911|servicio de rentas internas|cootad|coip|cpccs|ligapro|noboa|deportivo cuenca|alejandro serrano aguilar)\b/i;

export const tieneSenasDelEcuador = (texto: string): boolean => hay(SENAS_DEL_ECUADOR, plano(texto));

/** Medios del Ecuador sin dominio .ec. Los demás tienen que nombrar el país o un lugar que solo exista aquí. */
const MEDIOS_DE_AQUI =
  /(?:^|\.)(?:codigocuenca|cronicacuenca|elcomercio|elnuevotiempo|eluniverso|latidomorlaco|lavozdeltomebamba|noticiasdelcanar|teleamazonas|gynnegocios|ecuavisa|vistazo|tctelevision|elproductor|ecuadorenvivo|radiopichincha|cholofino)\.com$|(?:^|\.)unsion\.tv$|\.ec$/i;
/** En redes solo se leen cuentas escogidas de aquí. */
const REDES = /(?:^|\.)(?:facebook|instagram|tiktok|youtube|x|twitter)\.com$|(?:^|\.)youtu\.be$/i;

/** Sin enlace no se sabe, y no se le reprocha a la nota. */
function vieneDeAfuera(enlace?: string): boolean {
  if (!enlace) return false;
  try {
    const host = new URL(enlace).hostname;
    return !MEDIOS_DE_AQUI.test(host) && !REDES.test(host);
  } catch {
    return false;
  }
}

/** Nombres que se confunden con otra provincia: el alcalde Zamora, la plazoleta de Santo Domingo, el parque La Libertad. */
const deshacerConfusiones = (t: string) =>
  t
    .replace(/\b(?:cristian|alcalde(?: cristian)?) zamora\b/gi, 'el alcalde')
    .replace(/\b(plaza|plazoleta|plazuela|iglesia|templo|convento|barrio|calle|parque|sector)( de)?( la)? (santo domingo|libertad|bolivar|santa elena|loja|guayas|pichincha|manabi)\b/gi, '$1 del lugar')
    .replace(/\bcalle (?:simon )?bolivar\b|\b(?:avenida|av\.) (?:loja|guayas|pichincha)\b/gi, 'la calle');

const CUANTAS_PROVINCIAS = /\b(?:dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|1?\d) provincias\b/i;

/**
 * `texto` es el cuerpo de la nota, si ya está escrita: sirve para saber si "siete provincias" incluye a Azuay o Cañar.
 * `zone` por sí sola no basta: los medios de Cuenca también publican noticias de otros lados.
 * `enlace` es la fuente: a un medio de otro país se le exige una seña del Ecuador, aunque escriba "Cuenca".
 */
export function alcanceDe(nota: { title: string; summary?: string; zone?: string; texto?: string; enlace?: string }): DictamenDeAlcance {
  const dictamen = segunElTexto(nota);
  if (dictamen.alcance === 'fuera' || tieneSenasDelEcuador(`${nota.title}. ${nota.summary ?? ''}. ${nota.texto ?? ''}`)) return dictamen;
  // Lo nacional ya escrito tiene que nombrar al Ecuador: un medio de aquí también cuenta elecciones de otros países.
  const sinPrueba = vieneDeAfuera(nota.enlace) || (dictamen.alcance === 'pais' && nota.texto !== undefined);
  return sinPrueba ? { alcance: 'fuera', motivo: 'nada prueba que sea del Ecuador' } : dictamen;
}

function segunElTexto(nota: Parameters<typeof alcanceDe>[0]): DictamenDeAlcance {
  const titulo = deshacerConfusiones(plano(nota.title));
  const resumen = deshacerConfusiones(plano(nota.summary ?? '').slice(0, 700));
  const cuerpo = nota.texto === undefined ? undefined : deshacerConfusiones(plano(nota.texto));
  const corto = `${titulo}. ${resumen}`;
  const zonaDeAqui = /^(cuenca|azuay|canar)$/i.test(plano(nota.zone ?? '').trim());
  const fuera = (motivo: string): DictamenDeAlcance => ({ alcance: 'fuera', motivo });
  const austro = (motivo: string): DictamenDeAlcance => ({ alcance: 'austro', motivo });

  if (nombraElAustro(titulo)) {
    // "Juan Dinenno, ex Cuenca, suena en Aucas" nombra a Cuenca de paso.
    return /\bex[- ](?:deportivo )?cuenca\b/i.test(titulo) && !zonaDeAqui ? fuera('nombra a Cuenca de paso') : austro('el titular es del Austro');
  }
  if (hay(DE_OTRO_PAIS, titulo) && !/\becuador\b|\becuatorian/i.test(titulo) && !(zonaDeAqui && nombraElAustro(resumen))) return fuera('ocurre en otro país');
  if (hay(DE_OTRA_PROVINCIA, titulo)) return zonaDeAqui && nombraElAustro(resumen) ? austro('también es del Austro') : fuera('ocurre en otra provincia');
  if (nombraElAustro(resumen)) return austro('ocurre en el Austro');

  const nada = NO_LE_CAMBIA_NADA.find(([re]) => hay(re, titulo));
  const deporte = hay(DEPORTE, titulo) && !hay(LA_SELECCION, titulo);
  if (zonaDeAqui && !nada && !deporte && !/\b(ecuador|nacional(?:es)?|pais)\b/i.test(titulo)) {
    // Con la nota escrita, tiene que nombrar el lugar; antes, vale la zona de la fuente si no habla de otra provincia.
    if (cuerpo === undefined ? hay(CON_CONTEXTO, corto) || !hay(DE_OTRA_PROVINCIA, resumen) : nombraElAustro(cuerpo) || hay(CON_CONTEXTO, corto)) return austro('ocurre en el Austro');
  }
  if (deporte) return fuera('deporte de fuera');
  if (nada) return fuera(nada[1]);

  // "Estado de excepción en siete provincias": nos toca si una es Azuay o Cañar.
  if (cuerpo !== undefined && hay(CUANTAS_PROVINCIAS, titulo)) {
    return nombraElAustro(cuerpo) ? { alcance: 'pais', motivo: 'incluye al Austro' } : fuera('son otras provincias');
  }
  const tema = LE_TOCA_A_TODOS.find(([re]) => hay(re, titulo)) ?? LE_TOCA_A_TODOS.find(([re]) => hay(re, resumen));
  if (!tema) return fuera('no es del Austro ni le cambia algo a todo el país');
  // Un resumen que solo habla de otra provincia delata una noticia local con titular general.
  const provincias = new Set((resumen.match(new RegExp(DE_OTRA_PROVINCIA.source, 'gi')) ?? []).map((x) => x.toLowerCase()));
  if (provincias.size === 1 && !hay(EN_TODO_EL_PAIS, corto)) return fuera('ocurre en otra provincia');
  if (!hay(EN_TODO_EL_PAIS, corto) && !/impuestos|sueldos|combustibles|leyes|elecciones|El Niño/.test(tema[1])) return fuera('no dice que sea para todo el país');
  return { alcance: 'pais', motivo: tema[1] };
}

/** ¿Se publica en Cholofino? */
export const esDelEnfoque = (nota: Parameters<typeof alcanceDe>[0]): boolean => alcanceDe(nota).alcance !== 'fuera';
