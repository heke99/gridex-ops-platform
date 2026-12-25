BEGIN;
SET LOCAL lock_timeout='5s';

-- Reservation and settings validation must project the same free number.
-- The series starts at 100001. A wider counter already in use keeps its width.
CREATE FUNCTION public.gridex_customer_number_candidate_v1(p_company_id uuid, p_prefix text, p_floor bigint)
RETURNS bigint LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO pg_catalog AS $$
DECLARE
 candidate bigint := greatest(p_floor, 100001);
 digits integer := length(candidate::text);
BEGIN
 -- Compare the whole prefix and separator literally. Never cast an unrestricted
 -- imported suffix, even if it is entirely numeric.
 -- If imports reach the last reservable number, search from the saved
 -- counter instead. A reservation must also store its successor as bigint.
 SELECT CASE WHEN max(n) = 9223372036854775806 THEN candidate
             ELSE greatest(candidate, max(n) + 1) END INTO candidate
 FROM (
  SELECT CASE WHEN right(c.customer_number, digits) ~ '^[1-9][0-9]*$'
              THEN right(c.customer_number, digits)::numeric END AS n
  FROM public.customers c
  WHERE c.company_id=p_company_id
    AND length(c.customer_number)=length(p_prefix)+1+digits
    AND left(c.customer_number, length(p_prefix)+1)=p_prefix||'-'
 ) AS series
 WHERE n < 9223372036854775807;

 -- At rollover there may already be imported numbers of the new width.
 WHILE candidate < 9223372036854775807 AND EXISTS (SELECT FROM public.customers c WHERE c.company_id=p_company_id
               AND c.customer_number=p_prefix||'-'||candidate::text) LOOP
  candidate:=candidate+1;
 END LOOP;
 IF candidate = 9223372036854775807 THEN
  RAISE EXCEPTION 'customer number sequence exhausted' USING ERRCODE='22003';
 END IF;
 RETURN candidate;
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_number_candidate_v1(uuid,text,bigint)
 FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gridex_next_customer_number(p_company_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 v_prefix text;
 v_number bigint;
 document_prefix text;
 suffix_width integer;
BEGIN
 IF p_company_id IS NULL THEN
  RAISE EXCEPTION 'company_id is required';
 END IF;
 -- Serialize with prefix changes and first reservations in this company only.
 PERFORM FROM public.companies c WHERE c.id=p_company_id FOR NO KEY UPDATE;
 v_prefix:=public.gridex_default_customer_number_prefix(p_company_id);
 IF v_prefix !~ '^[A-Z0-9]{2,12}$' THEN
  RAISE EXCEPTION 'invalid customer number prefix: %', v_prefix;
 END IF;

 INSERT INTO public.company_customer_number_sequences(company_id,prefix,next_number)
 VALUES(p_company_id,v_prefix,100001)
 ON CONFLICT(company_id) DO NOTHING;
 SELECT n.next_number INTO v_number FROM public.company_customer_number_sequences n
  WHERE n.company_id=p_company_id FOR UPDATE;
 IF v_number IS NULL THEN
  RAISE EXCEPTION 'customer number sequence could not be reserved';
 END IF;
 v_number:=public.gridex_customer_number_candidate_v1(p_company_id,v_prefix,v_number);

 -- A rollover can increase width without a settings change. Check the actual
 -- reservation independently of unrelated historical customer numbers.
 SELECT n.prefix,n.padding INTO document_prefix,suffix_width FROM public.company_number_sequences n
  WHERE n.company_id=p_company_id AND n.sequence_key='contract';
 IF NOT FOUND THEN
  document_prefix:=public.gridex_default_document_prefix(p_company_id,'contract');
  suffix_width:=6;
 END IF;
 IF length(document_prefix)+2+length(v_prefix)+1+length(v_number::text)+suffix_width>35 THEN
  RAISE EXCEPTION 'Avtalsnumret blir längre än 35 tecken. Förkorta prefixet.' USING ERRCODE='23514';
 END IF;

 UPDATE public.company_customer_number_sequences
 SET next_number=v_number+1, prefix=v_prefix, updated_at=now()
 WHERE company_id=p_company_id;
 RETURN v_prefix||'-'||v_number::text;
END $$;

CREATE OR REPLACE FUNCTION public.gridex_check_contract_number_prefix_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 tenant uuid;
 document_prefix text;
 suffix_width integer;
 customer_prefix text;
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
 customer_prefix:=public.gridex_default_customer_number_prefix(tenant);
 customer_width:=length(customer_prefix)+1+length(public.gridex_customer_number_candidate_v1(
    tenant,customer_prefix,(SELECT n.next_number FROM public.company_customer_number_sequences n
                            WHERE n.company_id=tenant))::text);
 SELECT max(length(regexp_replace(c.customer_number,'[^A-Za-z0-9-]','','g')))
 INTO existing_width FROM public.customers c WHERE c.company_id=tenant;
 IF length(document_prefix)+2+greatest(existing_width,customer_width)+suffix_width>35 THEN
  RAISE EXCEPTION 'Avtalsnumret blir längre än 35 tecken. Förkorta prefixet.' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;

COMMIT;
