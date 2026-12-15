-- Migración 004: Boca a boca vecinal (códigos de invitación, referidos y pulso en vivo "Sigue pasando / Ya despejó")
-- Idempotente y compatible con el endurecimiento RLS de 002 (toda escritura/lectura pasa por /api/denuncias.ts con service_role).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Referidos vecinales en citizen_profiles
ALTER TABLE public.citizen_profiles
  ADD COLUMN IF NOT EXISTS referral_code text,
  ADD COLUMN IF NOT EXISTS referred_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS referrals_count integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE public.citizen_profiles
    ADD CONSTRAINT citizen_profiles_no_self_referral CHECK (referred_by IS NULL OR referred_by <> id);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.citizen_profiles
    ADD CONSTRAINT citizen_profiles_referrals_count_nonneg CHECK (referrals_count >= 0);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

UPDATE public.citizen_profiles
   SET referral_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
 WHERE referral_code IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS citizen_profiles_referral_code_uidx
  ON public.citizen_profiles (referral_code)
  WHERE referral_code IS NOT NULL;

CREATE OR REPLACE FUNCTION public.assign_citizen_referral_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.referral_code IS NULL OR btrim(NEW.referral_code) = '' THEN
    NEW.referral_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  ELSE
    NEW.referral_code := upper(btrim(NEW.referral_code));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_citizen_referral_code ON public.citizen_profiles;
CREATE TRIGGER trg_assign_citizen_referral_code
  BEFORE INSERT ON public.citizen_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_citizen_referral_code();

CREATE OR REPLACE FUNCTION public.sync_referrals_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.referred_by IS NOT NULL THEN
    UPDATE public.citizen_profiles
       SET referrals_count = (
         SELECT COUNT(*)
           FROM public.citizen_profiles p
          WHERE p.referred_by = NEW.referred_by
       )
     WHERE id = NEW.referred_by;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE')
     AND OLD.referred_by IS NOT NULL
     AND (TG_OP = 'DELETE' OR OLD.referred_by IS DISTINCT FROM NEW.referred_by) THEN
    UPDATE public.citizen_profiles
       SET referrals_count = (
         SELECT COUNT(*)
           FROM public.citizen_profiles p
          WHERE p.referred_by = OLD.referred_by
       )
     WHERE id = OLD.referred_by;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_referrals_count ON public.citizen_profiles;
CREATE TRIGGER trg_sync_referrals_count
  AFTER INSERT OR UPDATE OF referred_by OR DELETE ON public.citizen_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_referrals_count();

-- Recalcular conteo inicial de referidos si ya existían filas
UPDATE public.citizen_profiles p
   SET referrals_count = sub.cnt
  FROM (
    SELECT referred_by, COUNT(*)::integer AS cnt
      FROM public.citizen_profiles
     WHERE referred_by IS NOT NULL
     GROUP BY referred_by
  ) sub
 WHERE p.id = sub.referred_by
   AND p.referrals_count IS DISTINCT FROM sub.cnt;

-- 2. Pulso en vivo de alertas ("Sigue pasando" / "Ya despejó")
CREATE TABLE IF NOT EXISTS public.citizen_report_pulses (
  report_id uuid NOT NULL REFERENCES public.citizen_reports(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pulse text NOT NULL CHECK (pulse IN ('still_active', 'resolved')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, user_id)
);

CREATE INDEX IF NOT EXISTS citizen_report_pulses_report_idx
  ON public.citizen_report_pulses (report_id, pulse);

ALTER TABLE public.citizen_report_pulses ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.citizen_report_pulses FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.citizen_report_pulses TO service_role;
