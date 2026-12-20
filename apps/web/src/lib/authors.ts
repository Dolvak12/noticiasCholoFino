export interface AuthorProfile {
  slug: string;
  name: string;
  type: 'Person' | 'Organization';
  role: string;
  url: string;
  location: string;
  bio: string;
  knowsAbout: string[];
  sameAs: string[];
  matchNames: string[];
}

export const AUTHOR_PROFILES: AuthorProfile[] = [
  {
    slug: 'antonio-alvarez',
    name: 'Antonio Álvarez',
    type: 'Person',
    role: 'Director Editorial y Análisis de Datos · Cuenca',
    url: '/autor/antonio-alvarez/',
    location: 'Cuenca, Azuay, Ecuador',
    bio: 'Director editorial de Cholofino Noticias. Coordina investigaciones propias, periodismo de datos, verificación documental y seguimiento de servicios públicos y presupuesto municipal en Cuenca y la provincia del Azuay.',
    knowsAbout: [
      'Periodismo de datos',
      'Cuenca y Azuay',
      'Transparencia fiscal municipal',
      'Servicios públicos (ETAPA EP, EMOV EP, Centrosur)',
      'Verificación documental',
    ],
    sameAs: [
      'https://cholofino.com/sobre/#equipo',
      'https://www.facebook.com/profile.php?id=61596934272297',
    ],
    matchNames: ['antonio álvarez', 'antonio alvarez'],
  },
  {
    slug: 'redaccion-cholofino',
    name: 'Redacción Cholofino',
    type: 'Organization',
    role: 'Mesa de Redacción · Cuenca, Azuay y Ecuador',
    url: '/autor/redaccion-cholofino/',
    location: 'Cuenca, Azuay, Ecuador',
    bio: 'Mesa de cobertura diaria de Cholofino Noticias. Procesa boletines institucionales oficiales, alertas viales, reportes ciudadanos verificados y síntesis informativas de Cuenca, Azuay y Ecuador con atribución explícita a la fuente primaria.',
    knowsAbout: [
      'Actualidad de Cuenca y Azuay',
      'Movilidad y vialidad en Ecuador',
      'Alertas de servicios públicos',
      'Boletines institucionales verificados',
      'Denuncias ciudadanas Cuenca',
    ],
    sameAs: [
      'https://cholofino.com/sobre/#redaccion',
      'https://www.facebook.com/profile.php?id=61596934272297',
    ],
    matchNames: ['redacción cholofino', 'redaccion cholofino', 'mesa de redacción cholofino'],
  },
];

function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

export function resolveAuthorProfile(authorName?: string): AuthorProfile | undefined {
  if (!authorName) return undefined;
  const normalized = normalizeName(authorName);
  return AUTHOR_PROFILES.find(
    (profile) =>
      normalizeName(profile.name) === normalized ||
      profile.matchNames.some((m) => m === normalized)
  );
}

export function resolveAuthorUrl(authorName?: string, explicitUrl?: string): string {
  if (explicitUrl && explicitUrl.startsWith('/autor/')) {
    return explicitUrl;
  }
  const profile = resolveAuthorProfile(authorName);
  if (profile) {
    return profile.url;
  }
  if (explicitUrl && explicitUrl.startsWith('/')) {
    return explicitUrl;
  }
  return '/sobre/#redaccion';
}
