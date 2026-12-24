-- NY.65, NY.67, PF.01–06, PF.17–19. Internal documents only.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';
CREATE TABLE gridex_production_settings.self_billing_documents (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 statement_id uuid NOT NULL,
 sequence_number bigint NOT NULL CHECK (sequence_number>0),
 number text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('invoice','adjustment','credit')),
 original_number text,
 issued_on date NOT NULL,
 document jsonb NOT NULL,
 agreement jsonb NOT NULL,
 -- NULL means the accounting year has not been established. No purge is authorized.
 retain_through date,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 created_by uuid NOT NULL,
 UNIQUE(company_id,number),
 UNIQUE(company_id,customer_id,id),
 UNIQUE(company_id,customer_id,number),
 UNIQUE(company_id,customer_id,sequence_number),
 UNIQUE(company_id,statement_id,kind),
 FOREIGN KEY (company_id,statement_id) REFERENCES gridex_production_settings.compensation_statements(company_id,id),
 FOREIGN KEY (customer_id,company_id) REFERENCES public.customers(id,company_id),
 FOREIGN KEY (company_id,customer_id,original_number) REFERENCES gridex_production_settings.self_billing_documents(company_id,customer_id,number),
 CHECK ((kind='invoice')=(original_number IS NULL))
);
ALTER TABLE gridex_production_settings.self_billing_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.self_billing_documents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.self_billing_documents FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER self_billing_documents_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.self_billing_documents
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER self_billing_documents_no_truncate BEFORE TRUNCATE ON gridex_production_settings.self_billing_documents
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES ('gridex_production_settings.self_billing_documents','tenant','Immutable internal supplier invoices for a single company and seller.',NULL,'migration:20270120400001')
 ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION gridex_production_settings.authorize_self_billing_document_v1(
 p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid,p_statement_id uuid,p_write boolean)
RETURNS void LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
 IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.read') IS NOT TRUE
  OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,CASE WHEN p_write THEN 'billing_underlay.write' ELSE 'billing_underlay.read' END) IS NOT TRUE THEN
  RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements s
  WHERE s.company_id=p_company_id AND s.customer_id=p_customer_id AND s.id=p_statement_id) THEN
  RAISE EXCEPTION 'self_billing_statement_not_found' USING ERRCODE='P0002';
 END IF;
 IF (public.gridex_protected_customer_access_v1(p_company_id,p_actor_user_id,p_customer_id,'invoice') IN ('none','allowed')) IS NOT TRUE THEN
  RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501';
 END IF;
END $$;

