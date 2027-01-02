import {
  buildStructuredInvestigationReport,
  type InvestigationDossier,
  type StructuredInvestigationReport,
} from '@cholofino/shared';

export interface InstitutionalReplyRequestInput {
  institution: string;
  topic: string;
  centralQuestion: string;
  factsSummary: string[];
  deadlineDays?: number;
  contactEmail?: string;
}

export interface TenSectionInvestigationPackage {
  report: StructuredInvestigationReport;
  replyRequestDraft: string;
  readyForHumanReview: boolean;
  missingCriticalFields: string[];
}

/**
 * Redacta un borrador formal, respetuoso y NO acusatorio de solicitud de versión oficial / LOTAIP
 * antes de publicar un expediente investigativo Nivel C.
 */
export function draftInstitutionalResponseRequest(
  input: InstitutionalReplyRequestInput
): string {
  const deadlineDays = Math.max(1, Math.min(15, input.deadlineDays ?? 3));
  const contact = input.contactEmail || 'redaccion@cholofino.com';
  const facts = input.factsSummary
    .map((f) => f.trim())
    .filter(Boolean)
    .slice(0, 8);

  const factsBlock =
    facts.length > 0
      ? facts.map((f, idx) => `${idx + 1}. ${f}`).join('\n')
      : '1. Registro documental en proceso de consolidación.';

  return [
    `Asunto: Solicitud de información y versión oficial — ${input.topic}`,
    '',
    `Estimado equipo de Comunicación / Dirección de ${input.institution}:`,
    '',
    `Desde la mesa de investigaciones de Cholofino Noticias (Cuenca, Azuay) nos encontramos preparando un reportaje de interés público sobre: ${input.topic}.`,
    '',
    `En el marco de nuestro protocolo de verificación periodística y derecho de réplica (y, de ser aplicable, de la Ley Orgánica de Transparencia y Acceso a la Información Pública — LOTAIP), compartimos los elementos documentales que constan actualmente en nuestro expediente:`,
    '',
    factsBlock,
    '',
    `Pregunta central de verificación: ${input.centralQuestion}`,
    '',
    'Agradecemos que nos remitan:',
    '- Confirmación, aclaración o rectificación de los datos señalados.',
    '- Documentos de respaldo (actas, adendas, cronogramas o resoluciones vigentes) en caso de existir.',
    '- La posición oficial de la institución para incluirla íntegramente en la publicación.',
    '',
    `Agradeceríamos recibir su respuesta en un plazo referencial de ${deadlineDays} día(s) laborable(s) al correo ${contact}, sin perjuicio de incorporar cualquier pronunciamiento posterior.`,
    '',
    'Atentamente,',
    'Unidad de Investigaciones · Cholofino Noticias',
    'https://cholofino.com/investigaciones/',
  ].join('\n');
}

/**
 * Construye el paquete completo de 10 secciones + borrador de solicitud de respuesta institucional
 * sin inventar respuestas ni conclusiones.
 */
export function prepareTenSectionInvestigationPackage(
  dossier: InvestigationDossier,
  options: {
    institution?: string;
    extra?: Partial<StructuredInvestigationReport>;
    deadlineDays?: number;
    contactEmail?: string;
  } = {}
): TenSectionInvestigationPackage {
  const report = buildStructuredInvestigationReport(dossier, options.extra);
  const missingCriticalFields: string[] = [];

  if (report.documentaryEvidence.length === 0) missingCriticalFields.push('documentaryEvidence');
  if (report.sources.length === 0) missingCriticalFields.push('sources');
  if (report.timeline.length === 0) missingCriticalFields.push('timeline');
  if (
    report.partyResponses.every((p) => p.status === 'pending' || p.status === 'requested')
  ) {
    missingCriticalFields.push('partyResponses');
  }

  const institution = options.institution?.trim() || 'la institución correspondiente';
  const replyRequestDraft = draftInstitutionalResponseRequest({
    institution,
    topic: report.title,
    centralQuestion: report.centralQuestion,
    factsSummary: report.documentaryEvidence.map((f) => f.statement),
    deadlineDays: options.deadlineDays,
    contactEmail: options.contactEmail,
  });

  return {
    report,
    replyRequestDraft,
    readyForHumanReview: report.documentaryEvidence.length > 0 && report.sources.length > 0,
    missingCriticalFields,
  };
}
