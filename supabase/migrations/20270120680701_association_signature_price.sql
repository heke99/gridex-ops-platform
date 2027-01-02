-- Föreningens handskrivna pris ska bindas i samma transaktion som signeringslänken.
-- Använd villkor för alla kundtyper som tidigare, nu under avtalets radlås.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $change$
DECLARE
  target constant regprocedure := 'public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)'::regprocedure;
  body text;
  definition text;
  original constant text := $old$'customer_type',(select c.customer_type from public.customers c where c.id=v_contract.customer_id and c.company_id=p_company_id),$old$;
  replacement constant text := $new$'customer_type',(select case when c.customer_type='association' then 'both' else c.customer_type::text end
            from public.customers c where c.id=v_contract.customer_id and c.company_id=p_company_id),$new$;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO STRICT body, definition FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> 'f0f846ef3a0b193f30b595c095eb3e06d9b3b6de3e8338df99294baf58ac570f'
     OR array_length(string_to_array(body,original),1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'association_signature_source_changed: %', target;
  END IF;
  EXECUTE replace(definition,original,replacement);
END
$change$;
COMMIT;