CREATE FUNCTION public.ediel_read_production_self_billing_v1(p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid,p_statement_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 PERFORM gridex_production_settings.authorize_self_billing_document_v1(p_company_id,p_actor_user_id,p_customer_id,p_statement_id,false);
 RETURN (SELECT coalesce(jsonb_agg(d.document ORDER BY d.sequence_number),'[]') FROM gridex_production_settings.self_billing_documents d
  WHERE d.company_id=p_company_id AND d.customer_id=p_customer_id AND d.statement_id=p_statement_id);
END $$;

-- Show the reversal and the corrected lines separately, including changes in
-- tax treatment or model boundaries. No new rounding of any monetary amount.
CREATE FUNCTION gridex_production_settings.self_billing_delta_v1(p_before jsonb,p_after jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $$
 WITH entries AS (
  SELECT x.kind,v.pos,v.item||jsonb_build_object('amountSekExVat',-(v.item->>'amountSekExVat')::numeric,
    'vatSek',-(v.item->>'vatSek')::numeric)||
    CASE WHEN x.kind='lines' THEN jsonb_build_object('kwh',trim_scale(-(v.item->>'kwh')::numeric)::text) ELSE '{}'::jsonb END item
   FROM (VALUES ('lines'),('fees'),('groups')) x(kind)
   CROSS JOIN LATERAL jsonb_array_elements(p_before->x.kind) WITH ORDINALITY v(item,pos)
 ), parts AS (
  SELECT x.kind,coalesce((SELECT jsonb_agg(e.item ORDER BY e.pos) FROM entries e WHERE e.kind=x.kind),'[]')||
   coalesce(p_after->x.kind,'[]') items FROM (VALUES ('lines'),('fees'),('groups')) x(kind)
 ), sums AS (
  SELECT kind,items,(SELECT sum((l->>'kwh')::numeric) FROM jsonb_array_elements(items) l) kwh,
   (SELECT coalesce(sum((l->>'amountSekExVat')::numeric*100),0)::bigint FROM jsonb_array_elements(items) l) net,
   (SELECT coalesce(sum((l->>'vatSek')::numeric*100),0)::bigint FROM jsonb_array_elements(items) l) vat
  FROM parts
 )
 SELECT jsonb_build_object('lines',energy.items,'fees',fee.items,'groups',g.items,
   'kwh',trim_scale(energy.kwh)::text,'amountOre',energy.net::text,'vatOre',energy.vat::text,
   'totalOre',(energy.net+energy.vat)::text,'feeOre',fee.net::text,'feeVatOre',fee.vat::text)
 FROM sums energy,sums fee,sums g WHERE energy.kind='lines' AND fee.kind='fees' AND g.kind='groups'
$$;

CREATE FUNCTION public.ediel_issue_production_self_billing_v1(
 p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid,p_statement_id uuid,p_electronic boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
DECLARE
 s gridex_production_settings.compensation_statements; prior gridex_production_settings.compensation_statements;
 previous gridex_production_settings.self_billing_documents;
 today date:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
 issued jsonb; deal jsonb; source jsonb; data jsonb; seller jsonb; buyer jsonb; point jsonb;
 document_id uuid; doc jsonb; original text; next_no bigint; serial text; operation text; operations text[];
 vat_numbers text[]; omitted boolean; cancellation boolean; retention date;
BEGIN
 PERFORM gridex_production_settings.authorize_self_billing_document_v1(p_company_id,p_actor_user_id,p_customer_id,p_statement_id,true);
 IF p_electronic IS NULL THEN RAISE EXCEPTION 'self_billing_electronic_choice_required'; END IF;
 -- Use the same lock order for terms, annual amounts and delivery as the writers.
 PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_customer_id,38));
 SELECT * INTO STRICT s FROM gridex_production_settings.compensation_statements x
  WHERE x.company_id=p_company_id AND x.customer_id=p_customer_id AND x.id=p_statement_id;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||s.metering_point_id,39));
 SELECT jsonb_agg(d.document ORDER BY d.sequence_number) INTO issued FROM gridex_production_settings.self_billing_documents d
  WHERE d.company_id=p_company_id AND d.customer_id=p_customer_id AND d.statement_id=p_statement_id;
 IF issued IS NOT NULL THEN
  IF (issued#>>'{0,electronic}')::boolean IS DISTINCT FROM p_electronic THEN RAISE EXCEPTION 'self_billing_electronic_choice_changed'; END IF;
  RETURN jsonb_build_object('replayed',true,'documents',issued);
 END IF;
 IF EXISTS (SELECT FROM gridex_production_settings.compensation_statements x WHERE x.company_id=p_company_id AND x.supersedes_id=s.id)
  THEN RAISE EXCEPTION 'self_billing_statement_stale'; END IF;
 deal:=gridex_production_settings.self_billing_agreement_v1(p_company_id,p_customer_id,today);
 IF deal IS NULL OR deal->>'companyId' IS DISTINCT FROM p_company_id::text OR deal->>'customerId' IS DISTINCT FROM p_customer_id::text
  OR nullif(btrim(deal->>'termsText'),'') IS NULL OR nullif(btrim(deal->>'approvalInstructions'),'') IS NULL
  OR coalesce(deal->>'approvalMethod','') NOT IN ('explicit','silent')
  OR (deal->>'approvalMethod'='silent' AND (deal->>'objectionFrom' IS DISTINCT FROM 'issuedOn' OR deal->>'objectionDays' IS NULL OR nullif(btrim(deal->>'objectionInstructions'),'') IS NULL))
 THEN RAISE EXCEPTION 'self_billing_agreement_required'; END IF;
 IF p_electronic AND deal->'electronicConsent' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'self_billing_electronic_consent_required'; END IF;
 SELECT b INTO source FROM gridex_production_settings.compensation_inputs_v1(p_company_id,s.period_month,s.supply_period_id) b;
 IF source IS DISTINCT FROM s.basis THEN RAISE EXCEPTION 'self_billing_statement_stale'; END IF;
 IF (source->>'isAgent')::boolean AND (
    (SELECT count(*) FROM public.tenant_counterparty_relations r WHERE r.company_id=p_company_id AND r.is_enabled
     AND r.environment='production' AND r.relation_type='ediel_transport_agent'
     AND r.valid_from<=clock_timestamp() AND (r.valid_to IS NULL OR r.valid_to>clock_timestamp()))<>1
    OR (gridex_production_settings.current_terms_v1(p_company_id,'production_contract',today)).mandate#>'{self_billing,included}' IS DISTINCT FROM 'true'::jsonb)
 THEN RAISE EXCEPTION 'self_billing_mandate_required'; END IF;

 -- The last issued version can be several corrections behind the current statement.
 SELECT d.* INTO previous FROM gridex_production_settings.self_billing_documents d
 JOIN gridex_production_settings.compensation_statements x ON x.company_id=d.company_id AND x.id=d.statement_id
 WHERE d.company_id=p_company_id AND d.customer_id=p_customer_id AND x.supply_period_id=s.supply_period_id AND x.period_month=s.period_month
 ORDER BY d.sequence_number DESC LIMIT 1;
 IF previous.kind IN ('invoice','adjustment') THEN
  SELECT * INTO STRICT prior FROM gridex_production_settings.compensation_statements x
   WHERE x.company_id=p_company_id AND x.customer_id=p_customer_id AND x.id=previous.statement_id;
  original:=coalesce(previous.original_number,previous.number);
 END IF;
 cancellation:=source->>'cancelled'='true';
 IF cancellation THEN
  IF prior.id IS NULL OR s.holds IS DISTINCT FROM jsonb_build_array(jsonb_build_object('code','cancelled','day',source->>'firstDay'))
   OR NOT EXISTS (SELECT FROM public.customer_supply_periods p
    JOIN gridex_received_sources.supply_object_effect_receipts e ON e.company_id=p.company_id
      AND e.source_message_id::text=p.metadata->>'startCancellationSource'
    WHERE p.company_id=p_company_id AND p.customer_id=p_customer_id AND p.id=s.supply_period_id AND p.status='cancelled'
     AND p.source_process='production_receipt_obligation' AND e.object_scope->>'objectId'=previous.document#>>'{point,facilityId}'
     AND e.effect_text::jsonb#>>'{plan,kind}'='cancel_receipt' AND e.effect_text::jsonb#>>'{plan,originalId}'=p.source_message_id::text)
  THEN RAISE EXCEPTION 'self_billing_cancellation_unconfirmed'; END IF;
  operations:=ARRAY['credit'];
 ELSE
  IF NOT s.invoiceable OR s.holds<>'[]' OR s.result->'invoiceable' IS DISTINCT FROM 'true'::jsonb
   OR jsonb_array_length(s.result->'lines')=0 OR (source->>'lastDay')::date>=today
  THEN RAISE EXCEPTION 'self_billing_statement_held'; END IF;
  -- A different facility can have crossed the limit after this statement.
  -- Recheck under the same customer lock as compensation writes.
  IF s.result->'lines' @> '[{"vatStatus":"exempt"}]' AND EXISTS (
   SELECT FROM gridex_production_settings.compensation_statements x
   WHERE x.company_id=p_company_id AND x.customer_id=p_customer_id
    AND left(x.period_month,4)::int BETWEEN left(s.period_month,4)::int-2 AND left(s.period_month,4)::int
    AND NOT x.holds @> '[{"code":"legacy_underlay_exists"}]'
    AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child
     WHERE child.company_id=p_company_id AND child.supersedes_id=x.id)
   GROUP BY left(x.period_month,4) HAVING sum(x.amount_ore)>12000000)
  THEN RAISE EXCEPTION 'self_billing_vat_limit_exceeded'; END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(s.result->'lines') l
   WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(source->'models') t
    WHERE t->>'id'=l->>'modelId' AND t->>'selfBillingTerms'=deal->>'termsText'))
  THEN RAISE EXCEPTION 'self_billing_agreement_terms_changed'; END IF;
  SELECT EXISTS (SELECT FROM jsonb_array_elements(prior.result->'lines') old_line
    CROSS JOIN jsonb_array_elements(s.result->'lines') new_line
    WHERE old_line->>'vatStatus'='exempt' AND new_line->>'vatStatus'='taxable'
     AND old_line->>'firstDay'<=new_line->>'lastDay' AND new_line->>'firstDay'<=old_line->>'lastDay')
   INTO omitted;
  operations:=CASE WHEN prior.id IS NULL THEN ARRAY['invoice'] WHEN omitted THEN ARRAY['credit','invoice'] ELSE ARRAY['adjustment'] END;
 END IF;

 IF NOT cancellation THEN
  SELECT array_agg(DISTINCT v->>'vatNumber') INTO vat_numbers FROM jsonb_array_elements(s.result->'lines') l
   CROSS JOIN LATERAL (
     SELECT t v FROM jsonb_array_elements(source->'vatStatuses') t WHERE t->>'validFrom'<=l->>'firstDay'
      ORDER BY t->>'validFrom' DESC,(t->>'sequence')::bigint DESC LIMIT 1
   ) status WHERE l->>'vatStatus'='taxable';
  IF s.result->'lines' @> '[{"vatStatus":"taxable"}]' AND (cardinality(vat_numbers) IS DISTINCT FROM 1 OR vat_numbers[1] IS NULL)
   THEN RAISE EXCEPTION 'self_billing_vat_number_required'; END IF;
  SELECT jsonb_build_object('name',coalesce(nullif(btrim(c.full_name),''),nullif(btrim(c.company_name),''),nullif(btrim(c.name),''),
    btrim(c.first_name)||' '||btrim(c.last_name)), 'street',c.billing_street,'postalCode',c.billing_postal_code,
    'city',c.billing_city,'country',c.billing_country,'vatNumber',vat_numbers[1]) INTO seller
    FROM public.customers c WHERE c.company_id=p_company_id AND c.id=p_customer_id AND c.anonymized_at IS NULL AND c.archived_at IS NULL FOR SHARE;
  SELECT jsonb_build_object('name',coalesce(nullif(btrim(c.legal_name),''),c.name),'street',concat_ws(' ',c.address_line_1,c.address_line_2),
    'postalCode',c.postal_code,'city',c.city,'country',c.country_code) INTO buyer FROM public.companies c
   WHERE c.id=p_company_id AND c.status='active' AND nullif(btrim(c.address_line_1),'') IS NOT NULL FOR SHARE;
  SELECT jsonb_build_object('facilityId',coalesce(m.ediel_metering_point_id,m.metering_point_id),'gridArea',m.grid_area_code,
    'priceArea',source->>'priceArea') INTO point FROM public.metering_points m
   WHERE m.company_id=p_company_id AND m.customer_id=p_customer_id AND m.id=s.metering_point_id
    AND coalesce(m.product_direction,m.measurement_type)='production' AND source->>'priceArea' IN ('SE1','SE2','SE3','SE4') FOR SHARE;
  IF seller IS NULL OR buyer IS NULL OR point IS NULL OR EXISTS (
   SELECT FROM jsonb_each_text(seller-'vatNumber') e WHERE nullif(btrim(e.value),'') IS NULL
   UNION ALL SELECT FROM jsonb_each_text(buyer) e WHERE nullif(btrim(e.value),'') IS NULL
   UNION ALL SELECT FROM jsonb_each_text(point) e WHERE nullif(btrim(e.value),'') IS NULL)
  THEN RAISE EXCEPTION 'self_billing_party_or_point_missing'; END IF;
 END IF;
 SELECT public.gridex_bookkeeping_retention_end_v1(today,f.fiscal_year_end) INTO retention FROM public.company_fiscal_year_ends f
  WHERE f.company_id=p_company_id AND f.fiscal_year_end>=today AND today>(f.fiscal_year_end-interval '1 year')::date;
 issued:='[]';
 FOREACH operation IN ARRAY operations LOOP
  UPDATE gridex_production_settings.self_billing_series se SET next_number=se.next_number+1
   WHERE se.company_id=p_company_id AND se.customer_id=p_customer_id AND se.prefix=deal->>'prefix'
   RETURNING se.next_number-1,se.prefix||'-'||(se.next_number-1)::text INTO STRICT next_no,serial;
  document_id:=gen_random_uuid();
  data:=gridex_production_settings.self_billing_delta_v1(CASE WHEN operation<>'invoice' THEN prior.result END,
    CASE WHEN operation<>'credit' THEN s.result END);
  doc:=data||jsonb_build_object('id',document_id,'companyId',p_company_id,'customerId',p_customer_id,'statementId',s.id,
    'supplyPeriodId',s.supply_period_id,'number',serial,'issuedOn',today,'kind',operation,
    'originalNumber',CASE WHEN operation<>'invoice' THEN original END,'electronic',p_electronic,
    'heading',CASE operation WHEN 'credit' THEN 'Kredit för elproduktion · självfakturering'
     WHEN 'adjustment' THEN 'Rättelse för elproduktion · självfakturering' ELSE 'Ersättning för elproduktion · självfakturering' END,
    'firstDay',CASE WHEN operation='credit' THEN prior.basis->>'firstDay' ELSE source->>'firstDay' END,
    'lastDay',CASE WHEN operation='credit' THEN prior.basis->>'lastDay' ELSE source->>'lastDay' END,
    'approvalMethod',deal->>'approvalMethod','approvalInstructions',deal->>'approvalInstructions',
    'objectionUntil',CASE WHEN deal->>'approvalMethod'='silent' THEN today+(deal->>'objectionDays')::int END,
    'objectionInstructions',deal->>'objectionInstructions',
    -- An adjustment can reverse taxable rows even when the new sale is exempt.
    -- Use the original seller's VAT number for that reversal only.
    'seller',CASE
     WHEN operation='credit' AND NOT data->'lines' @> '[{"vatStatus":"taxable"}]'
      THEN (previous.document->'seller')||jsonb_build_object('vatNumber',NULL)
     WHEN operation='credit' THEN previous.document->'seller'
     WHEN operation='adjustment' AND vat_numbers[1] IS NULL AND prior.result->'lines' @> '[{"vatStatus":"taxable"}]'
      THEN seller||jsonb_build_object('vatNumber',previous.document#>>'{seller,vatNumber}')
     ELSE seller END,
    'buyer',CASE WHEN operation='credit' THEN previous.document->'buyer' ELSE buyer END,
    'point',CASE WHEN operation='credit' THEN previous.document->'point' ELSE point END);
  INSERT INTO gridex_production_settings.self_billing_documents(id,company_id,customer_id,statement_id,sequence_number,number,
    kind,original_number,issued_on,document,agreement,retain_through,created_by)
   VALUES(document_id,p_company_id,p_customer_id,s.id,next_no,serial,operation,doc->>'originalNumber',today,doc,deal,retention,p_actor_user_id);
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
   VALUES(p_company_id,p_actor_user_id,'self_billing_document',document_id::text,'self_billing_document.created',
     jsonb_build_object('statementId',s.id,'kind',operation));
  issued:=issued||jsonb_build_array(doc);
 END LOOP;
 RETURN jsonb_build_object('replayed',false,'documents',issued);
END $$;

REVOKE ALL ON FUNCTION gridex_production_settings.authorize_self_billing_document_v1(uuid,uuid,uuid,uuid,boolean),
 gridex_production_settings.self_billing_delta_v1(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ediel_issue_production_self_billing_v1(uuid,uuid,uuid,uuid,boolean),
 public.ediel_read_production_self_billing_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_issue_production_self_billing_v1(uuid,uuid,uuid,uuid,boolean),
 public.ediel_read_production_self_billing_v1(uuid,uuid,uuid,uuid) TO service_role;
COMMIT;
