-- Migración 003: un vecino no puede confirmar ("Yo también lo vi") su propio reporte.
-- /api/denuncias.ts ya lo bloquea; este trigger lo impide también a nivel de base de datos,
-- por si en el futuro otra ruta escribe en citizen_report_confirmations.
-- Aplicar en Supabase → SQL Editor. Es idempotente: se puede ejecutar más de una vez.

CREATE OR REPLACE FUNCTION public.prevent_self_confirmation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.citizen_reports r
     WHERE r.id = NEW.report_id
       AND r.author_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'No puedes confirmar tu propio reporte.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_self_confirmation ON public.citizen_report_confirmations;
CREATE TRIGGER trg_prevent_self_confirmation
  BEFORE INSERT ON public.citizen_report_confirmations
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_self_confirmation();

-- Limpieza de confirmaciones propias que ya existan (el contador se recalcula con el trigger existente)
DELETE FROM public.citizen_report_confirmations c
 USING public.citizen_reports r
 WHERE r.id = c.report_id
   AND r.author_id = c.user_id;
