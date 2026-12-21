-- Raw observations arrive before source qualification. Reconcile only an
-- exact open watch against a finalized source binding, in either insert order.
DROP TRIGGER normalized_metering_values_close_preliminary_watch_tg ON public.normalized_metering_values;

-- Keep the existing identity for every other kind and for legacy records.
-- Build the replacement before dropping the old index.
CREATE UNIQUE INDEX customer_legal_records_segment_uidx ON public.customer_legal_records (
  company_id, kind, customer_id,
  COALESCE(contract_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(metering_point_id, '00000000-0000-0000-0000-000000000000'::uuid), occurred_on,
  (CASE WHEN kind='preliminary_billing_watch' THEN coalesce(details->>'supplyPeriodId','') ELSE '' END),
  (CASE WHEN kind='preliminary_billing_watch' THEN coalesce(details->>'watchStart','') ELSE '' END),
  (CASE WHEN kind='preliminary_billing_watch' THEN coalesce(details->>'watchEnd','') ELSE '' END)
);
DROP INDEX public.customer_legal_records_identity_uidx;
ALTER INDEX public.customer_legal_records_segment_uidx RENAME TO customer_legal_records_identity_uidx;

CREATE OR REPLACE FUNCTION public.gridex_customer_legal_allowed_keys_v1(p_kind text) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE p_kind
    WHEN 'withdrawal_request' THEN ARRAY['receiptReference','channel','earlyStartRequested','compensationOre','withinDeadline']
    WHEN 'contract_end_notice' THEN ARRAY['contractEndsOn','channel','noticeReference']
    WHEN 'dynamic_price_consent' THEN ARRAY['riskInformationVersion','channel']
    WHEN 'terms_change_notice' THEN ARRAY['effectiveOn','consumer','noticeReference','channel']
    WHEN 'final_invoice_watch' THEN ARRAY['supplyEndedOn','invoiceReference']
    WHEN 'preliminary_billing_watch' THEN ARRAY['firstPreliminaryPeriodStart','reductionPercent','watchStart','watchEnd','supplyPeriodId']
    WHEN 'grid_agreement_evidence' THEN ARRAY['source']
    WHEN 'social_services_notice' THEN ARRAY['municipalityCode','paymentDemandReference','paymentDemandSentOn','protectedCustomer','chosenMeasure']
    WHEN 'estate_case' THEN ARRAY['estateKind','representativeRole','representativeVerified','contractDecision','documentReference']
  END
$$;

CREATE OR REPLACE FUNCTION public.gridex_record_customer_legal_event_v1(p_company_id uuid, p_kind text, p_record jsonb, p_actor_user_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
  v_allowed text[] := public.gridex_customer_legal_allowed_keys_v1(p_kind);
  v_details jsonb := coalesce(p_record->'details', '{}'::jsonb);
  v_customer uuid;
  v_id uuid;
BEGIN
  IF p_company_id IS NULL THEN RAISE EXCEPTION 'customer_legal_company_required' USING ERRCODE = '22023'; END IF;
  IF v_allowed IS NULL OR p_record IS NULL OR jsonb_typeof(v_details) <> 'object' THEN
    RAISE EXCEPTION 'customer_legal_invalid_input' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_details) k WHERE NOT (k = ANY (v_allowed))) THEN
    RAISE EXCEPTION 'customer_legal_details_not_minimal' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_customer := (p_record->>'customerId')::uuid;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'customer_legal_invalid_input' USING ERRCODE = '22023';
  END;
  PERFORM 1 FROM public.customers c WHERE c.id = v_customer AND c.company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer_legal_customer_not_in_company' USING ERRCODE = '23503'; END IF;
  IF p_kind = 'social_services_notice' AND coalesce(v_details->>'municipalityCode','') !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'customer_legal_municipality_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'preliminary_billing_watch' AND (v_details ?| ARRAY['watchStart','watchEnd','supplyPeriodId']) THEN
    -- Same serialization as gridex_store_billing_underlay, before taking row locks.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':billing-underlay-batch',0));
    IF NOT EXISTS (
      SELECT FROM public.customer_supply_periods sp
      WHERE sp.company_id=p_company_id AND sp.id=(v_details->>'supplyPeriodId')::uuid
        AND sp.customer_id=v_customer AND sp.metering_point_id=(p_record->>'meteringPointId')::uuid
        AND sp.contract_id=(p_record->>'contractId')::uuid
        AND (v_details->>'watchEnd')::timestamptz > (v_details->>'watchStart')::timestamptz
        AND (v_details->>'watchStart')::timestamptz >= (coalesce(sp.actual_start_date,sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm')
        AND (coalesce(sp.actual_end_date,sp.end_date) IS NULL OR (v_details->>'watchEnd')::timestamptz <= ((coalesce(sp.actual_end_date,sp.end_date)+1)::timestamp AT TIME ZONE 'Europe/Stockholm'))
        AND (sp.market_start_at IS NULL OR (v_details->>'watchStart')::timestamptz >= sp.market_start_at)
        AND (sp.market_end_at IS NULL OR (v_details->>'watchEnd')::timestamptz <= sp.market_end_at)
        AND (p_record->>'occurredOn')::date=((v_details->>'watchStart')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date
        AND v_details->>'firstPreliminaryPeriodStart'=p_record->>'occurredOn'
        AND v_details->>'supplyPeriodId'=sp.id::text
        AND v_details->>'watchStart'=to_char((v_details->>'watchStart')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        AND v_details->>'watchEnd'=to_char((v_details->>'watchEnd')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) THEN RAISE EXCEPTION 'customer_legal_invalid_input' USING ERRCODE='22023'; END IF;
    SELECT r.id INTO v_id FROM public.customer_legal_records r
    WHERE r.company_id=p_company_id AND r.customer_id=v_customer AND r.kind=p_kind
      AND r.contract_id=(p_record->>'contractId')::uuid AND r.metering_point_id=(p_record->>'meteringPointId')::uuid
      AND r.details->>'supplyPeriodId'=v_details->>'supplyPeriodId'
      AND r.occurred_on=(p_record->>'occurredOn')::date
      AND r.details->>'watchStart'=v_details->>'watchStart'
      AND r.details->>'watchEnd'=v_details->>'watchEnd';
    IF FOUND THEN RETURN v_id; END IF;
  END IF;
  INSERT INTO public.customer_legal_records (company_id, customer_id, contract_id, metering_point_id, kind, occurred_on, due_by, details, legal_basis, created_by)
  VALUES (p_company_id, v_customer, nullif(p_record->>'contractId','')::uuid, nullif(p_record->>'meteringPointId','')::uuid, p_kind,
    (p_record->>'occurredOn')::date, nullif(p_record->>'dueBy','')::date, v_details, p_record->>'legalBasis', p_actor_user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$_$;

CREATE OR REPLACE FUNCTION public.gridex_close_preliminary_billing_watch_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $body$
DECLARE
 u public.billing_underlays%ROWTYPE;
 binding gridex_billing_source.underlay_bindings%ROWTYPE;
 b jsonb;
 s timestamptz;
 e timestamptz;
 safe boolean;
 ids uuid[];
BEGIN
 IF TG_TABLE_SCHEMA='gridex_billing_source' AND TG_TABLE_NAME='underlay_bindings' THEN
   ids:=ARRAY[NEW.underlay_id];
 ELSIF TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='customer_legal_records' THEN
   IF NEW.kind<>'preliminary_billing_watch' OR NEW.contract_id IS NULL OR NEW.closed_at IS NOT NULL
      OR NOT NEW.details ?& ARRAY['watchEnd','watchStart','supplyPeriodId'] THEN RETURN NULL; END IF;
   SELECT ARRAY(SELECT h.id FROM public.billing_underlays h
       WHERE h.company_id=NEW.company_id AND h.customer_id=NEW.customer_id AND h.contract_id=NEW.contract_id
         AND h.metering_point_id=NEW.metering_point_id AND h.billing_period_start=NEW.occurred_on
         AND h.supply_period_id::text=NEW.details->>'supplyPeriodId') INTO ids;
 ELSE RETURN NULL;
 END IF;
 FOR binding IN SELECT x.* FROM gridex_billing_source.underlay_bindings x
                  WHERE x.company_id=NEW.company_id AND x.underlay_id=ANY(ids)
 LOOP
 b:=binding.source_basis;
 SELECT * INTO u FROM public.billing_underlays
 WHERE (company_id,id)=(binding.company_id,binding.underlay_id);
 IF NOT FOUND THEN CONTINUE; END IF;
 IF u.energy_direction IS DISTINCT FROM 'consumption'
    OR u.status IS DISTINCT FROM 'validated' OR u.readiness_status IS DISTINCT FROM 'ready'
    OR u.missing_values_count IS DISTINCT FROM 0 OR u.supply_period_id IS NULL
    OR NOT EXISTS (SELECT FROM public.customer_legal_records r
      WHERE (r.company_id,r.customer_id,r.metering_point_id)=(u.company_id,u.customer_id,u.metering_point_id)
        AND r.kind='preliminary_billing_watch' AND r.closed_at IS NULL AND r.occurred_on=u.billing_period_start)
 THEN CONTINUE; END IF;
 IF EXISTS (SELECT FROM gridex_billing_source.correction_journal j
            WHERE j.company_id=u.company_id AND j.underlay_id=u.id)
    OR b ? 'invoiceReviewHold' OR b->>'energyDirection' IS DISTINCT FROM 'consumption'
    OR u.contract_id IS NULL OR b->>'contractId' IS DISTINCT FROM u.contract_id::text
    OR b#>'{supply,qualified}' IS DISTINCT FROM 'true'::jsonb
    OR jsonb_typeof(b->'values') IS DISTINCT FROM 'array'
    OR binding.source_basis_hash IS DISTINCT FROM encode(sha256(convert_to(b::text,'UTF8')),'hex')
    OR u.total_kwh IS DISTINCT FROM binding.exact_total_kwh
 THEN CONTINUE; END IF;
 s := (b->>'start')::timestamptz;
 e := (b->>'end')::timestamptz;
 IF (s<e AND (s AT TIME ZONE 'Europe/Stockholm')::date=u.billing_period_start
     AND (e AT TIME ZONE 'Europe/Stockholm')::date=u.billing_period_end) IS NOT TRUE THEN CONTINUE; END IF;
 IF NOT EXISTS (
   SELECT FROM public.customer_supply_periods sp
   WHERE (sp.company_id,sp.customer_id,sp.contract_id,sp.metering_point_id,sp.id)
        =(u.company_id,u.customer_id,u.contract_id,u.metering_point_id,u.supply_period_id)
        AND s >= (coalesce(sp.actual_start_date,sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm')
        AND (coalesce(sp.actual_end_date,sp.end_date) IS NULL OR e <= ((coalesce(sp.actual_end_date,sp.end_date)+1)::timestamp AT TIME ZONE 'Europe/Stockholm'))
        AND (sp.market_start_at IS NULL OR s >= sp.market_start_at)
        AND (sp.market_end_at IS NULL OR e <= sp.market_end_at)
 ) THEN CONTINUE; END IF;
 SELECT count(*)=jsonb_array_length(b->'values')
   AND count(*)>0 AND min(n.period_start)=s AND max(n.period_end)=e
   AND range_agg(tstzrange(n.period_start,n.period_end,'[)'))=tstzmultirange(tstzrange(s,e,'[)'))
   AND sum(n.period_end-n.period_start)=e-s AND sum(n.quantity_kwh)=binding.exact_total_kwh
 INTO safe
 FROM jsonb_array_elements(b->'values') v
 JOIN public.normalized_metering_values n ON n.company_id=u.company_id AND n.id=(v->>'normalizedValueId')::uuid
 WHERE (n.customer_id,n.metering_point_id,n.supply_period_id)=(u.customer_id,u.metering_point_id,u.supply_period_id)
   AND v->>'supplyPeriodId'=u.supply_period_id::text AND v->>'sourceMessageId'=n.source_message_id::text
   AND v->>'revisionNumber'=n.revision_number::text AND n.source_metering_value_id IS NOT NULL
   AND n.revision_status='current' AND n.status='stored' AND n.billing_status='billable' AND n.billing_gate_status='eligible'
   AND n.direction IN ('consumption','net_consumption') AND n.quantity_kwh>=0 AND n.unit='kWh'
   AND n.quality_status IS NULL AND v->'quality'='null'::jsonb AND v->'qualityEstablished'='true'::jsonb
   AND v->'qualified'='true'::jsonb;
 IF safe THEN
   UPDATE public.customer_legal_records r SET closed_at=clock_timestamp()
   WHERE (r.company_id,r.customer_id,r.metering_point_id)=(u.company_id,u.customer_id,u.metering_point_id)
     AND r.contract_id=u.contract_id AND r.occurred_on=u.billing_period_start
     AND r.details->>'supplyPeriodId'=u.supply_period_id::text
     AND r.details->>'watchStart'=to_char(s AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
     AND r.details->>'watchEnd'=to_char(e AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
     AND r.details->>'firstPreliminaryPeriodStart'=to_char(r.occurred_on,'YYYY-MM-DD')
     AND r.kind='preliminary_billing_watch' AND r.closed_at IS NULL;
 END IF;
 END LOOP;
 RETURN NULL;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_close_preliminary_billing_watch_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER billing_binding_close_preliminary_watch_tg AFTER INSERT ON gridex_billing_source.underlay_bindings
 FOR EACH ROW EXECUTE FUNCTION public.gridex_close_preliminary_billing_watch_v1();
CREATE TRIGGER customer_legal_records_reconcile_watch AFTER INSERT ON public.customer_legal_records
 FOR EACH ROW WHEN (NEW.kind='preliminary_billing_watch') EXECUTE FUNCTION public.gridex_close_preliminary_billing_watch_v1();
