-- r4456: P-F-088, 308. Validate settings without allocating a number.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.gridex_check_contract_number_prefix_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 tenant uuid;
 document_prefix text;
 suffix_width integer;
 customer_width integer;
 existing_width integer;
BEGIN
 IF TG_TABLE_NAME='companies' THEN
  tenant:=NEW.id;
  IF TG_OP='UPDATE' AND NEW.customer_number_prefix IS NOT DISTINCT FROM OLD.customer_number_prefix
    AND NEW.contract_number_prefix IS NOT DISTINCT FROM OLD.contract_number_prefix THEN RETURN NULL; END IF;
 ELSE
  tenant:=NEW.company_id;
  IF TG_TABLE_NAME='company_number_sequences' THEN
   IF NEW.sequence_key<>'contract' THEN RETURN NULL; END IF;
   -- Första avtalet skapar serien med de värden som redan gällde. Det ändrar ingen
   -- inställning och får inte stoppa bolagets avtal för att ett kundnummer är långt.
   IF TG_OP='INSERT' AND NEW.padding=6 AND NEW.prefix=public.gridex_default_document_prefix(tenant,'contract') THEN RETURN NULL; END IF;
   IF TG_OP='UPDATE' AND (OLD.company_id,OLD.sequence_key,OLD.prefix,OLD.padding)
      IS NOT DISTINCT FROM (NEW.company_id,NEW.sequence_key,NEW.prefix,NEW.padding) THEN RETURN NULL; END IF;
  ELSIF TG_OP='UPDATE' AND (OLD.company_id,OLD.prefix) IS NOT DISTINCT FROM (NEW.company_id,NEW.prefix) THEN RETURN NULL;
  ELSIF TG_OP='INSERT' AND NEW.next_number<=999999 AND NEW.prefix=(SELECT public.gridex_normalize_customer_number_prefix(
      coalesce(nullif(c.customer_number_prefix,''),c.metadata->>'customer_number_prefix'),
      coalesce(nullif(c.slug,''),nullif(c.name,''),'GDX')) FROM public.companies c WHERE c.id=tenant) THEN
   RETURN NULL; -- samma sak för den första kunden
  END IF;
 END IF;
 -- Serialize settings for this company. Other series are independent.
 PERFORM FROM public.companies c WHERE c.id=tenant FOR NO KEY UPDATE;
 SELECT n.prefix,n.padding INTO document_prefix,suffix_width FROM public.company_number_sequences n
  WHERE n.company_id=tenant AND n.sequence_key='contract';
 IF NOT FOUND THEN
  document_prefix:=public.gridex_default_document_prefix(tenant,'contract');
  suffix_width:=6;
 END IF;
 -- Match gridex_next_customer_number and the sanitization of existing customer
 -- numbers in gridex_next_document_number. Two more hyphens surround the customer.
 SELECT max(length(regexp_replace(c.customer_number,'[^A-Za-z0-9-]','','g'))),
   length(public.gridex_default_customer_number_prefix(tenant))+1+length(greatest(100001::numeric,coalesce(max(nullif(substring(c.customer_number from '([0-9]+)$'),'')::numeric)+1,100001),
    (SELECT n.next_number FROM public.company_customer_number_sequences n WHERE n.company_id=tenant))
     ::text)
 INTO existing_width,customer_width FROM public.customers c WHERE c.company_id=tenant;
 IF length(document_prefix)+2+greatest(existing_width,customer_width)+suffix_width>35 THEN
  RAISE EXCEPTION 'Avtalsnumret blir längre än 35 tecken. Förkorta prefixet.' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_check_contract_number_prefix_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER check_contract_number_prefix AFTER INSERT OR UPDATE OF customer_number_prefix,contract_number_prefix ON public.companies
 FOR EACH ROW EXECUTE FUNCTION public.gridex_check_contract_number_prefix_v1();
CREATE TRIGGER check_contract_sequence_prefix AFTER INSERT OR UPDATE OF company_id,sequence_key,prefix,padding ON public.company_number_sequences
 FOR EACH ROW EXECUTE FUNCTION public.gridex_check_contract_number_prefix_v1();
CREATE TRIGGER check_customer_sequence_prefix AFTER INSERT OR UPDATE OF company_id,prefix ON public.company_customer_number_sequences
 FOR EACH ROW EXECUTE FUNCTION public.gridex_check_contract_number_prefix_v1();
COMMIT;
