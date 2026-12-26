import { alcanceDe } from './alcance.js';

export const ECUADOR_GEO_REGEX =
  /\b(cuenca|azuay|ecuador|ecuatorian[oa]s?|quito|guayaquil|loja|canar|azogues|la troncal|biblian|deleg|el tambo|suscal|morona|el oro|manabi|guayas|pichincha|tungurahua|ambato|machala|manta|portoviejo|riobamba|ibarra|esmeraldas|galapagos|austro|tomebamba|etapa|emov|guardia ciudadana|cacm-c|centrosur|sri|iess|cne|cpccs|ecu\s?911|asamblea nacional|presidencia|arcsa|bde|tranvia|deportivo cuenca|ligapro|gualaceo|paute|giron|banos|ricaurte|sayausi|totoracocha|quingeo|santa ana|checa|chiquintad|octavio cordero|chaucha|cuencan[oa]s?|registro civil|ant|fiscalia|corte nacional|tce|tribunal contencioso|contraloria|snai|fuerzas armadas|policia nacional|bomberos|sngr|inamhi|revolucion ciudadana|noboa|aquiles alvarez|veronica abad|los rios|santo domingo|santa elena|carchi|imbabura|cotopaxi|chimborazo|bolivar|sucumbios|orellana|napo|pastaza|zamora)\b/i;

export const CUENCA_STRONG_TERMS =
  /\b(cuenca|cuencan[oa]s?|azuay|azuay[oa]s?|gualaceo|paute|sigsig|giron|santa isabel|camilo ponce enriquez|ponce enriquez|chordeleg|nabon|ona|san fernando|pucara|guachapala|el pan|sevilla de oro|banos|ricaurte|sayausi|totoracocha|yanuncay|monay|challuabamba|el valle|san joaquin|tarqui|cumbe|nulti|paccha|llacao|sinincay|sidcay|victoria del portete|quingeo|santa ana|checa|chiquintad|octavio cordero|chaucha|turi|parque calderon|cajas|molleturo|cuenca-giron|cuenca-azogues|cuenca-molleturo|austro|tomebamba|machangara|etapa ep|etapa|emov|guardia ciudadana|cacm-c|centrosur|tranvia de cuenca|tranvia|deportivo cuenca|morlaco|ucuenca|universidad de cuenca|uazuay|universidad del azuay|ucacue|ups cuenca|prefectura del azuay|alcaldia de cuenca|remigio crespo|solano|huayna capac|feria libre|el arenal|ordonez lasso|americas)\b/gi;

export const AZUAY_CANAR_STRICT_REGEX =
  /\b(azuay|cuenca|canar|azogues|biblian|la troncal|deleg|suscal|el tambo|gualaceo|paute|sigsig|giron|santa isabel|ponce enriquez|chordeleg|nabon|ona|san fernando|pucara|guachapala|el pan|sevilla de oro|quingeo|banos|ricaurte|sayausi|turi|tarqui|cumbe|el valle|san joaquin|nulti|paccha|llacao|sinincay|sidcay|victoria del portete|santa ana|checa|chiquintad|octavio cordero|chaucha|molleturo|guardia ciudadana|cacm-c|zona 6|subzona azuay|subzona canar)\b/i;

export const HIGH_IMPACT_NATIONAL_REGEX =
  /\b(corte[s]? de luz|apagon|cenace|mazar|paute|sri|iva\b|impuesto|iess|salario basico|sueldo basico|presupuesto general|reforma tributaria|reforma laboral|ministerio de finanzas|ministerio de trabajo|ministerio de educacion|ministerio de gobierno|aranceles|exportaciones|ano lectivo|becas nacionales|inamhi|alerta meteorologica|decreto ejecutivo|estado de excepcion|toque de queda|emergencia nacional|seguridad nacional|asamblea nacional|presidencia de la republica|daniel noboa|elecciones|consulta popular|seleccion de ecuador|la tri|ligapro|combustibles|gasolina|subsidio|ministerio de salud|alerta sanitaria|corte constitucional|inundacion(?:es)?|desbordamiento|desbordad[oa]s?|aluvion|derrumbe|deslizamiento|el nino|lluvias fuertes|rios? y esteros|cuerpos hidricos|registro civil|narcotrafico|megaoperativo|gancho ciego|tribunal contencioso|tce|corte nacional|fiscalia general|procurador|revolucion ciudadana|carcel(?:es|ario)?|snai|tarifa electrica|pasaje|paro nacional|movilizacion nacional|fut|decimo(?:s| tercero| cuarto)?)\b/i;

