BEGIN;
-- A private native calculation for the existing TEST fixed-rate plus monthly-fee case.
CREATE FUNCTION gridex_invoice_groups.project_test_replacement_money_v1(p_basis jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
SET search_path TO pg_catalog
AS $projection$
DECLARE
  member jsonb;
  price jsonb;
  base jsonb;
  fee jsonb;
  pricing_rows jsonb:='[]';
  normalized_rows jsonb;
  sites jsonb;
  totals jsonb;
  base_vat_rate numeric;
  member_quantity numeric;
  unit_price numeric;
  fee_amount numeric;
  numeric_text constant text:='^[0-9]+(\.[0-9]+)?$';
BEGIN
  IF p_basis->>'schema' IS DISTINCT FROM 'gridex_test_replacement_group_basis_v1'
    OR p_basis->>'environment' IS DISTINCT FROM 'test' OR p_basis->>'currency' IS DISTINCT FROM 'SEK'
    OR jsonb_typeof(p_basis->'members') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'replacement_group_test_pricing_unavailable' USING ERRCODE='23514';
  END IF;
  FOR member IN SELECT value FROM jsonb_array_elements(p_basis->'members') LOOP
    price:=member->'pricingSnapshot';
    IF price->>'pricing_model' IS DISTINCT FROM 'fixed'
      OR jsonb_typeof(price->'base_price_components_snapshot') IS DISTINCT FROM 'array'
      OR jsonb_typeof(price->'price_components_snapshot') IS DISTINCT FROM 'array'
      OR coalesce(price->>'vat_rate','') !~ numeric_text OR coalesce(member->>'quantityKwh','') !~ numeric_text THEN
      RAISE EXCEPTION 'replacement_group_test_pricing_unavailable' USING ERRCODE='23514';
    END IF;
    IF jsonb_array_length(price->'base_price_components_snapshot')<>1 OR
      jsonb_array_length(price->'price_components_snapshot')>1 THEN
      RAISE EXCEPTION 'replacement_group_test_pricing_unavailable' USING ERRCODE='23514';
    END IF;
    base:=price#>'{base_price_components_snapshot,0}';
    base_vat_rate:=(price->>'vat_rate')::numeric;
    member_quantity:=(member->>'quantityKwh')::numeric;
    IF base_vat_rate NOT BETWEEN 0 AND 1 OR member_quantity<=0
      OR base->>'source_type' IS DISTINCT FROM 'fixed'
      OR (base->>'weight_percent')::numeric IS DISTINCT FROM 100::numeric
      OR base->>'price_area' IS DISTINCT FROM member->>'priceArea'
      OR coalesce(base->>'fixed_price_sek_per_kwh','') !~ numeric_text
      OR coalesce(base->>'selected','true')<>'true' OR coalesce(base->>'eligible','true')<>'true'
      OR coalesce(base->>'calculation_inclusion',base->>'calculationInclusion','included')<>'included'
      OR nullif(btrim(base->>'label'),'') IS NULL THEN
      RAISE EXCEPTION 'replacement_group_test_pricing_unavailable' USING ERRCODE='23514';
    END IF;
    unit_price:=(base->>'fixed_price_sek_per_kwh')::numeric;
    pricing_rows:=pricing_rows||jsonb_build_array(jsonb_build_object(
      'underlayId',member->'underlayId','ordinal',1,'description',base->>'label','quantity',trim_scale(member_quantity)::text,
      'unit','kWh','unitPrice',trim_scale(unit_price)::text,'rate',trim_scale(base_vat_rate),'netMinor',round(member_quantity*unit_price*100)
    ));
    fee:=price#>'{price_components_snapshot,0}';
    IF fee IS NOT NULL THEN
      IF fee->>'component_type' IS DISTINCT FROM 'fee' OR fee->>'calculation_type' IS DISTINCT FROM 'fixed_monthly'
        OR fee->>'unit' IS DISTINCT FROM 'sek_month' OR nullif(btrim(fee->>'name'),'') IS NULL
        OR coalesce(fee->>'amount','') !~ numeric_text
        OR coalesce(fee->>'lifecycle',fee#>>'{metadata,lifecycle}','recurring') NOT IN ('recurring','per_invoice')
        OR coalesce(fee->>'calculation_inclusion',fee->>'calculationInclusion','included')<>'included'
        OR coalesce(fee->>'periodization_mode',fee->>'periodizationMode',fee#>>'{metadata,periodization_mode}','none') NOT IN ('none','full_month')
        OR coalesce(fee->>'vat_applicable',fee->>'vatApplicable','true') NOT IN ('true','false')
        OR coalesce(fee->>'selected','true')<>'true' OR coalesce(fee->>'eligible','true')<>'true' THEN
        RAISE EXCEPTION 'replacement_group_test_pricing_unavailable' USING ERRCODE='23514';
      END IF;
      fee_amount:=(fee->>'amount')::numeric;
      pricing_rows:=pricing_rows||jsonb_build_array(jsonb_build_object(
        'underlayId',member->'underlayId','ordinal',2,'description',fee->>'name','quantity','1',
        'unit','sek_month','unitPrice',trim_scale(fee_amount)::text,
        'rate',CASE WHEN coalesce(fee->>'vat_applicable',fee->>'vatApplicable','true')='false' THEN 0 ELSE trim_scale(base_vat_rate) END,
        'netMinor',round(fee_amount*100)
      ));
    END IF;
  END LOOP;

  WITH amounts AS (
    SELECT p.*, sum("netMinor") OVER (PARTITION BY rate ORDER BY "underlayId",ordinal
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cumulative
    FROM jsonb_to_recordset(pricing_rows) AS p("underlayId" uuid,ordinal int,description text,quantity text,
      unit text,"unitPrice" text,rate numeric,"netMinor" numeric)
  ), assigned AS (
    SELECT a.*,round(rate*cumulative)-round(rate*(cumulative-"netMinor")) AS tax_minor FROM amounts a
  ), by_underlay AS (
    SELECT "underlayId",sum("netMinor") AS net, sum(tax_minor) AS tax,
      jsonb_agg(jsonb_build_object('description',description,'quantity',quantity,'unit',unit,
        'unitPriceExVat',"unitPrice",'vatRate',rate::text,'amountExVat',round("netMinor"/100,2)::text,
        'vatAmount',round(tax_minor/100,2)::text,'amountIncVat',round(("netMinor"+tax_minor)/100,2)::text
      ) ORDER BY ordinal) AS lines
    FROM assigned GROUP BY "underlayId"
  )
  SELECT
    jsonb_agg((m.value-'pricingSnapshot')||jsonb_build_object('amountExVat',round(t.net/100,2)::text,
       'vatAmount',round(t.tax/100,2)::text,'amountIncVat',round((t.net+t.tax)/100,2)::text,'pricing',t.lines)
       ORDER BY t."underlayId"),
    jsonb_build_object('currency','SEK','totalKwh',trim_scale(sum((m.value->>'quantityKwh')::numeric))::text,
      'amountExVat',round(sum(t.net)/100,2)::text,'vatAmount',round(sum(t.tax)/100,2)::text,
      'amountIncVat',round(sum(t.net+t.tax)/100,2)::text)
  INTO sites,totals
  FROM jsonb_array_elements(p_basis->'members') m
  JOIN by_underlay t ON t."underlayId"=(m.value->>'underlayId')::uuid;
  IF jsonb_array_length(sites) IS DISTINCT FROM jsonb_array_length(p_basis->'members')
    OR coalesce(jsonb_array_length(sites),0)<2 THEN
    RAISE EXCEPTION 'replacement_group_test_members_unavailable' USING ERRCODE='23514';
  END IF;
  RETURN totals||jsonb_build_object('rule','invoice_decimal_v1','members',sites);
END;
$projection$;

CREATE FUNCTION gridex_invoice_groups.preview_test_replacement_calculation_v1(p_company uuid,p_actor uuid,p_credit uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog SET timezone='UTC'
AS $preview$
DECLARE
  envelope jsonb;
  calculation jsonb;
BEGIN
  envelope:=gridex_invoice_groups.read_test_replacement_group_v1(p_company,p_actor,p_credit);
  calculation:=jsonb_build_object('schema','gridex_test_replacement_calculation_v1',
    'basisSha256',envelope->'basisSha256','creditId',p_credit,'companyId',p_company,
    'amounts',gridex_invoice_groups.project_test_replacement_money_v1(envelope->'basis'));
  RETURN jsonb_build_object('calculation',calculation,'calculationSha256',encode(sha256(convert_to(calculation::text,'UTF8')),'hex'));
END;
$preview$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.project_test_replacement_money_v1(jsonb),
  gridex_invoice_groups.preview_test_replacement_calculation_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE gridex_invoice_groups.test_replacement_issues (
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  original_invoice_id uuid NOT NULL,
  credit_id uuid NOT NULL UNIQUE REFERENCES gridex_invoice_groups.full_credit_test_issues(id),
  finance_decision_id uuid NOT NULL UNIQUE REFERENCES gridex_invoice_groups.full_credit_finance_decisions(id),
  environment text NOT NULL CHECK (environment='test'),
  replacement_number text NOT NULL,
  series_key text NOT NULL,
  issued_by uuid NOT NULL,
  issued_at timestamptz NOT NULL,
  basis_sha256 text NOT NULL CHECK (basis_sha256 ~ '^[a-f0-9]{64}$'),
  calculation jsonb NOT NULL,
  calculation_sha256 text NOT NULL CHECK (calculation_sha256=encode(sha256(convert_to(calculation::text,'UTF8')),'hex')),
  body bytea NOT NULL,
  body_sha256 text NOT NULL CHECK (body_sha256=encode(sha256(body),'hex')),
  PRIMARY KEY (company_id,original_invoice_id),
  UNIQUE (company_id,replacement_number),
  FOREIGN KEY (company_id,original_invoice_id) REFERENCES gridex_invoice_groups.customer_documents(company_id,invoice_id)
);
ALTER TABLE gridex_invoice_groups.test_replacement_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.test_replacement_issues FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_invoice_groups.deny_test_replacement_issue_mutation_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog AS $immutable$
BEGIN
  RAISE EXCEPTION 'replacement_group_test_issue_immutable' USING ERRCODE='55000';
END;
$immutable$;
CREATE TRIGGER test_replacement_no_update_delete
  BEFORE UPDATE OR DELETE ON gridex_invoice_groups.test_replacement_issues
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.deny_test_replacement_issue_mutation_v1();
CREATE TRIGGER test_replacement_no_truncate
  BEFORE TRUNCATE ON gridex_invoice_groups.test_replacement_issues
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.deny_test_replacement_issue_mutation_v1();

-- Existing credit issuance already takes the shared invoice-number lock before
-- INSERT. The trigger participates in the same lock and checks the new archive.
CREATE FUNCTION gridex_invoice_groups.fence_test_credit_replacement_number_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog AS $fence$
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended(NEW.company_id::text||':issued-invoice-number:'||NEW.credit_number,0)) THEN
    RAISE EXCEPTION 'invoice_group_number_busy' USING ERRCODE='55P03';
  END IF;
  IF EXISTS(SELECT FROM gridex_invoice_groups.test_replacement_issues r
    WHERE (r.company_id,r.replacement_number)=(NEW.company_id,NEW.credit_number)) THEN
    RAISE EXCEPTION 'invoice_group_number_collision' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END;
$fence$;
CREATE TRIGGER protect_replacement_number_from_credit
  BEFORE INSERT ON gridex_invoice_groups.full_credit_test_issues
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.fence_test_credit_replacement_number_v1();
REVOKE ALL ON FUNCTION gridex_invoice_groups.deny_test_replacement_issue_mutation_v1(),
  gridex_invoice_groups.fence_test_credit_replacement_number_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_invoice_groups.issue_test_replacement_group_v1(
  p_company uuid,p_actor uuid,p_credit uuid,p_finance_decision uuid,p_basis_sha256 text,p_calculation_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog SET timezone='UTC' SET lock_timeout='750ms'
AS $issue$
DECLARE
  credit gridex_invoice_groups.full_credit_test_issues%ROWTYPE;
  intent gridex_invoice_groups.full_credit_review_intents%ROWTYPE;
  finance gridex_invoice_groups.full_credit_finance_decisions%ROWTYPE;
  document gridex_invoice_groups.customer_documents%ROWTYPE;
  receipt gridex_invoice_groups.test_replacement_issues%ROWTYPE;
  preview jsonb;
  calculation jsonb;
  series text;
  allocated_number text;
  issued_time timestamptz:=transaction_timestamp();
  replacement_id uuid:=gen_random_uuid();
  frozen bytea;
  existing boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR
    public.gridex_actor_has_company_permission(p_actor,p_company,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'replacement_group_test_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_credit IS NULL OR p_finance_decision IS NULL OR coalesce(p_basis_sha256,'') !~ '^[0-9a-f]{64}$'
    OR coalesce(p_calculation_sha256,'') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'replacement_group_test_input_invalid' USING ERRCODE='22023';
  END IF;
  SELECT * INTO credit FROM gridex_invoice_groups.full_credit_test_issues c
    WHERE (c.company_id,c.id,c.environment,c.finance_decision_id)=(p_company,p_credit,'test',p_finance_decision);
  IF NOT FOUND OR credit.body_sha256 IS DISTINCT FROM encode(sha256(credit.body),'hex') THEN
    RAISE EXCEPTION 'replacement_group_test_credit_unavailable' USING ERRCODE='23514';
  END IF;

  -- Match the private corrected-source owner and group preview lock order.
  PERFORM gridex_bilateral_prodat.lock_supply_v1();
  PERFORM gridex_regulated_supply.lock_graph_v1();
  PERFORM FROM gridex_invoice_groups.drafts g
    WHERE (g.company_id,g.invoice_id,g.environment,g.provider)=(p_company,credit.original_invoice_id,'test','file_export') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'replacement_group_test_credit_unavailable' USING ERRCODE='23514'; END IF;
  PERFORM FROM public.companies c WHERE (c.id,c.billing_provider_environment,c.invoice_export_target_system)=
    (p_company,'test','file_export') AND c.is_active AND NOT c.is_paused AND c.status IN ('active','onboarding') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'replacement_group_test_forbidden' USING ERRCODE='42501'; END IF;
  SELECT * INTO intent FROM gridex_invoice_groups.full_credit_review_intents r
    WHERE (r.company_id,r.id,r.original_invoice_id,r.environment)=(p_company,credit.intent_id,credit.original_invoice_id,'test');
  IF NOT FOUND THEN RAISE EXCEPTION 'replacement_group_test_credit_unavailable' USING ERRCODE='23514'; END IF;
  SELECT * INTO finance FROM gridex_invoice_groups.full_credit_finance_decisions f
    WHERE (f.company_id,f.id,f.intent_id,f.original_invoice_id,f.environment,f.outcome)=
      (p_company,p_finance_decision,intent.id,credit.original_invoice_id,'test','approved');
  IF NOT FOUND OR (finance.intent_sha256,finance.original_review_hash,finance.original_document_sha256,finance.original_calculation_sha256)
    IS DISTINCT FROM (credit.intent_sha256,intent.original_review_hash,intent.original_document_sha256,intent.original_calculation_sha256)
    OR finance.intent_sha256 IS DISTINCT FROM gridex_invoice_groups.full_credit_intent_sha256_v1(intent) THEN
    RAISE EXCEPTION 'replacement_group_test_finance_decision_unavailable' USING ERRCODE='23514';
  END IF;
  document:=gridex_invoice_groups.verified_neutral_file_source(p_company,credit.original_invoice_id,intent.original_review_hash);
  IF document.body_sha256 IS DISTINCT FROM intent.original_document_sha256 THEN
    RAISE EXCEPTION 'replacement_group_test_original_unavailable' USING ERRCODE='23514';
  END IF;
  SELECT * INTO receipt FROM gridex_invoice_groups.test_replacement_issues r
    WHERE (r.company_id,r.original_invoice_id)=(p_company,credit.original_invoice_id);
  existing:=FOUND;
  IF existing THEN
    IF (receipt.credit_id,receipt.finance_decision_id,receipt.issued_by,receipt.basis_sha256,receipt.calculation_sha256)
      IS DISTINCT FROM (p_credit,p_finance_decision,p_actor,p_basis_sha256,p_calculation_sha256)
      OR receipt.body_sha256 IS DISTINCT FROM encode(sha256(receipt.body),'hex') THEN
      RAISE EXCEPTION 'replacement_group_test_issue_conflict' USING ERRCODE='23505';
    END IF;
  ELSE
    -- Recompute before any reservation. No supplied money or arbitrary digest is trusted.
    preview:=gridex_invoice_groups.preview_test_replacement_calculation_v1(p_company,p_actor,p_credit);
    calculation:=preview->'calculation';
    IF (calculation->>'basisSha256',preview->>'calculationSha256') IS DISTINCT FROM (p_basis_sha256,p_calculation_sha256) THEN
      RAISE EXCEPTION 'replacement_group_test_calculation_changed' USING ERRCODE='40001';
    END IF;
    series:=gridex_invoice_groups.qualified_internal_series(p_company,'test');
    PERFORM FROM public.company_number_sequences n WHERE (n.company_id,n.sequence_key)=(p_company,series)
      AND n.metadata#>>'{invoice_issuer,company_id}'=p_company::text
      AND n.metadata#>>'{invoice_issuer,environment}'='test' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_issue_issuer_required' USING ERRCODE='23514'; END IF;
    allocated_number:=public.gridex_next_document_number(p_company,series,NULL);
    IF NOT pg_try_advisory_xact_lock(hashtextextended(p_company::text||':issued-invoice-number:'||allocated_number,0)) THEN
      RAISE EXCEPTION 'invoice_group_number_busy' USING ERRCODE='55P03';
    END IF;
    IF EXISTS(SELECT FROM public.customer_invoices i WHERE (i.company_id,i.invoice_number)=(p_company,allocated_number))
      OR EXISTS(SELECT FROM gridex_invoice_groups.issue_outcomes o WHERE (o.company_id,o.number)=(p_company,allocated_number))
      OR EXISTS(SELECT FROM gridex_invoice_groups.full_credit_test_issues c WHERE (c.company_id,c.credit_number)=(p_company,allocated_number))
      OR EXISTS(SELECT FROM gridex_invoice_groups.test_replacement_issues r WHERE (r.company_id,r.replacement_number)=(p_company,allocated_number)) THEN
      RAISE EXCEPTION 'invoice_group_number_collision' USING ERRCODE='23505';
    END IF;
    frozen:=convert_to(jsonb_build_object('format','gridex_internal_test_replacement_invoice_v1','environment','test',
      'replacementId',replacement_id,'replacementNumber',allocated_number,'issuedDate',(issued_time AT TIME ZONE 'Europe/Stockholm')::date,
      'creditId',p_credit,'creditNumber',credit.credit_number,'creditSha256',credit.body_sha256,
      'originalInvoiceId',credit.original_invoice_id,'originalInvoiceNumber',convert_from(document.body,'UTF8')::jsonb->'invoiceNumber',
      'originalDocumentSha256',document.body_sha256,'financeDecisionId',finance.id,
      'basisSha256',p_basis_sha256,'calculationSha256',p_calculation_sha256,'amounts',calculation->'amounts')::text,'UTF8');
    INSERT INTO gridex_invoice_groups.test_replacement_issues(
       id,company_id,original_invoice_id,credit_id,finance_decision_id,environment,replacement_number,series_key,
       issued_by,issued_at,basis_sha256,calculation,calculation_sha256,body,body_sha256
    ) VALUES(replacement_id,p_company,credit.original_invoice_id,p_credit,finance.id,'test',allocated_number,series,p_actor,
       issued_time,p_basis_sha256,calculation,p_calculation_sha256,frozen,encode(sha256(frozen),'hex'))
    RETURNING * INTO receipt;
    INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
    VALUES(p_company,p_actor,'invoice_group_test_replacement',receipt.id::text,'invoice_group_test_replacement_issued',
      jsonb_build_object('creditId',p_credit,'originalInvoiceId',credit.original_invoice_id,'financeDecisionId',finance.id,
        'basisSha256',p_basis_sha256,'calculationSha256',p_calculation_sha256,'bodySha256',receipt.body_sha256,'environment','test'));
  END IF;
  RETURN jsonb_build_object('status','internal_test_replacement_issued','environment','test','replacementId',receipt.id,
    'replacementNumber',receipt.replacement_number,'bodySha256',receipt.body_sha256,
    'calculationSha256',receipt.calculation_sha256,'existing',existing);
EXCEPTION WHEN lock_not_available THEN
  IF SQLERRM='invoice_group_number_busy' THEN RAISE; END IF;
  RAISE EXCEPTION 'replacement_group_test_busy' USING ERRCODE='55P03';
END;
$issue$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.issue_test_replacement_group_v1(uuid,uuid,uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
DO $preflight$
BEGIN
  IF encode(sha256(convert_to((SELECT prosrc FROM pg_proc WHERE oid='gridex_invoice_groups.fence_number()'::regprocedure),'UTF8')),'hex')
    IS DISTINCT FROM '65e3ebecc0af62fb7e2110fe0672c25a049e57ee727f8337003372840bc8172a' THEN RAISE EXCEPTION 'replacement_number_fence_predecessor_changed'; END IF;
END;
$preflight$;
CREATE OR REPLACE FUNCTION gridex_invoice_groups.fence_number() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF NEW.invoice_number IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.company_id=OLD.company_id AND NEW.invoice_number IS NOT DISTINCT FROM OLD.invoice_number THEN
    RETURN NEW;
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended(NEW.company_id::text || ':issued-invoice-number:' || NEW.invoice_number,0)) THEN
    RAISE EXCEPTION 'invoice_group_number_busy' USING ERRCODE='55P03';
  END IF;
  IF EXISTS(SELECT FROM gridex_invoice_groups.issue_outcomes o WHERE o.company_id=NEW.company_id
      AND o.number=NEW.invoice_number AND o.invoice_id<>NEW.id)
    OR EXISTS(SELECT FROM gridex_invoice_groups.full_credit_test_issues c
      WHERE (c.company_id,c.credit_number)=(NEW.company_id,NEW.invoice_number))
    OR EXISTS(SELECT FROM gridex_invoice_groups.test_replacement_issues r
      WHERE (r.company_id,r.replacement_number)=(NEW.company_id,NEW.invoice_number)) THEN
    RAISE EXCEPTION 'invoice_group_number_collision' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END
$$;
COMMIT;
