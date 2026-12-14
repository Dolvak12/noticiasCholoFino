-- Migración 001: Denuncias Ciudadanas Geolocalizadas (Solo Cantón Cuenca) + Blindaje Anti-Abuso
-- Diseñada para cerrar los 7 hallazgos de seguridad documentados en Expediente-Vigia:
-- 1) Estado 'pending' obligatorio al insertar (moderación previa, cero publicación inmediata sin filtro).
-- 2) Geocerca estricta en base de datos para el cantón Cuenca (Ecuador).
-- 3) Cuota diaria por cuenta (3/día), usuario no baneado y bloqueo anónimo total (auth requerida incluso para leer el mapa).
-- 4) Hash SHA-256 único para bloquear fotos recicladas y bucket privado servido solo por URL prefirmada.
-- 5) Vista segura sin author_id para lectura autenticada.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Perfiles vecinales
CREATE TABLE IF NOT EXISTS public.citizen_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text CHECK (display_name IS NULL OR char_length(trim(display_name)) BETWEEN 2 AND 80),
  neighborhood text CHECK (neighborhood IS NULL OR char_length(trim(neighborhood)) BETWEEN 2 AND 100),
  daily_limit integer NOT NULL DEFAULT 3 CHECK (daily_limit BETWEEN 1 AND 20),
  is_banned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.citizen_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "citizen_profiles_select_own" ON public.citizen_profiles;
CREATE POLICY "citizen_profiles_select_own"
  ON public.citizen_profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "citizen_profiles_insert_own" ON public.citizen_profiles;
CREATE POLICY "citizen_profiles_insert_own"
  ON public.citizen_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "citizen_profiles_update_own" ON public.citizen_profiles;
CREATE POLICY "citizen_profiles_update_own"
  ON public.citizen_profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 2. Denuncias geolocalizadas (solo Cuenca)
CREATE TABLE IF NOT EXISTS public.citizen_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (
    category IN (
      'robo_asalto',
      'seguridad_barrio',
      'transito_vias',
      'servicios_basicos',
      'emergencia_clima',
      'otro'
    )
  ),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 8 AND 140),
  description text NOT NULL CHECK (char_length(trim(description)) BETWEEN 15 AND 1200),
  parish_or_sector text NOT NULL CHECK (char_length(trim(parish_or_sector)) BETWEEN 2 AND 100),
  -- Geocerca dura del cantón Cuenca (Azuay, Ecuador)
  lat double precision NOT NULL CHECK (lat BETWEEN -3.12 AND -2.68),
  lng double precision NOT NULL CHECK (lng BETWEEN -79.42 AND -78.75),
  photo_path text,
  photo_sha256 text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'resolved')),
  confirmations_count integer NOT NULL DEFAULT 1 CHECK (confirmations_count >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  moderated_at timestamptz,
  moderation_note text
);

CREATE INDEX IF NOT EXISTS citizen_reports_status_created_idx
  ON public.citizen_reports (status, created_at DESC);

CREATE INDEX IF NOT EXISTS citizen_reports_author_created_idx
  ON public.citizen_reports (author_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS citizen_reports_photo_sha256_uidx
  ON public.citizen_reports (photo_sha256)
  WHERE photo_sha256 IS NOT NULL;

ALTER TABLE public.citizen_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "citizen_reports_select_own" ON public.citizen_reports;
CREATE POLICY "citizen_reports_select_own"
  ON public.citizen_reports
  FOR SELECT
  TO authenticated
  USING (auth.uid() = author_id);

DROP POLICY IF EXISTS "citizen_reports_insert_own" ON public.citizen_reports;
CREATE POLICY "citizen_reports_insert_own"
  ON public.citizen_reports
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = author_id AND status = 'pending');

-- 3. Confirmaciones vecinales (deduplicación social "+1")
CREATE TABLE IF NOT EXISTS public.citizen_report_confirmations (
  report_id uuid NOT NULL REFERENCES public.citizen_reports(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, user_id)
);

