-- r4456, 25.18: ingen fakturaavgift på elavtal, för någon elanvändare och inte heller för pappersfaktura.
-- Elmarknadslagen (2026:1281) 12 kap. 28 § säger "elanvändaren" och stämmer i sak med 9 kap. 27 § ellagen. Regeln har
-- därför ingen startdag, och den gäller även företag och föreningar.
--
-- * Nya avtal med avgift nekas när de tecknas och när en signeringslänk skapas.
-- * Ett avtal från en tidigare dag kan läsas in som det är. Avtalsraden ändras inte. Prismotorn tar inte med avgiften
--   på nya fakturor (lib/customer-contracts/invoiceFeeRule.ts).
-- * Produktionsavtal, påminnelse- och kravavgifter, månadsavgift och övriga avgifter omfattas inte.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $check$
DECLARE v record;
BEGIN
 FOR v IN SELECT * FROM (VALUES
  ('public.gridex_contract_invoice_fee_v1(public.customer_contracts)','5d2c49e0cae4c4ac833b8e8063a40c5e76a44880eab95ae81e123363cec51aac'),
  ('public.gridex_consumer_invoice_fee_refused_v1(public.customer_contracts,timestamptz)','1cea9f49ab841c760d337dc1f3dbf903e2cdb08780f44cabb83b242c48263a9e'),
  ('public.gridex_guard_consumer_invoice_fee_v1()','175aa0347ff37fb5cc5ba0954854c985f50e393201857cfcb57a4eefb5673ee0')) t(name,hash) LOOP
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure(v.name)) IS DISTINCT FROM v.hash THEN
   RAISE EXCEPTION 'invoice_fee_predecessor_changed: %', v.name USING ERRCODE='55000';
  END IF;
 END LOOP;
END $check$;

