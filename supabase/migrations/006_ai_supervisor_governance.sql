-- Migración 006: Gobernanza transparente para aprobación delegada por IA supervisora (Nivel C)
-- Idempotente y compatible con 001-005. No falsifica human_approved ni altera políticas RLS.

ALTER TABLE public.investigation_dossiers
  ADD COLUMN IF NOT EXISTS ai_supervisor_approved boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ai_supervisor_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_supervisor_provider text,
  ADD COLUMN IF NOT EXISTS ai_supervisor_audit_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS retracted_at timestamptz,
  ADD COLUMN IF NOT EXISTS retracted_reason text;

ALTER TABLE public.investigation_dossiers
  DROP CONSTRAINT IF EXISTS dossier_nivel_c_requires_human;

ALTER TABLE public.investigation_dossiers
  DROP CONSTRAINT IF EXISTS dossier_nivel_c_requires_approval;

ALTER TABLE public.investigation_dossiers
  ADD CONSTRAINT dossier_nivel_c_requires_approval CHECK (
    NOT (
      autonomy_level = 'C'
      AND status = 'published'
      AND human_approved = false
      AND ai_supervisor_approved = false
    )
  );
