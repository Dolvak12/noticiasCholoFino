-- Migración 005: Núcleo compartido Cholofino Intelligence 2027 (Observatorio + Investigaciones + Medio Digital)
-- Presupuesto $0/mes (Supabase Free Tier). No modifica ni elimina las tablas de migraciones 001-004.
-- Seguridad: todas las tablas nuevas nacen con RLS habilitado en modo fail-closed (solo service_role server-side).
-- Privacidad: civic_entities(entity_type='supplier_org') almacena únicamente personas jurídicas o entidades públicas,
-- nunca personas naturales. documents_registry guarda metadatos y SHA-256, nunca texto crudo confidencial.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Entidades cívicas y territoriales compartidas entre los 3 pilares
CREATE TABLE IF NOT EXISTS public.civic_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (char_length(trim(slug)) BETWEEN 2 AND 160),
  entity_type text NOT NULL CHECK (
    entity_type IN (
      'institution',
      'public_official',
      'supplier_org',
      'parish_or_sector',
      'public_work'
    )
  ),
  display_name text NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 2 AND 200),
  ruc_or_code text,
  canton text NOT NULL DEFAULT 'Cuenca',
  parish_or_sector text,
  -- Geocerca cantón Cuenca (coincide con 001_denuncias_cuenca.sql)
  lat double precision CHECK (lat IS NULL OR lat BETWEEN -3.12 AND -2.68),
  lng double precision CHECK (lng IS NULL OR lng BETWEEN -79.42 AND -78.75),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS civic_entities_type_idx
  ON public.civic_entities (entity_type, canton);

ALTER TABLE public.civic_entities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.civic_entities FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.civic_entities TO service_role;

-- 2. Histórico de contratos públicos SERCOP (Observatorio Cuenca)
CREATE TABLE IF NOT EXISTS public.public_contracts_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ocid text NOT NULL CHECK (ocid ~ '^ocds-[a-z0-9]+-[A-Za-z0-9._-]+$'),
  codigo text NOT NULL CHECK (char_length(trim(codigo)) BETWEEN 4 AND 80),
  entity_id uuid REFERENCES public.civic_entities(id) ON DELETE SET NULL,
  entidad text NOT NULL,
  objeto text NOT NULL,
  canton text NOT NULL DEFAULT 'Cuenca',
  tipo text NOT NULL,
  modalidad text NOT NULL CHECK (modalidad IN ('abierta', 'directa', 'otra')),
  referencial numeric(16, 2),
  adjudicado numeric(16, 2) NOT NULL CHECK (adjudicado > 0),
  fecha_adjudicacion date NOT NULL,
  -- Solo empresas y entidades públicas. Personas naturales se redactan antes de guardar.
  proveedor text,
  participantes integer CHECK (participantes IS NULL OR participantes >= 1),
  firmado date,
  termina_plazo date,
  snapshot_hash text NOT NULL CHECK (char_length(snapshot_hash) >= 16),
  captured_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT public_contracts_history_ocid_hash_uniq UNIQUE (ocid, snapshot_hash)
);

CREATE INDEX IF NOT EXISTS public_contracts_history_ocid_captured_idx
  ON public.public_contracts_history (ocid, captured_at DESC);

CREATE INDEX IF NOT EXISTS public_contracts_history_fecha_idx
  ON public.public_contracts_history (fecha_adjudicacion DESC);

ALTER TABLE public.public_contracts_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.public_contracts_history FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.public_contracts_history TO service_role;

-- 3. Registro documental OCRia-nano (Cholofino Investigaciones)
CREATE TABLE IF NOT EXISTS public.documents_registry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sha256 text NOT NULL UNIQUE CHECK (char_length(sha256) >= 16),
  r2_key text,
  source_url text,
  institution text,
  entity_id uuid REFERENCES public.civic_entities(id) ON DELETE SET NULL,
  document_date date,
  engine text NOT NULL DEFAULT 'liteparse-ocria-nano',
  status text NOT NULL CHECK (status IN ('ok', 'runtime_unavailable', 'parse_error', 'file_missing')),
  confidence numeric(4, 2) NOT NULL DEFAULT 0 CHECK (confidence BETWEEN 0 AND 1),
  requires_human_review boolean NOT NULL DEFAULT true,
  extracted_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  supersedes_document_id uuid REFERENCES public.documents_registry(id) ON DELETE SET NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS documents_registry_institution_idx
  ON public.documents_registry (institution, processed_at DESC);