export const OTHER_CITY_HYPERLOCAL_REGEX =
  /\b(en quito|a quito|desde quito|distrito metropolitano de quito|municipio de quito|alcaldia de quito|metro de quito|amt quito|epmmop|emaseo|fiestas de quito|desfile de la confraternidad|parque la carolina|avenida amazonas|en guayaquil|a guayaquil|desde guayaquil|municipio de guayaquil|alcaldia de guayaquil|metrovia|malecon 2000|atm guayaquil|segura ep|interagua|suburbio de guayaquil|puerto principal|guayaquilen[oa]s?|quiten[oa]s?|en manabi|a manabi|manabi|prefectura de manabi|municipio de manta|en manta|municipio de portoviejo|en portoviejo|chone|jipijapa|montecristi|pedernales|bahia de caraquez|santa elena|salinas|otavalo|latacunga|tulcan|macas|tena|puyo|en ambato|en machala|en santo domingo|en esmeraldas|en ibarra|en riobamba|balzar|colimes|palestina|daule|milagro|babahoyo|quevedo|salitre|yaguachi|duran|samborondon|guayas|prefectura de pichincha|municipio de pichincha|hospitales de pichincha|en loja|municipio de loja|prefectura de loja|pasaje urbano en loja|universitario de peru|aucas oficializa)\b/i;

export const FOREIGN_CUENCA_SPAIN_REGEX =
  /\b(guardia civil|castilla[- ]la mancha|junta de comunidades|ayuntamiento de cuenca|diputacion de cuenca|serrania de cuenca|comunidad autonoma|gobierno de espana|audiencia provincial|policia nacional de espana|renfe|ave madrid|el provencio|tarancon|las pedroneras|mota del cuervo|quintanar del rey|san clemente|horcajo de santiago|villanueva de la jara|albacete|toledo|ciudad real|comunidad de madrid|partido popular|(?:ex)?concejala?\s+del\s+pp|\bpsoe\b|\bvox\b|cortes de castilla|subdelegacion del gobierno|minglanilla|motilla del palancar|casasimarro|sisante|villalpardo|landete|honrubia|villares del saz|campillo de altobuey|carboneras de guadazaon|villamayor de santiago|saelices|ucles|beteta|tragacete|valverde de jucar|barajas de melo|casas de fernando alonso|fuentenava|chillaron de cuenca|hoz del huecar|hoces del jucar|rio jucar|casas colgadas|castellano-?manchega?s?|clm|operacion salida|n-?iii|n-3)\b/i;

export const FOREIGN_SPAIN_NEWS_HOST_RE =
  /(?:^|\.)(?:abc\.es|vocesdecuenca\.com|lasnoticiasdecuenca\.es|lanzadigital\.com|eldigitalcastillalamancha\.es|encastillalamancha\.es|eldiadigital\.es|europapress\.es|elpais\.com|elmundo\.es|20minutos\.es|clm24\.es|cuencanews\.es)$/i;

const ECUADOR_STRONG_ANCHOR_REGEX =
  /\b(ecuador|azuay|austro|tomebamba|yanuncay|etapa\s+ep|emov|guardia ciudadana|centrosur|ecu\s*911|policia nacional del ecuador)\b/i;

export const NON_NEWS_UTILITY_PAGE_REGEX =
  /\b(datos de contacto y ubicacion|ubicacion de las agencias de atencion|pronostico mensual del tiempo|temperaturas y lluvias previstas|emision de .{3,45} por radio|emite su (?:informativo|noticiero|programa)|transmite su (?:informativo|noticiero|programa)|horarios de atencion de agencias|directorio telefonico|consulta tu planilla aqui)\b/i;

