-- Del 27. Tillgängliga mallar är inte ett beslut att publicera dem för bolaget.
-- Behåll befintliga versioner, tilldelningar, egna val och publiceringskontroller.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid='public.companies'::regclass
      AND t.tgname='companies_seed_default_legal_package'
      AND p.oid='public.gridex_seed_default_legal_package_after_company_insert()'::regprocedure
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='03bddf9598efde754e03d379fe542a5b4689fefc8db01e54e1311ea610ea772b'
  ) OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid='public.gridex_seed_company_onboarding_tasks(uuid)'::regprocedure
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='a795b0bd90e802c658e4e8b3d14e673219d92012701c65cdabefbd865bfa5f48'
  ) THEN RAISE EXCEPTION 'company_start_prerequisite_changed'; END IF;
END
$check$;

-- Använd samma elva steg som vid registreringen. Befintliga rader vinner
-- alltid vid konflikt, även om listan bara delvis har fyllts i.
CREATE FUNCTION public.gridex_prepare_company_start_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.companies'::regclass THEN
    RAISE EXCEPTION 'company_start_wrong_table';
  END IF;
  PERFORM public.gridex_seed_company_onboarding_tasks(NEW.id);
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_prepare_company_start_v1() FROM PUBLIC, anon, authenticated, service_role;

-- Även en arbetsyta får sin egen lista. Ett pausat bolag väntar tills det öppnas igen.
DROP TRIGGER companies_seed_default_legal_package ON public.companies;
CREATE TRIGGER gridex_prepare_company_start
AFTER INSERT OR UPDATE OF status, is_active, is_paused ON public.companies
FOR EACH ROW WHEN (NEW.status IN ('active','onboarding') AND NEW.is_active AND NOT NEW.is_paused)
EXECUTE FUNCTION public.gridex_prepare_company_start_v1();

DO $fill$
BEGIN
  PERFORM public.gridex_seed_company_onboarding_tasks(c.id)
  FROM public.companies c
  WHERE c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused;
END
$fill$;

COMMIT;
