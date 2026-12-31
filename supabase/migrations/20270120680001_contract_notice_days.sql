-- AVT-015: uppsägningstid i dagar eller i månader. Kolumnen är tom på alla avtal som finns, och deras kontrollsumma är oförändrad.
-- Formulär, avtals-PDF och Mina sidor väljer dagar i en senare ändring. Tills dess kan ingen sätta värdet från en sida.
SET lock_timeout='10s';

ALTER TABLE public.customer_contracts ADD COLUMN notice_days integer;
ALTER TABLE public.customer_contracts ADD CONSTRAINT customer_contracts_notice_days_check
 CHECK (notice_days IS NULL OR (notice_days BETWEEN 1 AND 365 AND coalesce(notice_months,0)=0)) NOT VALID;
ALTER TABLE public.customer_contracts VALIDATE CONSTRAINT customer_contracts_notice_days_check;
COMMENT ON COLUMN public.customer_contracts.notice_days IS 'Uppsägningstid i dagar, 1 till 365. Anges aldrig tillsammans med månader.';

-- Dagarna är en del av avtalet och ändras inte efter signering, som månaderna.
CREATE FUNCTION public.gridex_lock_signed_contract_notice_days() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF old.status IN ('signed','active','terminated','cancelled','expired') OR old.signed_at IS NOT NULL OR old.locked_at IS NOT NULL THEN
  RAISE EXCEPTION 'signed_customer_contract_immutable:notice_days' USING ERRCODE='55000'; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.gridex_lock_signed_contract_notice_days() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lock_signed_contract_notice_days BEFORE UPDATE ON public.customer_contracts
 FOR EACH ROW WHEN (old.notice_days IS DISTINCT FROM new.notice_days) EXECUTE FUNCTION public.gridex_lock_signed_contract_notice_days();

DO $$
DECLARE c record; d text;
BEGIN
 FOR c IN SELECT * FROM (VALUES
  -- Bara ett avtal med dagar får dem i kontrollsumman. Texten för övriga avtal är densamma tecken för tecken.
  ('gridex_ediel_readiness.contract_fingerprint_v1(public.customer_contracts)',
   $a$c.customer_site_id,c.site_id)::text,'UTF8')$a$,
   $b$c.customer_site_id,c.site_id)::text||coalesce('|notice_days='||c.notice_days,''),'UTF8')$b$),
  ('public.gridex_customer_contracts_auto_renew_guard()',
   $a$  v_notice_until := public.gridex_add_months_timestamptz(new.termination_notice_date, nullif(v_notice_months, 0));$a$,
   $b$  v_notice_until := case when new.notice_days is not null
    then (((new.termination_notice_date at time zone 'Europe/Stockholm') + make_interval(days => new.notice_days)) at time zone 'Europe/Stockholm')
    else public.gridex_add_months_timestamptz(new.termination_notice_date, nullif(v_notice_months, 0)) end;$b$)
 ) v(target,anchor,replacement) LOOP
  d:=pg_get_functiondef(c.target::regprocedure);
  IF cardinality(string_to_array(d,c.anchor))<>2 THEN RAISE EXCEPTION 'notice_days_prerequisite_changed: %',c.target; END IF;
  EXECUTE replace(d,c.anchor,c.replacement);
 END LOOP;
END $$;
