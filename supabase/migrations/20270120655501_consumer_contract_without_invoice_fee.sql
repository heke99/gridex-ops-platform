-- r4456, 25.18: elmarknadslagen (2026:1281) 12 kap. 28 §. Från den 1 januari 2027 får elleverantören inte ta betalt
-- för att lämna fakturan. Ett elavtal med en konsument som tecknas från den dagen kan därför inte ha fakturaavgift.
--
-- * Dagen är avtalets egen signeringsdag i svensk tid. Ett avtal som tecknades före 2027 kan därför läsas in som förut.
-- * Prövningen görs när avtalet tecknas och när en ny signeringslänk skapas. Redan tecknade avtal prövas aldrig om.
-- * Företag, föreningar och produktionsavtal omfattas inte. En egen avgift för pappersfaktura är en annan priskomponent
--   och omfattas inte heller.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.gridex_contract_invoice_fee_v1(p_contract public.customer_contracts) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 WITH sources AS (
  SELECT coalesce(p_contract.price_snapshot,'{}'::jsonb) AS body
  UNION ALL
  SELECT coalesce(s.snapshot_json->'pricing',s.snapshot_json,'{}'::jsonb) FROM public.contract_price_snapshots s
   WHERE s.id=p_contract.contract_price_snapshot_id AND s.company_id=p_contract.company_id
 ), stated AS (
  SELECT body->>k AS amount FROM sources CROSS JOIN unnest(ARRAY['invoice_fee_sek','invoiceFeeSek']) k WHERE jsonb_typeof(body)='object'
  UNION ALL
  SELECT c->>'amount' FROM sources
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(body->'price_components')='array' THEN body->'price_components' ELSE '[]'::jsonb END) c
   WHERE coalesce(nullif(c->>'component_code',''),nullif(c->>'component_type','')) IN ('invoice_fee','invoice_administration_fee')
    AND coalesce(nullif(c->>'status',''),'active')='active'
 )
 SELECT greatest(coalesce(p_contract.invoice_fee_sek,0),
  coalesce((SELECT max(amount::numeric) FROM stated WHERE amount ~ '^[0-9]{1,12}([.][0-9]{1,12})?$'),0))
$$;
REVOKE ALL ON FUNCTION public.gridex_contract_invoice_fee_v1(public.customer_contracts) FROM PUBLIC, anon, authenticated, service_role;

-- Dagen är med som värde, så att samma prövning gäller signering, länk och prov.
CREATE FUNCTION public.gridex_consumer_invoice_fee_refused_v1(p_contract public.customer_contracts, p_agreed_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT (coalesce(p_agreed_at,now()) AT TIME ZONE 'Europe/Stockholm')::date >= DATE '2027-01-01'
  AND p_contract.energy_direction IS DISTINCT FROM 'production'
  AND EXISTS (SELECT 1 FROM public.customers c WHERE c.id=p_contract.customer_id AND c.company_id=p_contract.company_id AND c.customer_type='private')
  AND public.gridex_contract_invoice_fee_v1(p_contract) > 0
$$;
REVOKE ALL ON FUNCTION public.gridex_consumer_invoice_fee_refused_v1(public.customer_contracts,timestamptz) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_guard_consumer_invoice_fee_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_contract public.customer_contracts%ROWTYPE; v_agreed_at timestamptz;
BEGIN
 IF TG_TABLE_NAME='customer_contracts' THEN
  IF NEW.status IS NULL OR NEW.status NOT IN ('signed','active') THEN RETURN NEW; END IF;
  -- Ett avtal som redan är tecknat ändras inte av regeln.
  IF TG_OP='UPDATE' AND OLD.status NOT IN ('draft','pending_signature','signature_failed') THEN RETURN NEW; END IF;
  v_contract:=NEW; v_agreed_at:=NEW.signed_at;
 ELSE
  SELECT * INTO v_contract FROM public.customer_contracts WHERE id=NEW.customer_contract_id AND company_id=NEW.company_id;
  v_agreed_at:=now();
 END IF;
 IF v_contract.id IS NOT NULL AND public.gridex_consumer_invoice_fee_refused_v1(v_contract,v_agreed_at) THEN
  RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='consumer_contract_invoice_fee_not_allowed',
   HINT='Fakturaavgiften ska vara 0 för konsumentavtal som tecknas från den 1 januari 2027.';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_guard_consumer_invoice_fee_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER zzz_consumer_invoice_fee BEFORE INSERT OR UPDATE ON public.customer_contracts
 FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_consumer_invoice_fee_v1();
CREATE TRIGGER zzz_consumer_invoice_fee BEFORE INSERT ON public.customer_contract_signature_requests
 FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_consumer_invoice_fee_v1();
COMMIT;