const SUBJECT_INITIAL_OTHER_CITY_RE =
  /^(?:en\s+|a\s+)?(?:guayaquil|quito|manta|portoviejo|ambato|machala|esmeraldas|riobamba|ibarra|latacunga|santo domingo|milagro|duran|samborondon|babahoyo|quevedo|manabi|santa elena|salinas|otavalo)\b/i;

const STRICT_ECUADOR_NON_GENERIC_REGEX =
  /\b(ecuador|ecuatorian[oa]s?|cuenca|cuencan[oa]s?|azuay|azuay[oa]s?|quito|guayaquil|loja|canar|azogues|gualaceo|paute|sigsig|giron|santa isabel|ponce enriquez|morona|el oro|manabi|guayas|pichincha|tungurahua|ambato|machala|manta|portoviejo|riobamba|ibarra|esmeraldas|galapagos|austro|tomebamba|yanuncay|etapa\s+ep|emov|guardia ciudadana|cacm-c|centrosur|ecu\s?911|policia nacional del ecuador|snai|inamhi|ligapro|deportivo cuenca|tranvia|sri|iess)\b/i;

export const FOREIGN_COUNTRY_PRIMARY_REGEX =
  /\b(chile|chilen[oa]s?|gobierno\s+chileno|region\s+metropolitana|sernageomin|rio\s+mapocho|mapocho|lo\s+barnechea|santiago\s+de\s+chile|carabineros\s+de\s+chile|los\s+bronces|peru|peruan[oa]s?|lima\b|callao|arequipa|cusco|colombia|colombian[oa]s?|bogota|medellin|cali\b|barranquilla|argentina|argentin[oa]s?|buenos\s+aires|cordoba\s+argentina|rosario\s+argentina|parana|entre\s+rios|mendoza|tucuman|mar\s+del\s+plata|lomas\s+del\s+mirador|mexico|mexican[oa]s?|cdmx|ciudad\s+de\s+mexico|guadalajara|monterrey|bolivia|bolivian[oa]s?|la\s+paz\b|santa\s+cruz\s+de\s+la\s+sierra|cochabamba|brasil|brasilen[oa]s?|sao\s+paulo|rio\s+de\s+janeiro|brasilia|venezuela|venezolan[oa]s?|caracas|maracaibo|paraguay|paraguay[oa]s?|asuncion\b|uruguay|uruguay[oa]s?|montevideo|espana|espanol(?:a|es)?|madrid|barcelona|sevilla|valencia\s+espana|estados\s+unidos|washington\s+d\.?c\.?|nueva\s+york|miami|panama|costa\s+rica|san\s+jose\s+de\s+costa\s+rica|guatemala|honduras|el\s+salvador|nicaragua|cuba|republica\s+dominicana|santo\s+domingo\s+rd)\b/i;

export const FOREIGN_NON_EC_HOST_RE =
  /(?:^|\.)(?:aceroyroca\.com|elonce\.com)\b|\.(?:cl|ar|pe|mx|co|ve|bo|py|uy|es)$/i;

export const HYDROGRAPHIC_BASIN_REGEX =
  /\b(?:las?\s+)?cuencas?\s+(?:del?\s+(?:rio|estero|arroyo|lago|valle)\s+[a-z0-9]+|del\s+(?:guayas|daule|babahoyo|jubones|esmeraldas|amazonas|napo|pastaza|mira|santiago|chone|portoviejo|cayambe|vinces|macul|pula|mapocho|maipo|rimac|magdalena|cauca|parana|plata|orinoco|tomebamba|yanuncay|machangara|paute|tarqui)|hidrograficas?|altas?|medias?|bajas?|fluviales?|mineras?|petroleras?)\b/gi;

export const BUREAUCRATIC_BOILERPLATE_REGEX =
  /\b(donativos oficiales|donativos y protocolares|registro de activos de informacion|matriz lotaip|lotaip|rendicion de cuentas formulario|resolucion administrativa|resoluciones de delegacion|delegacion administrativa|procesos? de contratacion|actas de sesion ordinaria|convocatoria a concurso de meritos|infima cuantia|comision multisectorial para revisar tdr|\btdr\b|presentacion de cotizaciones|proformas para adquisicion|reforma estatutaria)\b/i;

