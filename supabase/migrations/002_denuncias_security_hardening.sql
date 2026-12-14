-- Migración 002: Endurecimiento de seguridad RLS, Storage y anti-escalación de privilegios
-- Cierra 4 brechas críticas detectadas en la auditoría de /denuncias/:
-- 1) Bloquea auto-edición de citizen_profiles (nadie puede quitarse is_banned ni subir daily_limit por PostgREST).
-- 2) Bloquea INSERT directo a citizen_reports y citizen_report_confirmations fuera de /api/denuncias.ts
--    (evita saltar el filtro LOPDP anti-PII en servidor).
-- 3) Bloquea lectura directa ilimitada de public_cuenca_reports vía PostgREST (obliga a usar /api/denuncias.ts paginado).
-- 4) Valida ruta estricta de photo_path en trigger y cuota máxima de subidas en Storage (< 6 fotos / 24h).

-- 1. Cerrar auto-escritura en citizen_profiles
DROP POLICY IF EXISTS "citizen_profiles_insert_own" ON public.citizen_profiles;
DROP POLICY IF EXISTS "citizen_profiles_update_own" ON public.citizen_profiles;
REVOKE INSERT, UPDATE, DELETE ON public.citizen_profiles FROM authenticated;

-- 2. Forzar toda escritura/consulta de denuncias a través de /api/denuncias.ts (service_role)
DROP POLICY IF EXISTS "citizen_reports_insert_own" ON public.citizen_reports;
DROP POLICY IF EXISTS "citizen_report_confirmations_insert_approved" ON public.citizen_report_confirmations;
REVOKE INSERT, UPDATE, DELETE ON public.citizen_reports FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.citizen_report_confirmations FROM authenticated;
REVOKE SELECT ON public.public_cuenca_reports FROM authenticated;

-- 2b. Restaurar acceso explícito de service_role (corrige 42501 permission denied en /api/denuncias)
GRANT SELECT ON public.public_cuenca_reports TO service_role;
GRANT ALL ON public.citizen_profiles, public.citizen_reports, public.citizen_report_confirmations TO service_role;

-- 3. Validación estricta de photo_path (sin path traversal ni rutas ajenas) dentro del trigger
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
  IF NEW.photo_path IS NOT NULL AND NEW.photo_path !~ ('^' || NEW.author_id::text || '/[0-9]{10,15}-[a-f0-9]{12}\.jpg$') THEN
    RAISE EXCEPTION 'Ruta de evidencia fotográfica inválida o no autorizada.';
  END IF;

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

-- 4. Limitar subidas en bucket privado denuncias-evidencia a formato seguro y máx. 6 archivos / 24h
DROP POLICY IF EXISTS "denuncias_evidencia_upload_own" ON storage.objects;
CREATE POLICY "denuncias_evidencia_upload_own"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'denuncias-evidencia'
    AND name ~ ('^' || auth.uid()::text || '/[0-9]{10,15}-[a-f0-9]{12}\.jpg$')
    AND (
      SELECT COUNT(*)
      FROM storage.objects o
      WHERE o.bucket_id = 'denuncias-evidencia'
        AND (storage.foldername(o.name))[1] = auth.uid()::text
        AND o.created_at >= (now() - interval '24 hours')
    ) < 6
  );
