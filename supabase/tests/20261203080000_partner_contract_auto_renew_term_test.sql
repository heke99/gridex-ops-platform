-- API01.01 staging retest: gridex_create_partner_contract_v1 binds auto_renew_term_months from the
-- selected product version and refuses a renewing offer without a bindable term with a stable error.
-- Rolled back. Unlike 20261201230010, the live contract guard trg_gridex_customer_contracts_auto_renew_guard
-- runs (ENABLE ALWAYS under replica; created inside the transaction if this stack lacks it), because
-- replica mode had hidden exactly this failure. The offer resolver is a fixed synthetic port.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);
SET LOCAL session_replication_role = replica;
ALTER TABLE public.customer_sites DISABLE TRIGGER e035_process_after_write;
ALTER TABLE public.customer_contracts DISABLE TRIGGER e035_process_after_write;
DO $g$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.customer_contracts'::regclass AND tgname='trg_gridex_customer_contracts_auto_renew_guard') THEN
    CREATE TRIGGER trg_gridex_customer_contracts_auto_renew_guard BEFORE INSERT OR UPDATE ON public.customer_contracts
      FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_contracts_auto_renew_guard();
  END IF;
END $g$;
ALTER TABLE public.customer_contracts ENABLE ALWAYS TRIGGER trg_gridex_customer_contracts_auto_renew_guard;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true) IS NOT NULL AS jwt, set_config('request.jwt.claim.role','service_role',true) IS NOT NULL AS role \gset
INSERT INTO public.integration_api_clients(id, company_id, name, key_prefix, secret_hash, status) VALUES ('00000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000001','Partner','pk_test','x','active');
INSERT INTO public.contract_products(id, company_id, name, product_code, product_category) VALUES
  ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000000001','Rörligt A','RA','electricity'),
  ('00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-000000000002','Rörligt B','RB','electricity');
INSERT INTO public.contract_product_versions(id, contract_product_id, version_number, customer_type, contract_type, energy_direction, binding_months, notice_months, automatic_renewal, pricing_model, commercial_snapshot, content_sha256) VALUES
  ('00000000-0000-4000-8000-0000000000a2','00000000-0000-4000-8000-0000000000a1',1,'private','fixed','consumption',0,1,true,'fixed','{"automatic_renewal":true,"automatic_renewal_term_months":12}',repeat('a',64)),
  ('00000000-0000-4000-8000-0000000000a3','00000000-0000-4000-8000-0000000000a1',2,'private','fixed','consumption',24,1,true,'fixed','{"automatic_renewal":true,"automatic_renewal_term_months":12}',repeat('b',64)),
  ('00000000-0000-4000-8000-0000000000a4','00000000-0000-4000-8000-0000000000a1',3,'private','fixed','consumption',0,1,false,'fixed','{"automatic_renewal":false}',repeat('c',64)),
  ('00000000-0000-4000-8000-0000000000a5','00000000-0000-4000-8000-0000000000a1',4,'private','fixed','consumption',0,1,true,'fixed','{"automatic_renewal":true}',repeat('d',64)),
  ('00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-0000000000b1',1,'private','fixed','consumption',12,1,true,'fixed','{"automatic_renewal_term_months":12}',repeat('e',64));
CREATE TEMP TABLE selected_offer(version_id uuid, product_id uuid) ON COMMIT DROP;
INSERT INTO selected_offer VALUES (NULL, NULL);
CREATE OR REPLACE FUNCTION public.gridex_resolve_partner_api_offer_v1(p_company_id uuid, p_offer_reference text, p_customer_type text DEFAULT NULL::text) RETURNS jsonb
LANGUAGE sql AS $f$ SELECT jsonb_build_object('energy_direction','consumption','publication_version_id','00000000-0000-4000-8000-0000000000c3',
  'contract_product_version_id',version_id,'contract_product_id',product_id,'contract_type','fixed') FROM selected_offer $f$;
CREATE TEMP TABLE results(name text, ok boolean) ON COMMIT DROP;
DO $t$
DECLARE r jsonb; c record; base jsonb := jsonb_build_object(
  'offer_reference','OFF-1',
  'customer', jsonb_build_object('type','private','first_name','A','last_name','B','email','a@example.invalid'),
  'site', jsonb_build_object('electricity_type','consumption','street','Gatan 1','postal_code','11111','city','Stad'));
