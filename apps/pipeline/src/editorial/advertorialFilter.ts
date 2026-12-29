import { resolve } from 'node:path';
import { createTraceId, logPipelineEvent } from '../utils/structuredLogger.js';

export interface AdvertorialFilterInput {
  title: string;
  summary?: string;
  url?: string;
  sourceName?: string;
}

export interface AdvertorialFilterResult {
  rejected: boolean;
  score: number;
  reasons: string[];
  hardNewsOverride: boolean;
}

function foldAscii(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const HARD_NEWS_OVERRIDE_RE =
  /\b(robo|robaron|asalt\w*|estaf\w*|multa\w*|sancion\w*|clausur\w*|retiro\s+de\s+lote|retiran?\s+lote|recall|arcsa|sri\b|superintendencia|fiscalia|juicio|demanda\s+(?:civil|penal|laboral|judicial|constitucional|municipal|administrativa|colectiva|contra|por)|presenta\w*\s+demanda|interpon\w*\s+demanda|demandad[oa]s?|despido\w*|huelga|protesta\w*|incendio|accidente|siniestro|alerta\s+sanitaria|ciberseguridad|vulnerabilidad|allanamiento\w*|detenid\w*|aprehend\w*|fallecid\w*|asesinat\w*|homicidi\w*|sicariat\w*|secuestr\w*)\b/i;

const EXPLICIT_SPONSOR_URL_RE =
  /(\/publirreportaj|\/contenido-patrocinado|\/sponsored|\/espacio-(?:contratado|publicitario)|\/guia-(?:definitiva-)?de-regalos|\/publi\/|\/promocion\/)/i;

const EXPLICIT_SPONSOR_TEXT_RE =
  /\b(publirreportaje|contenido\s+patrocinado|espacio\s+publicitario|insercion\s+pagada)\b|#(?:publicidad|sponsored|promo)\b/i;

const CONSUMER_BRAND_RE =
  /\b(sony|samsung|apple|xiaomi|huawei|lg|jbl|bose|lenovo|hp|asus|honor|motorola|oppo|vivo|nintendo|playstation|xbox|nike|adidas|puma|shein|temu|kia|chevrolet|chery|byd|toyota|hyundai|jetour|jac|baic|gwm|suzuki|tcl|hisense|mabe|indurama|whirlpool|realme|oneplus|avon|yanbal|esika|natura|l'?bel|cyzone|mary\s+kay|artesa|pycca|sukasa|tupperware|claro|movistar|tuenti|megamaxi|supermaxi|fybeca|pharmacys)\b/i;

const PRODUCT_LAUNCH_RE =
  /\b(lanza\w*|presenta\w*|estrena\w*|llega\s+a\s+ecuador|nueva\s+linea|nuevo\s+modelo|guia\s+(?:definitiva\s+)?de\s+regalos|altavoces|parlantes|bocinas|audifonos|auriculares|smartphone|smart\s*tv|televisor|laptop|tablet|smartwatch|suv\b|sedan\b|camioneta|electrodomestico\w*|para\s+fiestas|para\s+esta\s+navidad|potenciar\s+las\s+reuniones|coleccion\s+naviden\w*|ceramica\s+hecha\s+a\s+mano)\b/i;

const GIFT_GUIDE_RE =
  /\b(guia\s+(?:definitiva\s+)?de\s+regalos|regalos\s+ideales\s+para|que\s+regalar\s+esta\s+navidad|sin\s+ideas\s+para\s+navidad|regalos?\s+de\s+belleza|opciones\s+de\s+[a-z0-9\s]{2,24}\s+para\s+navidad|ideas\s+de\s+regalo|coleccion\s+navidena\s+de|productos\s+personalizados\s+para\s+fin\s+de\s+ano|sorprender\s+segun\s+cada\s+personalidad|mejores\s+(?:celulares|parlantes|audifonos|laptops|televisores)\s+para\s+comprar)\b/i;

const AGGRESSIVE_CTA_RE =
  /\b(comprar\s+ahora|oferta\s+imperdible|link\s+en\s+bio|codigo\s+promocional|usa\s+el\s+codigo|envio\s+gratis|aprovecha\s+el\s+descuento)\b|\b\d{1,2}%\s*(?:off|de\s+descuento)\b/i;

const CLICKBAIT_HOROSCOPE_SPAM_RE =
  /\b(horoscopo\s+de\s+hoy|numeros\s+de\s+la\s+suerte|signos\s+del\s+zodiaco|no\s+podras\s+creer|lo\s+que\s+paso\s+despues\s+te\s+sorprendera|haz\s+clic\s+aqui\s+para\s+ver)\b/i;

const NON_NEWS_LIFESTYLE_RECIPE_RE =
  /(?:^\s*receta(?:s)?\s+(?:de|para)\b|\b(?:receta(?:s)?\s+(?:facil(?:es)?|rapida(?:s)?|naviden\w*|caser\w*|saludable\w*)(?:\s+(?:de|para))?|como\s+(?:hacer|preparar)\s+(?:un|una|el|la|tu|tus)?\s*(?:brownie|pastel|torta|galletas|postre|cena\s+navidena|pavo|ponche|arroz|sopa|batido|jugo|mascarilla)|ingredientes\s+y\s+preparacion|paso\s+a\s+paso\s+para\s+preparar|trucos?\s+caseros?\s+para|consejos?\s+de\s+(?:belleza|maquillaje|moda|decoracion)|rutina\s+de\s+(?:skincare|maquillaje|ejercicios)|tarot\s+de\s+hoy|carta\s+astral|compatibilidad\s+de\s+signos|test\s+de\s+personalidad|acertijo\s+visual|reto\s+viral\s+de\s+la\s+imagen)\b)/i;

const LOCAL_CULTURAL_EVENT_RE =
  /\b(festival\s+gastronomico|feria\s+gastronomica|concurso\s+de\s+(?:fanesca|colada|pan|gastronomia)|pase\s+del\s+nino(?:\s+viajero)?|patrimonio\s+cultural|alcaldia\s+de\s+cuenca|municipio\s+de\s+cuenca|prefectura\s+del\s+azuay|teatro\s+pumapungo|orquesta\s+sinfonica|declaratoria)\b/i;

const BETTING_GAMBLING_SPAM_RE =
  /\b(bet365|1xbet|betcris|ecuabet|betano|coolbet|latribet|casa\s+de\s+apuestas|bono\s+de\s+bienvenida|pronostico\s+y\s+cuotas|cuotas\s+de\s+apuesta|casino\s+online|tragamonedas)\b/i;

const CRYPTO_SCAM_SPAM_RE =
  /\b(gana\s+dinero\s+desde\s+casa|ingresos\s+pasivos\s+garantizados|duplica\s+tu\s+inversion|trading\s+garantizado|senales\s+de\s+forex|criptomoneda\s+prometedora)\b/i;

const COMMERCIAL_OPENING_RE =
  /\b(?:abre\w*|abrio|abriran?|inaugur\w+|apertura|estren\w+)\b/i;
const COMMERCIAL_VENUE_RE =
  /\b(?:(?:centro|complejo|plaza|paseo)\s+comercial|locales\s+comerciales|supermercado|sucursal|franquicia|restaurante|cafeteria|gimnasio|boutique|showroom|concesionari[oa]|tienda)\b/i;
const COMPANY_RE = /\b(?:empresa|corporacion|compania|cadena|firma\s+(?:comercial|industrial)|grupo\s+empresarial)\b/i;
const COMPANY_ACCOLADE_RE =
  /\b(?:reconocimientos?|reconocid[oa]|distincion|galardon\w*|premi[oa]\w*|condecoracion|anos\s+de\s+(?:trayectoria|presencia)|aniversario)\b/i;
/** Obra pública, economía popular o un problema del local: eso sí es noticia. */
const PUBLIC_INTEREST_RE =
  /\b(?:municip\w+|alcaldia|prefectura|gad|gobierno|ministerio|empresa\s+(?:publica|electrica)|etapa|emuce|edec|mercado|asociacion\s+de|artesan\w+|productores|vecinos|moradores|cierr\w+|quiebra|empleos?|sin\s+permiso\w*)\b/i;

const TECH_SPECS_PATTERNS: readonly RegExp[] = [
  /\b\d+\s*(?:w|mah|gb|tb|hz|mp)\b/i,
  /\b(?:usb-c|bluetooth|xlr|rca|wifi)\b/i,
  /\b(?:woofers|autonomia\s+de\s+\d+\s+horas|modelos\s+principales|efectos\s+de\s+iluminacion)\b/i,
];

/**
 * Evaluates whether an ingested item is disguised commercial advertising / advertorial
 * (even when published by a trusted outlet RSS feed) while protecting hard news via HARD_NEWS_OVERRIDE_RE.
 */
export function evaluateAdvertorialFilter(input: AdvertorialFilterInput): AdvertorialFilterResult {
  const combinedRaw = `${input.title} ${input.summary || ''}`.trim();
  const foldedText = foldAscii(combinedRaw);
  const foldedUrl = foldAscii(input.url || '');
  const reasons: string[] = [];

  if (HARD_NEWS_OVERRIDE_RE.test(foldedText)) {
    return {
      rejected: false,
      score: 0,
      reasons: ['hard_news_override'],
      hardNewsOverride: true,
    };
  }

  let score = 0;

  if (EXPLICIT_SPONSOR_URL_RE.test(foldedUrl) || EXPLICIT_SPONSOR_TEXT_RE.test(foldedText)) {
    score += 0.85;
    reasons.push('explicit_sponsor_or_gift_guide_marker');
  }

  if (CONSUMER_BRAND_RE.test(foldedText) && PRODUCT_LAUNCH_RE.test(foldedText)) {
    score += 0.75;
    reasons.push('consumer_brand_product_launch');
  }

  if (GIFT_GUIDE_RE.test(foldedText)) {
    score += 0.75;
    reasons.push('commercial_gift_or_buying_guide');
  }

  if (AGGRESSIVE_CTA_RE.test(foldedText)) {
    score += 0.35;
    reasons.push('aggressive_commercial_cta');
  }

  if (BETTING_GAMBLING_SPAM_RE.test(foldedText)) {
    score += 0.85;
    reasons.push('betting_or_gambling_spam');
  }

  if (CRYPTO_SCAM_SPAM_RE.test(foldedText)) {
    score += 0.85;
    reasons.push('crypto_or_get_rich_quick_spam');
  }

  if (CLICKBAIT_HOROSCOPE_SPAM_RE.test(foldedText)) {
    score += 0.80;
    reasons.push('clickbait_or_horoscope_spam');
  }

  if (
    NON_NEWS_LIFESTYLE_RECIPE_RE.test(foldedText) &&
    !LOCAL_CULTURAL_EVENT_RE.test(foldedText)
  ) {
    score += 0.8;
    reasons.push('non_news_lifestyle_or_recipe_filler');
  }

  if (!PUBLIC_INTEREST_RE.test(foldedText)) {
    if (COMMERCIAL_OPENING_RE.test(foldedText) && COMMERCIAL_VENUE_RE.test(foldedText)) {
      score += 0.75;
      reasons.push('private_business_opening');
    } else if (COMPANY_RE.test(foldedText) && COMPANY_ACCOLADE_RE.test(foldedText)) {
      score += 0.75;
      reasons.push('company_accolade_or_anniversary');
    }
  }

  const specHits = TECH_SPECS_PATTERNS.reduce((acc, re) => acc + (re.test(foldedText) ? 1 : 0), 0);
  if (specHits >= 2) {
    score += 0.25;
    reasons.push(`product_spec_density_${specHits}`);
  }

  const normalizedScore = Number(Math.min(1, score).toFixed(2));
  return {
    rejected: normalizedScore >= 0.7,
    score: normalizedScore,
    reasons,
    hardNewsOverride: false,
  };
}

/**
 * Logs a filtered advertorial item to `apps/pipeline/out/logs/filtered-advertorials.jsonl`.
 */
export function logRejectedAdvertorial(
  repoRoot: string,
  input: AdvertorialFilterInput,
  result: AdvertorialFilterResult
): void {
  logPipelineEvent(
    {
      event_type: 'filter',
      service: 'pipeline',
      status_code: 422,
      duration_ms: 0,
      error_code: 'ADVERTORIAL_REJECTED',
      trace_id: createTraceId('flt'),
      message: `Advertorial rejected (${result.score}): ${input.title}`,
      details: {
        title: input.title,
        sourceName: input.sourceName || '',
        url: input.url || '',
        score: result.score,
        reasons: result.reasons,
      },
    },
    {
      repoRoot,
      logFilePath: resolve(repoRoot, 'apps/pipeline/out/logs/filtered-advertorials.jsonl'),
    }
  );
}