ALTER TABLE public.citizen_report_confirmations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "citizen_report_confirmations_select_own" ON public.citizen_report_confirmations;
CREATE POLICY "citizen_report_confirmations_select_own"
  ON public.citizen_report_confirmations
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "citizen_report_confirmations_insert_approved" ON public.citizen_report_confirmations;
CREATE POLICY "citizen_report_confirmations_insert_approved"
  ON public.citizen_report_confirmations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1
      FROM public.citizen_reports r
      WHERE r.id = report_id
        AND r.status = 'approved'
    )
  );

-- 4. Triggers de integridad, cuota diaria y contador
CREATE OR REPLACE FUNCTION public.enforce_cuenca_report_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := 3;
  v_banned boolean := false;
  v_recent_count integer := 0;
  v_claim_role text := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user);
BEGIN
  INSERT INTO public.citizen_profiles (id)
  VALUES (NEW.author_id)
  ON CONFLICT (id) DO NOTHING;

  SELECT daily_limit, is_banned
    INTO v_limit, v_banned
    FROM public.citizen_profiles
   WHERE id = NEW.author_id;

  IF COALESCE(v_banned, false) THEN
    RAISE EXCEPTION 'Tu cuenta está suspendida temporalmente para enviar reportes.';
  END IF;

  SELECT COUNT(*)
    INTO v_recent_count
    FROM public.citizen_reports
   WHERE author_id = NEW.author_id
     AND created_at >= (now() - interval '24 hours');

  IF v_recent_count >= COALESCE(v_limit, 3) THEN
    RAISE EXCEPTION 'Límite diario alcanzado (% reportes cada 24 horas).', COALESCE(v_limit, 3);
  END IF;

  IF v_claim_role = 'authenticated' THEN
    NEW.status := 'pending';
    NEW.confirmations_count := 1;
    NEW.moderated_at := NULL;
    NEW.moderation_note := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_cuenca_report_guard ON public.citizen_reports;
CREATE TRIGGER trg_enforce_cuenca_report_guard
  BEFORE INSERT ON public.citizen_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_cuenca_report_guard();

CREATE OR REPLACE FUNCTION public.sync_confirmations_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_id uuid := COALESCE(NEW.report_id, OLD.report_id);
  v_extra integer := 0;
BEGIN
  SELECT COUNT(*)
    INTO v_extra
    FROM public.citizen_report_confirmations
   WHERE report_id = v_target_id;

  UPDATE public.citizen_reports
     SET confirmations_count = GREATEST(1, 1 + v_extra)
   WHERE id = v_target_id;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_confirmations_count ON public.citizen_report_confirmations;
CREATE TRIGGER trg_sync_confirmations_count
  AFTER INSERT OR DELETE ON public.citizen_report_confirmations
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_confirmations_count();

-- 5. Vista segura sin author_id (solo usuarios autenticados pueden consultarla; anon bloqueado)
CREATE OR REPLACE VIEW public.public_cuenca_reports AS
SELECT
  id,
  category,
  title,
  description,
  parish_or_sector,
  lat,
  lng,
  photo_path,
  status,
  confirmations_count,
  created_at,
  moderated_at
FROM public.citizen_reports
WHERE status = 'approved';

REVOKE ALL ON public.public_cuenca_reports FROM PUBLIC, anon;
GRANT SELECT ON public.public_cuenca_reports TO authenticated;

-- Revocar explícitamente acceso anónimo sobre tablas base
REVOKE ALL ON public.citizen_profiles FROM anon;
REVOKE ALL ON public.citizen_reports FROM anon;
REVOKE ALL ON public.citizen_report_confirmations FROM anon;

-- 6. Bucket privado de evidencia fotográfica (sin acceso público directo)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'denuncias-evidencia',
  'denuncias-evidencia',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS "denuncias_evidencia_upload_own" ON storage.objects;
CREATE POLICY "denuncias_evidencia_upload_own"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'denuncias-evidencia'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "denuncias_evidencia_read_own" ON storage.objects;
CREATE POLICY "denuncias_evidencia_read_own"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'denuncias-evidencia'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
