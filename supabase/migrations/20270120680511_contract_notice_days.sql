-- AVT-015: uppsägningstid i dagar eller i månader. Kolumnen är tom på alla avtal som finns, och deras kontrollsumma är oförändrad.
-- Dagarna följer med i den prisbild kunden signerar, i ändringen av osignerade avtal och i fakturans avtalsuppgifter, bara när de är satta.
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
    else public.gridex_add_months_timestamptz(new.termination_notice_date, nullif(v_notice_months, 0)) end;$b$),
  ('public.gridex_edit_unsigned_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,boolean)',
   $a$'binding_months','notice_months','auto_renew_term_months'];
  allowed$a$,$b$'binding_months','notice_months','notice_days','auto_renew_term_months'];
  allowed$b$),
  ('public.gridex_edit_unsigned_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,boolean)',
   $a$'binding_months','notice_months','auto_renew_term_months'];
begin$a$,$b$'binding_months','notice_months','notice_days','auto_renew_term_months'];
begin$b$),
  ('public.gridex_edit_unsigned_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,boolean)',
   $a$if key like '%\_months' escape '\' and$a$,$b$if (key like '%\_months' escape '\' or key='notice_days') and$b$),
  ('public.gridex_edit_unsigned_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,boolean)',
   $a$     or (n.auto_renew_enabled and coalesce(n.auto_renew_term_months,0)<1) then$a$,
   $b$     or (n.notice_days is not null and (n.notice_days not between 1 and 365 or coalesce(n.notice_months,0)<>0))
     or (n.auto_renew_enabled and coalesce(n.auto_renew_term_months,0)<1) then$b$),
  ('public.gridex_edit_unsigned_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,boolean)',
   $a$('notice_months','noticeMonths'),$a$,$b$('notice_months','noticeMonths'),('notice_days','noticeDays'),$b$),
  -- Prisbilden rensas från tomma värden, så ett avtal med månader får samma prisbild som förut.
  ('public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)',
   $a$'notice_months',v_contract.notice_months,
      'starts_at'$a$,$b$'notice_months',v_contract.notice_months,'notice_days',v_contract.notice_days,
      'starts_at'$b$),
  ('public.gridex_finalize_admin_imported_signed_agreement_v1()',
   $a$'notice_months', v_contract.notice_months,
      'starts_at'$a$,$b$'notice_months', v_contract.notice_months,'notice_days', v_contract.notice_days,
      'starts_at'$b$),
  ('public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)',
   $a$WHERE e.key=ANY(v_section.columns)),$a$,
   $b$WHERE e.key=ANY(v_section.columns)
        OR (v_section.name='contract' AND e.key='notice_days' AND e.value<>'null'::jsonb)),$b$)
 ) v(target,anchor,replacement) LOOP
  d:=pg_get_functiondef(c.target::regprocedure);
  IF cardinality(string_to_array(d,c.anchor))<>2 THEN RAISE EXCEPTION 'notice_days_prerequisite_changed: %',c.target; END IF;
  EXECUTE replace(d,c.anchor,c.replacement);
 END LOOP;
 -- Ändringen av ett osignerat avtal sparar raden på två ställen: före och efter den nya avtalsversionen.
 d:=pg_get_functiondef('public.gridex_edit_unsigned_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,boolean)'::regprocedure);
 IF cardinality(string_to_array(d,'notice_months=n.notice_months,'))<>3 THEN RAISE EXCEPTION 'notice_days_prerequisite_changed: unsigned edit columns'; END IF;
 EXECUTE replace(d,'notice_months=n.notice_months,','notice_months=n.notice_months,notice_days=n.notice_days,');
END $$;