export const PROMOTIONAL_ADVERTORIAL_REGEX =
  /\b(campana navidena|black friday|cyber monday|sorteo promocional|dinamica promocional|promocion imperdible|descuentos? de hasta|lanza su nueva coleccion|presenta su nueva linea|publinota|contenido patrocinado|etafashion|de prati|el minuto dorado|gana premios comprando|cupones de descuento|vertiv|centros? de datos|huella de calidad|reposteria|recetas? de fin de ano|presenta tecnologia|premio empresarial|publirreportaje|gastronomia de fin de ano|sin ideas para navidad|regalos de belleza|guia de regalos|opciones de .{2,28} para navidad|coleccion navidena|ceramica hecha a mano|productos personalizados para fin de ano|condecoracion al merito .{2,32} a (?:la empresa|mmhealth)|avon|yanbal|esika|natura cosmeticos|artesa lanza|ginger village)\b/i;

export function normalizeForMatch(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function stripHydrographicCuenca(norm: string): string {
  return norm.replace(HYDROGRAPHIC_BASIN_REGEX, ' zona_fluvial ');
}

export function isEcuadorRelevant(text: string): boolean {
  return ECUADOR_GEO_REGEX.test(normalizeForMatch(text));
}

export function isAzuayCanarStrict(text: string): boolean {
  const norm = stripHydrographicCuenca(normalizeForMatch(text));
  return AZUAY_CANAR_STRICT_REGEX.test(norm);
}

export function isBureaucraticBoilerplate(title: string, summary = ''): boolean {
  return BUREAUCRATIC_BOILERPLATE_REGEX.test(normalizeForMatch(`${title} ${summary.slice(0, 400)}`));
}

export function isPromotionalAdvertorial(title: string, summary = ''): boolean {
  return PROMOTIONAL_ADVERTORIAL_REGEX.test(normalizeForMatch(`${title} ${summary.slice(0, 500)}`));
}

export function isForeignCuencaSpainStory(title: string, summary = '', link = ''): boolean {
  const norm = normalizeForMatch(`${title} ${summary.slice(0, 900)}`);
  if (ECUADOR_STRONG_ANCHOR_REGEX.test(norm)) {
    return false;
  }
  if (link) {
    try {
      const host = new URL(link).hostname.toLowerCase();
      // Un medio .es que habla de "Cuenca" sin nombrar Ecuador habla de la Cuenca de España.
      if (FOREIGN_SPAIN_NEWS_HOST_RE.test(host) || host.endsWith('.es') || /\/es-es\//.test(link)) {
        return true;
      }
    } catch {
      // Ignorar enlaces no parseables y evaluar solo por texto
    }
  }
  return FOREIGN_CUENCA_SPAIN_REGEX.test(norm);
}

/**
 * Detects international news (Chile, Peru, Colombia, Spain, etc.) that has no Ecuador
 * or Cuenca/Azuay anchor after stripping generic river/geological "cuenca del río ..." phrases.
 */
export function isForeignNonEcuadorStory(title: string, summary = '', link = ''): boolean {
  if (isForeignCuencaSpainStory(title, summary, link)) {
    return true;
  }
  const stripped = stripHydrographicCuenca(normalizeForMatch(`${title} ${summary.slice(0, 1200)}`));
  const hasEcuadorAnchor = STRICT_ECUADOR_NON_GENERIC_REGEX.test(stripped);
  const hasCuencaAnchor = (stripped.match(CUENCA_STRONG_TERMS) || []).length > 0;
  if (hasEcuadorAnchor || hasCuencaAnchor) {
    return false;
  }
  if (link) {
    try {
      const host = new URL(link).hostname.toLowerCase();
      if (FOREIGN_NON_EC_HOST_RE.test(host)) {
        return true;
      }
    } catch {
      // Ignorar enlaces no parseables y evaluar solo por texto
    }
  }
  return FOREIGN_COUNTRY_PRIMARY_REGEX.test(stripped);
}

export function isNonNewsUtilityPage(title: string, summary = ''): boolean {
  const norm = normalizeForMatch(`${title} ${summary.slice(0, 600)}`);
  return NON_NEWS_UTILITY_PAGE_REGEX.test(norm);
}

export function isOtherCityMunicipalStory(title: string, summary = ''): boolean {
  const normTitle = normalizeForMatch(title).trim();
  const normFull = stripHydrographicCuenca(normalizeForMatch(`${title} ${summary.slice(0, 600)}`));
  if ((normFull.match(CUENCA_STRONG_TERMS) || []).length > 0) {
    return false;
  }
  return OTHER_CITY_HYPERLOCAL_REGEX.test(normFull) || SUBJECT_INITIAL_OTHER_CITY_RE.test(normTitle);
}

export function isHighImpactNational(text: string): boolean {
  const norm = normalizeForMatch(text);
  return (
    HIGH_IMPACT_NATIONAL_REGEX.test(norm) &&
    !OTHER_CITY_HYPERLOCAL_REGEX.test(norm) &&
    !SUBJECT_INITIAL_OTHER_CITY_RE.test(norm.trim())
  );
}

export function scoreCuencaAzuayRelevance(text: string, defaultZone?: string): number {
  const norm = stripHydrographicCuenca(normalizeForMatch(text));
  const matches = norm.match(CUENCA_STRONG_TERMS);
  let score = matches ? new Set(matches.map((m) => m.toLowerCase())).size * 2 : 0;
  if (defaultZone === 'Cuenca' || defaultZone === 'Azuay' || defaultZone === 'Cañar') {
    score += 2;
  }
  return score;
}

export function isCuencaAzuayOrHighImpact(raw: {
  title: string;
  rawSummary: string;
  defaultZone: string;
  sourceType?: string;
  link?: string;
}): { accepted: boolean; localScore: number; reason?: string } {
  const text = `${raw.title} ${raw.rawSummary.slice(0, 900)}`;
  if (isBureaucraticBoilerplate(raw.title, raw.rawSummary)) {
    return {
      accepted: false,
      localScore: 0,
      reason: 'Boletín administrativo/LOTAIP sin interés informativo ciudadano',
    };
  }

  if (isPromotionalAdvertorial(raw.title, raw.rawSummary)) {
    return {
      accepted: false,
      localScore: 0,
      reason: 'Publinota o campaña comercial sin valor informativo ciudadano',
    };
  }

  if (isForeignNonEcuadorStory(raw.title, raw.rawSummary, raw.link)) {
    return {
      accepted: false,
      localScore: 0,
      reason: 'Nota internacional fuera de Ecuador (sin anclaje territorial ecuatoriano)',
    };
  }

  if (isNonNewsUtilityPage(raw.title, raw.rawSummary)) {
    return {
      accepted: false,
      localScore: 0,
      reason: 'Página de directorio, pronóstico estático o anuncio radial sin valor noticioso',
    };
  }

  const norm = normalizeForMatch(text);
  const normForLocal = stripHydrographicCuenca(norm);
  const explicitLocalMatches = normForLocal.match(CUENCA_STRONG_TERMS);
  const explicitLocalHits = explicitLocalMatches ? explicitLocalMatches.length : 0;
  if (
    (OTHER_CITY_HYPERLOCAL_REGEX.test(norm) || isOtherCityMunicipalStory(raw.title, raw.rawSummary)) &&
    explicitLocalHits === 0
  ) {
    return { accepted: false, localScore: 0, reason: 'Nota hiperlocal de otra ciudad fuera del Azuay' };
  }

  const localScore = scoreCuencaAzuayRelevance(text, raw.defaultZone);
  // Cuenca y el Austro primero; lo demás, solo si le cambia algo a todo el país.
  const alcance = alcanceDe({ title: raw.title, summary: raw.rawSummary, zone: raw.defaultZone, enlace: raw.link });
  if (alcance.alcance === 'fuera') {
    return { accepted: false, localScore: 0, reason: `Fuera del enfoque: ${alcance.motivo}` };
  }
  // Una nota nacional no cuenta como local aunque la traiga un medio de Cuenca.
  return { accepted: true, localScore: alcance.alcance === 'austro' ? Math.max(2, localScore) : Math.min(1, localScore) };
}