-- Samma regel finns i isInvoiceFeeComponent. Ändra båda. Koden och villkoren går före namnet, och en rabatt är ingen avgift.
CREATE FUNCTION public.gridex_is_invoice_fee_component_v1(p_row jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 WITH codes AS (
  SELECT lower(btrim(code)) AS code FROM unnest(ARRAY[p_row->>'component_code',p_row->>'componentCode',p_row->>'component_type',
   p_row->>'componentType',p_row#>>'{metadata,component_code}',p_row#>>'{metadata,component_key}']) code WHERE code IS NOT NULL
 ), words AS (
  SELECT coalesce((SELECT string_agg(code,' ') FROM codes),'') AS codes,
   lower(concat_ws(' ',p_row->>'name',p_row->>'label',p_row->>'customer_name',p_row->>'invoice_line_name',
    p_row#>>'{metadata,customer_name}',p_row#>>'{metadata,invoice_line_name}')) AS names,
   'pappersfaktur|paper[ _-]?invoice|invoice[ _-]?(administration[ _-]?)?fee|faktur[a-zåäö]*[ _-]?(administrations?[ _-]?)?avgift|avgift för [a-zåäö ]*faktur|avi(serings)?[ _-]?avgift' AS fee,
   coalesce(nullif(p_row->'conditions','null'::jsonb),p_row#>'{metadata,conditions}') AS conditions
 )
 SELECT CASE
  WHEN EXISTS (SELECT FROM codes WHERE code LIKE '%discount%') OR coalesce(p_row->>'calculation_type',p_row->>'calculationType','') LIKE 'discount%' THEN false
  WHEN EXISTS (SELECT FROM codes WHERE code IN ('invoice_fee','invoice_administration_fee')) THEN true
  WHEN concat(codes,' ',names) ~ 'påminn|paminn|krav|inkass|dröjsm|drojsm|reminder|collection|dunning|overdue|late[ _-]?(fee|payment)' THEN false
  WHEN coalesce(conditions->'invoice_delivery_methods'='["paper"]'::jsonb,false) OR codes ~ fee THEN true
  -- En månadsavgift för själva pappersfakturan. "Månadsavgift, pappersfaktura ingår" är en vanlig månadsavgift.
  -- "Inkl." och "utan" räknas bara när de gäller fakturan, inte momsen, och "ingår ej" är en avgift.
  WHEN names ~ 'm[åa]nadsavgift( för (att få )?(en )?| )(pappersfaktur[a-zåäö]*|faktura på papper)(?![a-zåäö]*[ ,:(–-]*(är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek)))|m[åa]nadsavgift ?[:(–-] ?(pappersfaktur[a-zåäö]*|faktura på papper)(?![a-zåäö]*[ ,:(–-]*((är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek))|(är )?(ingår|inte |ej |icke )))|pappersfaktur[a-zåäö]*[ ,:(–-]+m[åa]nadsavgift' THEN true
  WHEN names ~ 'månadsavgift|manadsavgift' OR EXISTS (SELECT FROM codes WHERE code IN ('monthly_fee','fixed_monthly_fee','start_fee','break_fee',
   'variable_fee','spot_markup','fixed_markup','markup_ore_per_kwh','fixed_price','green_energy_fee','green_fee','elcertificate_fee','balancing_fee','environmental_fee')) THEN false
  ELSE names ~ fee END FROM words
$$;
REVOKE ALL ON FUNCTION public.gridex_is_invoice_fee_component_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gridex_contract_invoice_fee_v1(p_contract public.customer_contracts) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 WITH sources AS (
  SELECT coalesce(p_contract.price_snapshot,'{}'::jsonb) AS body
  UNION ALL
  SELECT coalesce(s.snapshot_json->'pricing',s.snapshot_json,'{}'::jsonb) FROM public.contract_price_snapshots s
   WHERE s.id=p_contract.contract_price_snapshot_id AND s.company_id=p_contract.company_id
 ), row_sets AS (
  SELECT body->k AS rows FROM sources CROSS JOIN unnest(ARRAY['price_components','price_components_snapshot']) k WHERE jsonb_typeof(body)='object'
  UNION ALL
  SELECT p_contract.optional_fee_lines
  UNION ALL
  SELECT s.price_components_snapshot FROM public.contract_price_snapshots s
   WHERE s.id=p_contract.contract_price_snapshot_id AND s.company_id=p_contract.company_id
 ), stated AS (
  SELECT body->>k AS amount FROM sources CROSS JOIN unnest(ARRAY['invoice_fee_sek','invoiceFeeSek']) k WHERE jsonb_typeof(body)='object'
  UNION ALL
  SELECT coalesce(c->>'amount',c->>'value') FROM row_sets
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(rows)='array' THEN rows ELSE '[]'::jsonb END) c
   WHERE jsonb_typeof(c)='object' AND coalesce(nullif(c->>'status',''),'active')='active'
    -- En rad som inte är vald i avtalet är ingen avgift.
    AND coalesce(c->>'selected','true')<>'false' AND coalesce(c->>'eligible','true')<>'false'
    AND coalesce(c->>'calculation_inclusion',c->>'calculationInclusion','included')<>'excluded'
    -- En fryst rad från före 25.18c saknar villkoren. De finns i avtalets prisversion.
    AND public.gridex_is_invoice_fee_component_v1(CASE WHEN jsonb_typeof(coalesce(c->'conditions',c#>'{metadata,conditions}'))='object' THEN c
     ELSE c||coalesce((SELECT jsonb_build_object('conditions',t.conditions) FROM public.price_components t
      WHERE t.company_id=p_contract.company_id AND t.price_plan_version_id=p_contract.price_plan_version_id
       AND t.component_reference=coalesce(c->>'component_reference',c->>'componentReference',c#>>'{metadata,component_reference}')
      ORDER BY t.id LIMIT 1),'{}'::jsonb) END)
 )
 SELECT greatest(coalesce(p_contract.invoice_fee_sek,0),
  coalesce((SELECT max(amount::numeric) FROM stated WHERE amount ~ '^[0-9]{1,12}([.][0-9]{1,12})?$'),0))
$$;

-- Dagen är avtalets egen signeringsdag i svensk tid. Bara avtal från i dag och framåt prövas.
CREATE OR REPLACE FUNCTION public.gridex_consumer_invoice_fee_refused_v1(p_contract public.customer_contracts, p_agreed_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT (coalesce(p_agreed_at,now()) AT TIME ZONE 'Europe/Stockholm')::date >= (now() AT TIME ZONE 'Europe/Stockholm')::date
  AND p_contract.energy_direction IS DISTINCT FROM 'production'
  AND public.gridex_contract_invoice_fee_v1(p_contract) > 0
$$;

CREATE OR REPLACE FUNCTION public.gridex_guard_consumer_invoice_fee_v1() RETURNS trigger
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
   HINT='Fakturaavgiften ska vara 0 kr för alla elavtal, även för pappersfaktura.';
 END IF;
 RETURN NEW;
END $$;
COMMIT;