ALTER TABLE public.documents_registry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.documents_registry FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.documents_registry TO service_role;

-- 4. Expedientes periodísticos persistentes con compuerta dura Nivel C
CREATE TABLE IF NOT EXISTS public.investigation_dossiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (char_length(trim(slug)) BETWEEN 3 AND 160),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 8 AND 220),
  autonomy_level text NOT NULL DEFAULT 'C' CHECK (autonomy_level IN ('A', 'B', 'C')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'review_required', 'ready', 'published', 'archived')),
  human_approved boolean NOT NULL DEFAULT false,
  human_approved_at timestamptz,
  summary text,
  facts_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  hypotheses_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  timeline_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dossier_nivel_c_requires_human CHECK (
    NOT (autonomy_level = 'C' AND status = 'published' AND human_approved = false)
  )
);

CREATE INDEX IF NOT EXISTS investigation_dossiers_status_idx
  ON public.investigation_dossiers (status, autonomy_level, updated_at DESC);

ALTER TABLE public.investigation_dossiers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.investigation_dossiers FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.investigation_dossiers TO service_role;

-- 5. Vínculos cruzados entre expedientes y cualquier pieza del ecosistema
CREATE TABLE IF NOT EXISTS public.dossier_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id uuid NOT NULL REFERENCES public.investigation_dossiers(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (
    target_type IN ('article', 'contract', 'document', 'citizen_report', 'promise', 'entity')
  ),
  target_ref text NOT NULL CHECK (char_length(trim(target_ref)) BETWEEN 1 AND 240),
  relation text NOT NULL DEFAULT 'evidence' CHECK (
    relation IN ('evidence', 'antecedent', 'contradiction', 'followup', 'subject')
  ),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dossier_links_uniq UNIQUE (dossier_id, target_type, target_ref)
);

CREATE INDEX IF NOT EXISTS dossier_links_target_idx
  ON public.dossier_links (target_type, target_ref);

ALTER TABLE public.dossier_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dossier_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.dossier_links TO service_role;

-- 6. Telemetría operativa en vivo para /estado/ y alertas
CREATE TABLE IF NOT EXISTS public.pipeline_telemetry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service text NOT NULL CHECK (char_length(trim(service)) BETWEEN 2 AND 60),
  stage text NOT NULL CHECK (char_length(trim(stage)) BETWEEN 2 AND 80),
  status text NOT NULL CHECK (status IN ('ok', 'warn', 'error')),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pipeline_telemetry_service_created_idx
  ON public.pipeline_telemetry (service, created_at DESC);

CREATE INDEX IF NOT EXISTS pipeline_telemetry_created_idx
  ON public.pipeline_telemetry (created_at DESC);

ALTER TABLE public.pipeline_telemetry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pipeline_telemetry FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pipeline_telemetry TO service_role;

-- 7. Serie temporal de rendimiento por Reel para aprendizaje audiovisual real
CREATE TABLE IF NOT EXISTS public.reel_performance_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reel_id text NOT NULL CHECK (char_length(trim(reel_id)) BETWEEN 2 AND 120),
  slug text,
  category text,
  duration_sec numeric(6, 2),
  plays integer NOT NULL DEFAULT 0,
  replays integer NOT NULL DEFAULT 0,
  avg_watch_sec numeric(6, 2),
  retention_3s_pct numeric(5, 2),
  retention_10s_pct numeric(5, 2),
  completion_pct numeric(5, 2),
  broll_real_ratio numeric(4, 2),
  snapshot_date date NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reel_performance_history_reel_date_uniq UNIQUE (reel_id, snapshot_date)
);

CREATE INDEX IF NOT EXISTS reel_performance_history_date_idx
  ON public.reel_performance_history (snapshot_date DESC, plays DESC);

ALTER TABLE public.reel_performance_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reel_performance_history FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.reel_performance_history TO service_role;