BEGIN
  -- auto-renew, 0 months binding
  UPDATE selected_offer SET version_id='00000000-0000-4000-8000-0000000000a2', product_id='00000000-0000-4000-8000-0000000000a1';
  r := public.gridex_create_partner_contract_v1('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000009',
    jsonb_set(jsonb_set(base,'{external_customer_id}','"ext-1"'),'{customer,identity_number}','"198001011231"'));
  SELECT * INTO c FROM public.customer_contracts WHERE customer_contract_reference = r->>'contract_reference';
  INSERT INTO results VALUES ('1 auto-renew 0 binding stores term 12', c.auto_renew_enabled AND c.auto_renew_term_months = 12 AND c.binding_months = 0);
  -- auto-renew with binding
  UPDATE selected_offer SET version_id='00000000-0000-4000-8000-0000000000a3';
  r := public.gridex_create_partner_contract_v1('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000009',
    jsonb_set(jsonb_set(base,'{external_customer_id}','"ext-2"'),'{customer,identity_number}','"198001011232"'));
  SELECT * INTO c FROM public.customer_contracts WHERE customer_contract_reference = r->>'contract_reference';
  INSERT INTO results VALUES ('2 auto-renew with binding stores explicit term', c.auto_renew_term_months = 12 AND c.binding_months = 24);
  -- non-renewing
  UPDATE selected_offer SET version_id='00000000-0000-4000-8000-0000000000a4';
  r := public.gridex_create_partner_contract_v1('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000009',
    jsonb_set(jsonb_set(base,'{external_customer_id}','"ext-3"'),'{customer,identity_number}','"198001011233"'));
  SELECT * INTO c FROM public.customer_contracts WHERE customer_contract_reference = r->>'contract_reference';
  INSERT INTO results VALUES ('3 non-renewing stores no term', NOT c.auto_renew_enabled AND c.auto_renew_term_months IS NULL);
  -- auto-renew, 0 binding, no term
  UPDATE selected_offer SET version_id='00000000-0000-4000-8000-0000000000a5';
  BEGIN
    PERFORM public.gridex_create_partner_contract_v1('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000009',
      jsonb_set(jsonb_set(base,'{external_customer_id}','"ext-4"'),'{customer,identity_number}','"198001011234"'));
    INSERT INTO results VALUES ('4 renewing without term refused', false);
    INSERT INTO results VALUES ('5 refusal leaves no customer', false);
  EXCEPTION WHEN others THEN
    INSERT INTO results VALUES ('4 renewing without term refused', SQLERRM = 'partner_api_offer_renewal_term_missing' AND SQLSTATE = '22023');
    INSERT INTO results VALUES ('5 refusal leaves no customer', NOT EXISTS (SELECT FROM public.customers WHERE external_customer_id = 'ext-4'));
  END;
  -- foreign-company version
  UPDATE selected_offer SET version_id='00000000-0000-4000-8000-0000000000b2', product_id='00000000-0000-4000-8000-0000000000b1';
  BEGIN
    PERFORM public.gridex_create_partner_contract_v1('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000009',
      jsonb_set(jsonb_set(base,'{external_customer_id}','"ext-5"'),'{customer,identity_number}','"198001011235"'));
    INSERT INTO results VALUES ('6 foreign version denied', false);
    INSERT INTO results VALUES ('7 denial leaves no customer', false);
  EXCEPTION WHEN others THEN
    INSERT INTO results VALUES ('6 foreign version denied', SQLERRM = 'partner_api_offer_not_found' AND SQLSTATE = 'P0002');
    INSERT INTO results VALUES ('7 denial leaves no customer', NOT EXISTS (SELECT FROM public.customers WHERE external_customer_id = 'ext-5'));
  END;
END $t$;
SELECT ok(coalesce(r.ok,false), r.name) FROM results r ORDER BY r.name;
SELECT is((SELECT count(*)::int FROM results), 7, 'all seven cases ran');
select * from finish();
rollback;
