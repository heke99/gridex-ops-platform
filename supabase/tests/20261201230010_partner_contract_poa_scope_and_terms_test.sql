-- OPS-1811-25 / OPS-1811B-18: gridex_create_partner_contract_v1 stores the POA scope of the transaction
-- type and the terms of the selected product version. Rolled back. Triggers/FKs are disabled with
-- session_replication_role=replica (and the ALWAYS e035 capture triggers) to isolate the RPC's own values;
-- the offer resolver is replaced inside the transaction with a fixed synthetic offer.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);
SET LOCAL session_replication_role = replica;
ALTER TABLE public.customer_sites DISABLE TRIGGER e035_process_after_write;
ALTER TABLE public.customer_contracts DISABLE TRIGGER e035_process_after_write;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true) IS NOT NULL AS jwt, set_config('request.jwt.claim.role','service_role',true) IS NOT NULL AS role \gset
INSERT INTO public.integration_api_clients(id, company_id, name, key_prefix, secret_hash, status) VALUES ('00000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000001','Partner','pk_test','x','active');
INSERT INTO public.contract_products(id, company_id, name, product_code, product_category) VALUES ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000000001','Fast 24','F24','electricity');
INSERT INTO public.contract_product_versions(id, contract_product_id, version_number, customer_type, contract_type, energy_direction, binding_months, notice_months, automatic_renewal, pricing_model, content_sha256)
VALUES ('00000000-0000-4000-8000-0000000000a2','00000000-0000-4000-8000-0000000000a1',1,'private','fixed','consumption',24,3,true,'fixed',repeat('a',64));
CREATE OR REPLACE FUNCTION public.gridex_resolve_partner_api_offer_v1(p_company_id uuid, p_offer_reference text, p_customer_type text DEFAULT NULL::text) RETURNS jsonb
LANGUAGE sql AS $f$ SELECT jsonb_build_object('energy_direction','consumption','publication_version_id','00000000-0000-4000-8000-0000000000a3',
  'contract_product_version_id','00000000-0000-4000-8000-0000000000a2','contract_product_id','00000000-0000-4000-8000-0000000000a1','contract_type','fixed') $f$;
CREATE TEMP TABLE results(name text, ok boolean) ON COMMIT DROP;
DO $t$
DECLARE r jsonb; c record; p record; base jsonb := jsonb_build_object(
  'offer_reference','OFF-1','external_customer_id','ext-1',
  'customer', jsonb_build_object('type','private','first_name','A','last_name','B','identity_number','198001011234','email','a@example.invalid','invoice_address','Gatan 1','zip_code','11111','city','Stad'),
  'site', jsonb_build_object('electricity_type','consumption','street','Gatan 1','postal_code','11111','city','Stad'));
BEGIN
  r := public.gridex_create_partner_contract_v1('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000009',
    base || jsonb_build_object('power_of_attorney', jsonb_build_object('accepted',true,'transaction_type','MOVE_OUT','poa_type','web','signer_name','A B','evidence_reference','sha256:x')));
  SELECT * INTO c FROM public.customer_contracts WHERE customer_contract_reference = r->>'contract_reference';
  SELECT * INTO p FROM public.powers_of_attorney WHERE customer_contract_id = c.id;
  INSERT INTO results VALUES ('25: MOVE_OUT poa scope is move_out', p.scope = 'move_out');
  INSERT INTO results VALUES ('25: MOVE_OUT evidence transaction_type kept', p.evidence_payload->>'transaction_type' = 'MOVE_OUT');
  INSERT INTO results VALUES ('B18: binding_months from version', c.binding_months = 24);
  INSERT INTO results VALUES ('B18: notice_months from version', c.notice_months = 3);
  INSERT INTO results VALUES ('B18: auto_renew from version', c.auto_renew_enabled = true);
  r := public.gridex_create_partner_contract_v1('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000009',
    jsonb_set(jsonb_set(base,'{external_customer_id}','"ext-2"'),'{customer,identity_number}','"199001011234"') || jsonb_build_object('power_of_attorney', jsonb_build_object('accepted',true,'transaction_type','SWITCH','poa_type','web','signer_name','A B')));
  SELECT p2.* INTO p FROM public.powers_of_attorney p2 JOIN public.customer_contracts c2 ON c2.id=p2.customer_contract_id WHERE c2.customer_contract_reference = r->>'contract_reference';
  INSERT INTO results VALUES ('25: SWITCH poa scope stays supplier_switch', p.scope = 'supplier_switch');
  BEGIN
    PERFORM public.gridex_create_partner_contract_v1('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000009',
      jsonb_set(jsonb_set(base,'{external_customer_id}','"ext-3"'),'{customer,identity_number}','"197001011234"') || jsonb_build_object('power_of_attorney', jsonb_build_object('accepted',true,'transaction_type','TAKEOVER')));
    INSERT INTO results VALUES ('25: unknown transaction type refused', false);
  EXCEPTION WHEN others THEN
    INSERT INTO results VALUES ('25: unknown transaction type refused', SQLERRM = 'partner_api_poa_transaction_type_invalid'
      AND NOT EXISTS (SELECT FROM public.customers WHERE external_customer_id = 'ext-3'));
  END;
END $t$;
SELECT ok(coalesce(r.ok,false), r.name) FROM results r ORDER BY r.name;
select * from finish();
rollback;
