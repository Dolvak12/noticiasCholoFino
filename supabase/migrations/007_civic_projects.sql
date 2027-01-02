-- Migración 007: Catálogo territorial de obras «¿Qué está construyendo Cuenca?»
-- Idempotente y compatible con 001-006. No borra ni modifica registros existentes.

CREATE TABLE IF NOT EXISTS public.civic_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (char_length(trim(slug)) BETWEEN 3 AND 140),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 8 AND 220),
  summary text NOT NULL CHECK (char_length(trim(summary)) BETWEEN 10 AND 650),
  stage text NOT NULL CHECK (
    stage IN ('anunciado', 'en_permisos', 'contratado', 'en_ejecucion', 'plazo_vencido_sin_acta', 'terminado')
  ),
  category text NOT NULL CHECK (
    category IN (
      'agua_saneamiento',
      'vialidad_movilidad',
      'espacio_publico_cultura',
      'educacion_universidad',
      'energia_alumbrado',
      'salud_equipamiento',
      'otro'
    )
  ),
  origin text NOT NULL CHECK (origin IN ('contrato_sercop', 'promesa_oficial', 'documento_oficial')),
  promoter text NOT NULL CHECK (char_length(trim(promoter)) BETWEEN 3 AND 200),
  contractor text,
  budget_usd numeric(14, 2) CHECK (budget_usd IS NULL OR budget_usd > 0),
  referencial_usd numeric(14, 2) CHECK (referencial_usd IS NULL OR referencial_usd > 0),
  territory_id text NOT NULL CHECK (char_length(trim(territory_id)) BETWEEN 2 AND 80),
  territory_name text NOT NULL CHECK (char_length(trim(territory_name)) BETWEEN 2 AND 100),
  parroquia text,
  lat double precision NOT NULL CHECK (lat BETWEEN -3.12 AND -2.68),
  lng double precision NOT NULL CHECK (lng BETWEEN -79.42 AND -78.75),
  cantonal boolean NOT NULL DEFAULT false,
  ocid text,
  codigo text,
  modalidad text CHECK (modalidad IS NULL OR modalidad IN ('abierta', 'directa', 'otra')),
  participantes integer CHECK (participantes IS NULL OR participantes >= 1),
  fecha_adjudicacion date,
  firmado date,
  termina_plazo date,
  official_source_url text NOT NULL,
  verification_note text NOT NULL,
  milestones_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  questions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  snapshot_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS civic_projects_stage_idx
  ON public.civic_projects (stage, updated_at DESC);

CREATE INDEX IF NOT EXISTS civic_projects_territory_idx
  ON public.civic_projects (territory_id, category);

ALTER TABLE public.civic_projects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.civic_projects FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.civic_projects TO service_role;

CREATE TABLE IF NOT EXISTS public.civic_project_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.civic_projects(id) ON DELETE CASCADE,
  stage text NOT NULL CHECK (
    stage IN ('anunciado', 'en_permisos', 'contratado', 'en_ejecucion', 'plazo_vencido_sin_acta', 'terminado')
  ),
  milestone_date date NOT NULL,
  label text NOT NULL CHECK (char_length(trim(label)) BETWEEN 4 AND 240),
  source_label text NOT NULL,
  source_url text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT civic_project_milestones_uniq UNIQUE (project_id, stage, label)
);

CREATE INDEX IF NOT EXISTS civic_project_milestones_project_idx
  ON public.civic_project_milestones (project_id, milestone_date DESC);

ALTER TABLE public.civic_project_milestones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.civic_project_milestones FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.civic_project_milestones TO service_role;

-- Permite vincular expedientes de Pilar B con proyectos físicos de Pilar A de forma idempotente.
DO $$
DECLARE
  has_project boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.dossier_links'::regclass
      AND conname = 'dossier_links_target_type_check'
      AND pg_get_constraintdef(oid) LIKE '%''project''%'
  ) INTO has_project;

  IF NOT has_project THEN
    ALTER TABLE public.dossier_links
      DROP CONSTRAINT IF EXISTS dossier_links_target_type_check;
    ALTER TABLE public.dossier_links
      ADD CONSTRAINT dossier_links_target_type_check CHECK (
        target_type IN ('article', 'contract', 'document', 'citizen_report', 'promise', 'entity', 'project')
      );
  END IF;
END
$$;
