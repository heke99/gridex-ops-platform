BEGIN;
-- Candidate for a forward migration. The caller supplies verified locked rows.
CREATE FUNCTION gridex_invoice_groups.project_invoice_group_vat_v1(p_lines jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO pg_catalog
AS $projection$
DECLARE
  valid_input boolean;
  result jsonb;
BEGIN
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invoice_group_money_lines_invalid' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_lines) = 0 OR EXISTS (
    SELECT FROM jsonb_array_elements(p_lines) AS input(line)
    WHERE jsonb_typeof(line) IS DISTINCT FROM 'object'
      OR jsonb_typeof(line->'underlayId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(line->'pricingRunId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(line->'lineId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(line->'ordinal') IS DISTINCT FROM 'number'
      OR jsonb_typeof(line->'netMinor') IS DISTINCT FROM 'number'
      OR jsonb_typeof(line->'vatRate') IS DISTINCT FROM 'number'
  ) THEN
    RAISE EXCEPTION 'invoice_group_money_lines_invalid' USING ERRCODE = '22023';
  END IF;

  WITH locked_lines AS MATERIALIZED (
    SELECT "underlayId" AS underlay_id, "pricingRunId" AS pricing_run_id,
           "lineId" AS line_id, trim_scale(ordinal) AS ordinal,
           trim_scale("netMinor") AS net_minor, trim_scale("vatRate") AS vat_rate
    FROM jsonb_to_recordset(p_lines) AS input(
      "underlayId" uuid, "pricingRunId" uuid, "lineId" uuid,
      ordinal numeric, "netMinor" numeric, "vatRate" numeric
    )
  ), input_check AS (
    SELECT bool_and(ordinal > 0 AND ordinal = trunc(ordinal)
                    AND net_minor = trunc(net_minor) AND vat_rate BETWEEN 0 AND 1)
           AND count(*) = count(DISTINCT line_id)
           AND count(*) = count(DISTINCT (underlay_id, ordinal))
           AND count(DISTINCT underlay_id) = count(DISTINCT (underlay_id, pricing_run_id))
           AND count(DISTINCT pricing_run_id) = count(DISTINCT (underlay_id, pricing_run_id))
           AS valid
    FROM locked_lines
  ), running AS (
    SELECT locked_lines.*, sum(net_minor) OVER (
      PARTITION BY vat_rate ORDER BY underlay_id, ordinal
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS running_net
    FROM locked_lines
    WHERE (SELECT valid FROM input_check)
  ), allocated_tax AS (
    SELECT running.*, round(vat_rate * running_net)
      - round(vat_rate * (running_net - net_minor)) AS vat_minor
    FROM running
  ), allocated AS MATERIALIZED (
    SELECT *, net_minor + vat_minor AS gross_minor FROM allocated_tax
  ), source_totals AS (
    SELECT underlay_id, pricing_run_id, sum(net_minor) AS net_minor,
           sum(vat_minor) AS vat_minor, sum(gross_minor) AS gross_minor
    FROM allocated GROUP BY underlay_id, pricing_run_id
  ), rate_totals AS (
    SELECT vat_rate, sum(net_minor) AS net_minor, sum(vat_minor) AS vat_minor,
           sum(gross_minor) AS gross_minor
    FROM allocated GROUP BY vat_rate
  )
  SELECT (SELECT valid FROM input_check), jsonb_build_object(
    'schema', 'gridex_invoice_group_vat_v1', 'roundingPolicy', 'invoice_decimal_v1',
    'netMinor', sum(net_minor), 'vatMinor', sum(vat_minor), 'grossMinor', sum(gross_minor),
    'lines', jsonb_agg(jsonb_build_object(
      'underlayId', underlay_id, 'pricingRunId', pricing_run_id, 'lineId', line_id,
      'ordinal', ordinal, 'vatRate', vat_rate,
      'netMinor', net_minor, 'vatMinor', vat_minor, 'grossMinor', gross_minor
    ) ORDER BY underlay_id, ordinal),
    'sources', (SELECT jsonb_agg(jsonb_build_object(
      'underlayId', underlay_id, 'pricingRunId', pricing_run_id,
      'netMinor', net_minor, 'vatMinor', vat_minor, 'grossMinor', gross_minor
    ) ORDER BY underlay_id) FROM source_totals),
    'vatGroups', (SELECT jsonb_agg(jsonb_build_object(
      'vatRate', vat_rate, 'netMinor', net_minor, 'vatMinor', vat_minor, 'grossMinor', gross_minor
    ) ORDER BY vat_rate) FROM rate_totals)
  )
  INTO valid_input, result
  FROM allocated;

  IF valid_input IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invoice_group_money_lines_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN result;
EXCEPTION
  WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'invoice_group_money_lines_invalid' USING ERRCODE = '22023';
END;
$projection$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.project_invoice_group_vat_v1(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
-- Apply after the private project_invoice_group_vat_v1(jsonb) function.
CREATE TABLE gridex_locked_pricing_evidence.money_receipts (
  run_id uuid PRIMARY KEY REFERENCES public.pricing_runs(id) ON DELETE CASCADE,
  company_id uuid NOT NULL,
  underlay_id uuid NOT NULL,
  line_ids uuid[] NOT NULL CHECK (cardinality(line_ids) > 0),
  money_digest bytea NOT NULL CHECK (octet_length(money_digest) = 32)
);
REVOKE ALL ON TABLE gridex_locked_pricing_evidence.money_receipts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_locked_pricing_evidence.money_basis_v1(
  p_company uuid, p_underlay uuid, p_run uuid, p_line_ids uuid[]
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $basis$
DECLARE
  price public.pricing_runs%ROWTYPE;
  lines jsonb;
  locked_count bigint;
  verified_count bigint;
  projection jsonb;
BEGIN
  -- FOR UPDATE fences new child inserts through the existing run FK.
  SELECT * INTO price FROM public.pricing_runs
    WHERE id=p_run AND company_id=p_company AND billing_underlay_id=p_underlay
    FOR UPDATE NOWAIT;
  IF NOT FOUND OR price.metadata->>'rounding_policy' IS DISTINCT FROM 'invoice_decimal_v1'
    OR coalesce(cardinality(p_line_ids),0)=0 THEN
    RAISE EXCEPTION 'pricing_money_basis_unavailable' USING ERRCODE='23514';
  END IF;

  WITH stored AS MATERIALIZED (
    SELECT l.id,l.company_id,l.billing_underlay_id,l.amount_ex_vat,l.vat_rate,l.vat_amount,l.amount_inc_vat
    FROM public.pricing_preview_lines l WHERE l.pricing_run_id=p_run
    ORDER BY l.id FOR SHARE NOWAIT
  )
  SELECT (SELECT count(*) FROM stored), count(*),
    jsonb_agg(jsonb_build_object(
      'underlayId',p_underlay,'pricingRunId',p_run,'lineId',l.id,'ordinal',numbered.ordinal,
      'netMinor',trim_scale(l.amount_ex_vat*100),'vatRate',trim_scale(l.vat_rate),
      'vatMinor',trim_scale(l.vat_amount*100),'grossMinor',trim_scale(l.amount_inc_vat*100)
    ) ORDER BY numbered.ordinal)
  INTO locked_count,verified_count,lines
  FROM unnest(p_line_ids) WITH ORDINALITY numbered(line_id,ordinal)
  JOIN stored l ON l.id=numbered.line_id AND l.company_id=p_company AND l.billing_underlay_id=p_underlay;

  IF verified_count<>cardinality(p_line_ids) OR locked_count<>verified_count THEN
    RAISE EXCEPTION 'pricing_money_basis_unavailable' USING ERRCODE='23514';
  END IF;
  projection:=gridex_invoice_groups.project_invoice_group_vat_v1(lines);
  IF (projection->>'netMinor')::numeric IS DISTINCT FROM price.total_ex_vat*100
      OR (projection->>'vatMinor')::numeric IS DISTINCT FROM price.vat_amount*100
      OR (projection->>'grossMinor')::numeric IS DISTINCT FROM price.total_inc_vat*100
      OR projection->'lines' IS DISTINCT FROM lines THEN
    RAISE EXCEPTION 'pricing_money_amounts_mismatch' USING ERRCODE='23514';
  END IF;
  RETURN projection;
END;
$basis$;

CREATE FUNCTION gridex_locked_pricing_evidence.capture_money_receipt_v1(
  p_company uuid, p_underlay uuid, p_run uuid, p_line_ids uuid[]
) RETURNS void
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $capture$
DECLARE
  basis jsonb;
BEGIN
  -- The persist owner inserts a qualified run provisionally as needs_review.
  IF NOT EXISTS(SELECT FROM public.pricing_runs
    WHERE id=p_run AND company_id=p_company AND billing_underlay_id=p_underlay AND status='needs_review') THEN
    RAISE EXCEPTION 'pricing_money_basis_unavailable' USING ERRCODE='23514';
  END IF;
  basis:=gridex_locked_pricing_evidence.money_basis_v1(p_company,p_underlay,p_run,p_line_ids);
  INSERT INTO gridex_locked_pricing_evidence.money_receipts VALUES(
    p_run,p_company,p_underlay,p_line_ids,sha256(convert_to(basis::text,'UTF8'))
  );
END;
$capture$;

CREATE FUNCTION gridex_locked_pricing_evidence.verify_money_receipt_v1(
  p_company uuid, p_underlay uuid, p_run uuid, p_require_locked boolean
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $verify$
DECLARE
  price public.pricing_runs%ROWTYPE;
  receipt gridex_locked_pricing_evidence.money_receipts%ROWTYPE;
  basis jsonb;
BEGIN
  SELECT * INTO price FROM public.pricing_runs
    WHERE id=p_run AND company_id=p_company AND billing_underlay_id=p_underlay
    FOR UPDATE NOWAIT;
  IF NOT FOUND OR p_require_locked IS NULL OR (
    CASE WHEN p_require_locked THEN price.status<>'locked' ELSE price.status NOT IN ('success','locked') END
  ) THEN
    RAISE EXCEPTION 'pricing_money_basis_unavailable' USING ERRCODE='23514';
  END IF;

  SELECT * INTO receipt FROM gridex_locked_pricing_evidence.money_receipts WHERE run_id=p_run;
  IF NOT (price.metadata ? 'rounding_policy') AND receipt.run_id IS NULL THEN
    RETURN NULL; -- Historic pricing run. New grouped issuance must require a non-null receipt.
  END IF;
  IF price.metadata->>'rounding_policy' IS DISTINCT FROM 'invoice_decimal_v1'
    OR receipt.company_id IS DISTINCT FROM p_company OR receipt.underlay_id IS DISTINCT FROM p_underlay THEN
    RAISE EXCEPTION 'pricing_money_basis_unavailable' USING ERRCODE='23514';
  END IF;
  basis:=gridex_locked_pricing_evidence.money_basis_v1(p_company,p_underlay,p_run,receipt.line_ids);
  IF sha256(convert_to(basis::text,'UTF8')) IS DISTINCT FROM receipt.money_digest THEN
    RAISE EXCEPTION 'pricing_money_receipt_changed' USING ERRCODE='23514';
  END IF;
  RETURN basis;
END;
$verify$;

REVOKE ALL ON FUNCTION gridex_locked_pricing_evidence.money_basis_v1(uuid,uuid,uuid,uuid[]),
  gridex_locked_pricing_evidence.capture_money_receipt_v1(uuid,uuid,uuid,uuid[]),
  gridex_locked_pricing_evidence.verify_money_receipt_v1(uuid,uuid,uuid,boolean)
  FROM PUBLIC, anon, authenticated, service_role;
DO $preflight$
BEGIN
  IF encode(sha256(convert_to((SELECT prosrc FROM pg_proc WHERE oid='public.gridex_persist_pricing_run(uuid,uuid,jsonb,jsonb)'::regprocedure),'UTF8')),'hex')
       IS DISTINCT FROM '4e876cc59b18dc1f711c9aca27072b4393a67c5b1db6786113625e35d351363d' THEN
    RAISE EXCEPTION 'pricing_money_predecessor_changed';
  END IF;
END;
$preflight$;
CREATE OR REPLACE FUNCTION public.gridex_persist_pricing_run(p_company_id uuid, p_billing_underlay_id uuid, p_result jsonb, p_pricing_snapshot jsonb DEFAULT '{}'::jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $_$
declare
  v_underlay public.billing_underlays%rowtype;
  v_run_id uuid;
  v_money_line_ids uuid[];
  v_money_policy text:=p_result->>'rounding_policy';
  v_money_enabled boolean;
  v_final_status text:=coalesce(nullif(p_result->>'status',''),'failed');
  v_rows integer;
  v_source_bound boolean;
  v_ended_source_hash text;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_period_start_text text;
  v_period_end_text text;
  v_snapshot jsonb;
  v_contract_type text;
  v_expected_resolution text;
  v_input_receipt jsonb;
  v_current_snapshot jsonb;
begin
  if p_company_id is null or p_billing_underlay_id is null then
    raise exception using errcode='22023',message='company_and_billing_underlay_required';
  end if;
  if v_final_status not in ('success','failed','needs_review') then
    raise exception using errcode='22023',message='invalid_pricing_result_status';
  end if;
  IF p_result ? 'rounding_policy' AND (
    jsonb_typeof(p_result->'rounding_policy') IS DISTINCT FROM 'string'
    OR v_money_policy IS DISTINCT FROM 'invoice_decimal_v1'
  ) THEN RAISE EXCEPTION 'pricing_money_policy_invalid' USING ERRCODE='22023'; END IF;
  v_money_enabled:=v_final_status='success' AND coalesce(v_money_policy='invoice_decimal_v1',false);
  IF v_money_enabled THEN
    IF jsonb_typeof(p_result->'lines') IS DISTINCT FROM 'array'
      OR jsonb_typeof(p_result->'total_ex_vat') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_result->'vat_amount') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_result->'total_inc_vat') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'pricing_money_amounts_invalid' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(p_result->'lines')=0 OR EXISTS(
      SELECT FROM jsonb_array_elements(p_result->'lines') AS supplied(line)
      WHERE jsonb_typeof(line->'amount_ex_vat') IS DISTINCT FROM 'number'
        OR jsonb_typeof(line->'vat_rate') IS DISTINCT FROM 'number'
        OR jsonb_typeof(line->'vat_amount') IS DISTINCT FROM 'number'
        OR jsonb_typeof(line->'amount_inc_vat') IS DISTINCT FROM 'number'
    ) THEN RAISE EXCEPTION 'pricing_money_amounts_invalid' USING ERRCODE='22023'; END IF;
  END IF;
  IF v_final_status='success' THEN
    v_ended_source_hash:=gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(p_company_id,p_billing_underlay_id);
  END IF;
  IF v_ended_source_hash IS NULL THEN
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_billing_underlay_id::text,0));
  ELSIF NOT pg_try_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_billing_underlay_id::text,0)) THEN
    RAISE EXCEPTION 'ended_supply_pricing_finance_busy' USING ERRCODE='55P03';
  END IF;
  IF v_ended_source_hash IS NULL THEN
  select * into v_underlay from public.billing_underlays
  where id=p_billing_underlay_id and company_id=p_company_id for update;
  ELSE
  select * into v_underlay from public.billing_underlays
  where id=p_billing_underlay_id and company_id=p_company_id for update NOWAIT;
  END IF;
  if not found then raise exception using errcode='P0002',message='billing_underlay_not_found_for_tenant'; end if;
  -- The withdrawal command takes the contract before updating the underlay.
  -- Refuse an in-flight contract transition rather than waiting in reverse order.
  PERFORM FROM public.customer_contracts c
    WHERE c.company_id=p_company_id AND c.customer_id=v_underlay.customer_id
      AND c.id IN (v_underlay.contract_id,v_underlay.customer_contract_id)
    ORDER BY c.id FOR SHARE NOWAIT;
  IF EXISTS (
    SELECT FROM public.customer_cases work
    WHERE work.company_id=p_company_id AND work.customer_id=v_underlay.customer_id
      AND work.customer_contract_id IN (v_underlay.contract_id,v_underlay.customer_contract_id)
      AND work.status='billing_blocked' AND work.billing_blocked
      AND work.metadata->>'scopeType'='contract'
      AND work.metadata->>'scopeId'=work.customer_contract_id::text
  ) THEN
    IF v_underlay.contract_id IS NOT NULL AND v_underlay.customer_contract_id IS NOT NULL
      AND v_underlay.contract_id<>v_underlay.customer_contract_id THEN
      RAISE EXCEPTION 'billing_underlay_contract_case_ambiguous' USING ERRCODE='23514';
    END IF;
    RAISE EXCEPTION 'billing_underlay_contract_case_hold' USING ERRCODE='23514';
  END IF;
  v_source_bound:=EXISTS(SELECT FROM gridex_billing_source.underlay_bindings b WHERE b.company_id=p_company_id AND b.underlay_id=p_billing_underlay_id);
  IF v_source_bound AND coalesce(p_pricing_snapshot,'{}'::jsonb) IS DISTINCT FROM coalesce(v_underlay.pricing_snapshot,'{}'::jsonb) THEN
    RAISE EXCEPTION 'source_bound_pricing_snapshot_mismatch' USING ERRCODE='23514';
  END IF;
  if v_underlay.contract_id is null or coalesce(v_underlay.contract_price_snapshot_id,v_underlay.pricing_snapshot_id) is null then
    raise exception using errcode='23514',message='exact_contract_and_price_snapshot_required';
  end if;
  if exists(select 1 from public.pricing_runs where company_id=p_company_id and billing_underlay_id=p_billing_underlay_id and status='locked') then
    raise exception using errcode='55000',message='pricing_run_locked';
  end if;

  if v_underlay.underlay_year is null or v_underlay.underlay_month is null then
    raise exception using errcode='23514',message='pricing_run_period_month_required';
  end if;
  if coalesce(v_underlay.payload,'{}'::jsonb) ? 'billing_period_start_instant'
     or coalesce(v_underlay.payload,'{}'::jsonb) ? 'billing_period_end_instant' then
    if jsonb_typeof(v_underlay.payload->'billing_period_start_instant') is distinct from 'string'
       or jsonb_typeof(v_underlay.payload->'billing_period_end_instant') is distinct from 'string' then
      raise exception using errcode='23514',message='pricing_run_period_instant_pair_required';
    end if;
    v_period_start_text := v_underlay.payload->>'billing_period_start_instant';
    v_period_end_text := v_underlay.payload->>'billing_period_end_instant';
    if v_period_start_text !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$'
       or v_period_end_text !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$' then
      raise exception using errcode='23514',message='pricing_run_period_timezone_required';
    end if;
    v_period_start := v_period_start_text::timestamptz;
    v_period_end := v_period_end_text::timestamptz;
    if (v_underlay.payload ? 'billing_period_timezone'
        and v_underlay.payload->>'billing_period_timezone' is distinct from 'Europe/Stockholm')
       or (v_underlay.payload ? 'billing_period_end_exclusive'
           and v_underlay.payload->'billing_period_end_exclusive' is distinct from 'true'::jsonb)
       or (v_underlay.billing_period_start is not null and (v_period_start at time zone 'Europe/Stockholm')::date is distinct from v_underlay.billing_period_start)
       or (v_underlay.billing_period_end is not null and (v_period_end at time zone 'Europe/Stockholm')::date is distinct from v_underlay.billing_period_end) then
      raise exception using errcode='23514',message='pricing_run_period_metadata_mismatch';
    end if;
  else
    v_period_start := coalesce(v_underlay.billing_period_start,make_date(v_underlay.underlay_year,v_underlay.underlay_month,1))::timestamp at time zone 'Europe/Stockholm';
    v_period_end := coalesce(v_underlay.billing_period_end,(make_date(v_underlay.underlay_year,v_underlay.underlay_month,1)+interval '1 month')::date)::timestamp at time zone 'Europe/Stockholm';
  end if;
  if v_period_end <= v_period_start then
    raise exception using errcode='23514',message='pricing_run_period_chronology_invalid';
  end if;

  -- Match engine.normalizePricingSnapshot and its interval-resolution fallback.
  select (case when jsonb_typeof(v_underlay.pricing_snapshot)='object' then v_underlay.pricing_snapshot else '{}'::jsonb end)||(case when jsonb_typeof(s.snapshot_json)='object' then s.snapshot_json else '{}'::jsonb end), c.contract_type
    into v_snapshot,v_contract_type
  from public.customer_contracts c
  left join public.contract_price_snapshots s
    on s.company_id=p_company_id and s.contract_id=c.id
    and s.id=coalesce(v_underlay.contract_price_snapshot_id,v_underlay.pricing_snapshot_id)
  where c.company_id=p_company_id and c.id=v_underlay.contract_id AND (c.status IN ('active','signed') OR gridex_billing_source.ordinary_ended_pricing_v1(v_underlay));
  IF v_final_status='success' AND EXISTS (
    SELECT FROM public.customer_contracts c
    WHERE c.company_id=p_company_id AND c.id=v_underlay.contract_id AND c.status='terminated'
  ) AND (
    NOT gridex_billing_source.ordinary_ended_pricing_v1(v_underlay)
    OR NOT EXISTS (
      SELECT FROM gridex_billing_source.underlay_bindings current_binding
      WHERE current_binding.company_id=p_company_id AND current_binding.underlay_id=v_underlay.id
        AND current_binding.source_basis_hash=v_ended_source_hash
    )
  ) THEN
    RAISE EXCEPTION 'ended_supply_pricing_basis_required' USING ERRCODE='23514';
  END IF;
  v_snapshot:=coalesce(v_snapshot,case when jsonb_typeof(v_underlay.pricing_snapshot)='object' then v_underlay.pricing_snapshot else '{}'::jsonb end);
  v_expected_resolution:=coalesce(nullif(btrim(v_snapshot->>'interval_resolution'),''),
    nullif(btrim(v_snapshot#>>'{pricing,interval_resolution}'),''),
    case v_contract_type when 'variable_quarterly' then 'quarterly'
      when 'variable_hourly' then 'hourly' else 'monthly' end);
  -- Successful spot interval results and any captured interval evidence require
  -- a native receipt. Missing receipt cannot silently skip the locked recheck.
  if (jsonb_array_length(coalesce(p_result->'interval_evidence','[]'::jsonb))>0
      or (v_final_status='success' and v_expected_resolution in ('hourly','quarterly')
          and exists(select 1 from jsonb_array_elements(coalesce(p_result->'lines','[]'::jsonb)) x
            where x->>'line_type'='base_price' and x#>>'{metadata,source_type}'='spot'
              and coalesce((x#>>'{metadata,weight_percent}')::numeric,100)>0)))
     and jsonb_typeof(p_result->'interval_input_snapshot') is distinct from 'object' then
    raise exception using errcode='23514',message='interval_pricing_snapshot_receipt_required';
  end if;
  if p_result ? 'interval_input_snapshot' then
    if jsonb_typeof(p_result->'interval_input_snapshot') is distinct from 'object' then
      raise exception using errcode='23514',message='interval_pricing_snapshot_receipt_invalid';
    end if;
    v_input_receipt:=p_result->'interval_input_snapshot';
    if (v_input_receipt->>'schema_version') is distinct from '1'
       or (v_input_receipt->>'company_id') is distinct from p_company_id::text
       or (v_input_receipt->>'billing_underlay_id') is distinct from p_billing_underlay_id::text
       or (v_input_receipt->>'fingerprint') is null
       or (v_input_receipt->>'fingerprint') !~ '^[0-9a-f]{64}$' then
      raise exception using errcode='23514',message='interval_pricing_snapshot_receipt_invalid';
    end if;
    -- Existing advisory/underlay row lock is already held. SHARE blocks every
    -- INSERT/UPDATE/DELETE price, child quantity and source-policy mutation until
    -- commit. VOLATILE persist's following SPI SELECT gets a fresh snapshot
    -- after lock waits; STABLE read sees that one fresh snapshot throughout.
    lock table public.spot_price_intervals in share mode;
    lock table public.billing_underlay_items in share mode;
    lock table public.company_market_price_sources in share mode;
    select public.gridex_read_interval_pricing_snapshot_v1(p_company_id,p_billing_underlay_id,
      (v_input_receipt->>'period_start')::timestamptz,(v_input_receipt->>'period_end')::timestamptz,
      v_input_receipt->>'price_area',v_input_receipt->>'required_resolution',to_jsonb(v_underlay))
      into v_current_snapshot;
    if v_current_snapshot->'receipt' is distinct from v_input_receipt then
      raise exception using errcode='40001',message='interval_pricing_inputs_changed_retry';
    end if;
  end if;

  insert into public.pricing_runs(
    company_id,billing_underlay_id,customer_id,billing_period_start,billing_period_end,status,
    total_ex_vat,vat_amount,total_inc_vat,warnings,errors,metadata
  ) values (
    p_company_id,p_billing_underlay_id,v_underlay.customer_id,v_period_start,v_period_end,
    case when v_final_status='success' then 'needs_review' else v_final_status end,
    coalesce((p_result->>'total_ex_vat')::numeric,0),coalesce((p_result->>'vat_amount')::numeric,0),
    coalesce((p_result->>'total_inc_vat')::numeric,0),coalesce(p_result->'warnings','[]'::jsonb),
    coalesce(p_result->'errors','[]'::jsonb),jsonb_build_object('source','pricing_core','atomic',true)||case when v_input_receipt is not null then jsonb_build_object('interval_input_snapshot',v_input_receipt) else '{}'::jsonb end
      ||case when v_money_enabled then jsonb_build_object('rounding_policy',v_money_policy) else '{}'::jsonb end
  ) returning id into v_run_id;

  WITH incoming AS MATERIALIZED (
    SELECT gen_random_uuid() AS line_id,x,ordinal
    FROM jsonb_array_elements(coalesce(p_result->'lines','[]'::jsonb)) WITH ORDINALITY input(x,ordinal)
  ), inserted AS (
  insert into public.pricing_preview_lines(
    id,company_id,pricing_run_id,billing_underlay_id,line_type,description,quantity,unit,
    unit_price_ex_vat,amount_ex_vat,vat_rate,vat_amount,amount_inc_vat,sort_order,metadata
  )
  select line_id,p_company_id,v_run_id,p_billing_underlay_id,
    coalesce(nullif(x->>'line_type',''),'unknown'),coalesce(nullif(x->>'description',''),'Prisrad'),
    nullif(x->>'quantity','')::numeric,coalesce(nullif(x->>'unit',''),'st'),nullif(x->>'unit_price_ex_vat','')::numeric,
    coalesce(nullif(x->>'amount_ex_vat','')::numeric,0),coalesce(nullif(x->>'vat_rate','')::numeric,0),
    coalesce(nullif(x->>'vat_amount','')::numeric,0),coalesce(nullif(x->>'amount_inc_vat','')::numeric,0),
    coalesce(nullif(x->>'sort_order','')::integer,100),coalesce(x->'metadata','{}'::jsonb)
  from incoming
  returning id
  )
  SELECT array_agg(inserted.id ORDER BY incoming.ordinal) FILTER (WHERE v_money_enabled)
    INTO v_money_line_ids FROM inserted JOIN incoming ON incoming.line_id=inserted.id;

  insert into public.pricing_interval_evidence(
    company_id,pricing_run_id,billing_underlay_id,billing_underlay_item_id,customer_contract_id,
    metering_interval_start,metering_interval_end,resolution,consumption_kwh,price_sek_per_kwh,
    amount_ex_vat,price_source_id,price_source_ids,price_area,evidence_sha256
  )
  select p_company_id,v_run_id,p_billing_underlay_id,nullif(x->>'billing_underlay_item_id','')::uuid,
    v_underlay.contract_id,(x->>'metering_interval_start')::timestamptz,(x->>'metering_interval_end')::timestamptz,
    x->>'resolution',(x->>'consumption_kwh')::numeric,(x->>'price_sek_per_kwh')::numeric,
    (x->>'amount_ex_vat')::numeric,nullif(x->>'price_source_id','')::uuid,
    case when x ? 'price_source_ids' then array(
      select source.value::uuid
      from jsonb_array_elements_text(x->'price_source_ids') with ordinality source(value, position)
      order by source.position
    ) end,x->>'price_area',
    encode(digest((x||jsonb_build_object('pricing_run_id',v_run_id))::text,'sha256'),'hex')
  from jsonb_array_elements(coalesce(p_result->'interval_evidence','[]'::jsonb)) x;

  if v_final_status='success' then
    IF v_money_enabled THEN
      PERFORM gridex_locked_pricing_evidence.capture_money_receipt_v1(
        p_company_id,p_billing_underlay_id,v_run_id,v_money_line_ids
      );
    END IF;
    perform gridex_locked_pricing_evidence.capture(p_company_id,p_billing_underlay_id,v_run_id,
      CASE WHEN v_current_snapshot IS NULL THEN ARRAY[]::uuid[] ELSE
        ARRAY(SELECT (item->>'id')::uuid FROM jsonb_array_elements(v_current_snapshot->'items') item) END);
    update public.pricing_runs set status='superseded'
    where company_id=p_company_id and billing_underlay_id=p_billing_underlay_id and id<>v_run_id and status='success';
    update public.pricing_runs set status='success' where id=v_run_id;
    update public.billing_underlays set
      status='validated',readiness_status='ready',readiness_issues='[]'::jsonb,
      invoice_readiness_status='ready_for_invoice',invoice_readiness_issues='[]'::jsonb,
      calculated_total_sek_ex_vat=coalesce((p_result->>'total_ex_vat')::numeric,0),
      calculated_vat_sek=coalesce((p_result->>'vat_amount')::numeric,0),
      calculated_total_sek_inc_vat=coalesce((p_result->>'total_inc_vat')::numeric,0),
      pricing_snapshot=CASE WHEN v_source_bound THEN pricing_snapshot ELSE coalesce(p_pricing_snapshot,'{}'::jsonb)||jsonb_build_object(
        'latest_pricing_run_id',v_run_id,'latest_pricing_warnings',coalesce(p_result->'warnings','[]'::jsonb),
        'latest_pricing_errors',coalesce(p_result->'errors','[]'::jsonb)
      ) END,updated_at=now()
    where id=p_billing_underlay_id and company_id=p_company_id;
    get diagnostics v_rows=row_count;
    if v_rows<>1 then raise exception using errcode='P0002',message='billing_underlay_atomic_update_failed'; end if;
  else
    update public.billing_underlays set
      pricing_snapshot=CASE WHEN v_source_bound THEN pricing_snapshot ELSE coalesce(pricing_snapshot,'{}'::jsonb)||jsonb_build_object(
        'latest_failed_pricing_run_id',v_run_id,'latest_pricing_errors',coalesce(p_result->'errors','[]'::jsonb)
      ) END,updated_at=now()
    where id=p_billing_underlay_id and company_id=p_company_id;
  end if;
  return v_run_id;
end
$_$;
DO $preflight$
BEGIN
  IF encode(sha256(convert_to((SELECT prosrc FROM pg_proc WHERE oid='public.gridex_lock_pricing_run(uuid,uuid,uuid)'::regprocedure),'UTF8')),'hex')
       IS DISTINCT FROM '56a436742f5cc3a78a240e0c9eb722d2ca180007654b97b7ff77a432e5dd4c48' THEN
    RAISE EXCEPTION 'pricing_money_predecessor_changed';
  END IF;
END;
$preflight$;
CREATE OR REPLACE FUNCTION public.gridex_lock_pricing_run(p_company_id uuid, p_pricing_run_id uuid, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare
  v_run public.pricing_runs%rowtype;
  v_underlay public.billing_underlays%rowtype;
  v_month text;
  v_ended_source_hash text;
begin
  -- A receipt already locked remains readable after a later source change.
  -- Requalify before taking financial locks on any new successful run.
  SELECT * INTO v_run FROM public.pricing_runs
  WHERE id=p_pricing_run_id AND company_id=p_company_id AND status='success';
  IF FOUND THEN v_ended_source_hash:=gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(p_company_id,v_run.billing_underlay_id); END IF;
  IF v_ended_source_hash IS NULL THEN
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_pricing_run_id::text,0));
  ELSIF NOT pg_try_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_pricing_run_id::text,0)) THEN
    RAISE EXCEPTION 'ended_supply_pricing_finance_busy' USING ERRCODE='55P03';
  END IF;
  IF v_ended_source_hash IS NULL THEN
  select * into v_run from public.pricing_runs where id=p_pricing_run_id and company_id=p_company_id for update;
  ELSE
  select * into v_run from public.pricing_runs where id=p_pricing_run_id and company_id=p_company_id for update NOWAIT;
  END IF;
  if not found then raise exception using errcode='P0002',message='pricing_run_not_found_for_tenant'; end if;
  if v_run.status not in ('success','locked') then raise exception using errcode='23514',message='only_successful_pricing_run_can_be_locked'; end if;
  IF v_ended_source_hash IS NULL THEN
  select * into v_underlay from public.billing_underlays where id=v_run.billing_underlay_id and company_id=p_company_id for update;
  ELSE
  select * into v_underlay from public.billing_underlays where id=v_run.billing_underlay_id and company_id=p_company_id for update NOWAIT;
  END IF;
  if not found then raise exception using errcode='P0002',message='pricing_underlay_not_found'; end if;
  v_month:=to_char(v_run.billing_period_start at time zone 'Europe/Stockholm','YYYY-MM');
  PERFORM gridex_locked_pricing_evidence.verify_money_receipt_v1(p_company_id,v_underlay.id,v_run.id,false);
  if v_run.status='locked' then
    return jsonb_build_object('pricing_run_id',v_run.id,'billing_underlay_id',v_underlay.id,'billing_month',v_month,'status','locked');
  end if;

  IF EXISTS (
    SELECT FROM public.customer_contracts c
    WHERE c.company_id=p_company_id AND c.id=v_underlay.contract_id AND c.status='terminated'
  ) AND (
    NOT gridex_billing_source.ordinary_ended_pricing_v1(v_underlay)
    OR NOT EXISTS (
      SELECT FROM gridex_billing_source.underlay_bindings current_binding
      WHERE current_binding.company_id=p_company_id AND current_binding.underlay_id=v_underlay.id
        AND current_binding.source_basis_hash=v_ended_source_hash
    )
  ) THEN
    RAISE EXCEPTION 'ended_supply_pricing_basis_required' USING ERRCODE='23514';
  END IF;

  insert into public.price_period_locks(company_id,billing_month,lock_scope,status,locked_by,locked_at)
  values(p_company_id,v_month,'pricing_preview','locked',p_actor_user_id,now())
  on conflict(company_id,billing_month,lock_scope) do update set status='locked',locked_by=excluded.locked_by,locked_at=excluded.locked_at;

  insert into public.contract_charge_ledger(
    company_id,customer_contract_id,component_key,event_key,pricing_run_id,amount_ex_vat,metadata
  )
  select p_company_id,v_underlay.contract_id,
    coalesce(nullif(l.metadata->>'component_key',''),l.line_type||':'||encode(digest(lower(l.description),'sha256'),'hex')),
    case
      when coalesce(l.metadata->>'lifecycle','')='event_only' then coalesce(nullif(l.metadata->>'billing_event_id',''),nullif(l.metadata->>'event',''),'event')
      else 'contract'
    end,v_run.id,l.amount_ex_vat,l.metadata
  from public.pricing_preview_lines l
  where l.pricing_run_id=v_run.id
    and coalesce(l.metadata->>'lifecycle','') in ('once_per_contract','one_time','event_only')
  on conflict(customer_contract_id,component_key,event_key) do nothing;

  update public.pricing_runs set status='locked',locked_at=now() where id=v_run.id;
  update public.billing_underlays set readiness_status='ready',updated_at=now()
  where id=v_underlay.id and company_id=p_company_id;
  return jsonb_build_object('pricing_run_id',v_run.id,'billing_underlay_id',v_underlay.id,'billing_month',v_month,'status','locked');
end
$$;
-- Local candidate. The transactional caller must first verify the locked price receipt.
CREATE FUNCTION gridex_invoice_groups.project_group_document_lines_v1(
  p_company_id uuid,
  p_projection jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $document_lines$
DECLARE
  source_count bigint;
  frozen_count bigint;
  result jsonb;
BEGIN
  IF p_company_id IS NULL OR
     p_projection->>'schema' IS DISTINCT FROM 'gridex_invoice_group_vat_v1' OR
     jsonb_typeof(p_projection->'lines') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invoice_group_calculation_changed' USING ERRCODE = '23514';
  END IF;

  WITH projected AS MATERIALIZED (
    SELECT *
    FROM jsonb_to_recordset(p_projection->'lines') AS value(
      "underlayId" uuid, "pricingRunId" uuid, "lineId" uuid, ordinal numeric,
      "netMinor" numeric, "vatRate" numeric, "vatMinor" numeric, "grossMinor" numeric
    )
  ), bound AS (
    SELECT p.*, line.description, line.quantity, line.unit, line.unit_price_ex_vat
    FROM projected p
    JOIN public.pricing_preview_lines line ON line.id = p."lineId"
      AND line.company_id = p_company_id
      AND line.billing_underlay_id = p."underlayId"
      AND line.pricing_run_id = p."pricingRunId"
    WHERE nullif(btrim(line.description),'') IS NOT NULL
      AND line.amount_ex_vat * 100 = p."netMinor"
      AND line.vat_rate = p."vatRate"
      AND p."netMinor" + p."vatMinor" = p."grossMinor"
  )
  SELECT (SELECT count(*) FROM projected), count(*),
    jsonb_agg(jsonb_build_object(
      'underlayId', "underlayId", 'pricingRunId', "pricingRunId",
      'lineId', "lineId", 'ordinal', ordinal, 'vatRate', "vatRate",
      'description', description, 'quantity', quantity::text, 'unit', unit,
      'unitPriceExVat', unit_price_ex_vat::text,
      'exVat', ("netMinor" * 0.01)::text,
      'vat', ("vatMinor" * 0.01)::text,
      'total', ("grossMinor" * 0.01)::text
    ) ORDER BY "underlayId", ordinal)
  INTO source_count, frozen_count, result
  FROM bound;

  IF source_count = 0 OR source_count <> frozen_count THEN
    RAISE EXCEPTION 'invoice_group_calculation_changed' USING ERRCODE = '23514';
  END IF;
  RETURN result;
END;
$document_lines$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.project_group_document_lines_v1(uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION public.gridex_prepare_consolidated_invoice_v1(p_company_id uuid, p_customer_id uuid, p_billing_month text, p_provider text, p_environment text, p_actor_user_id uuid, p_sources jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
  company public.companies%ROWTYPE;
  customer public.customers%ROWTYPE;
  source jsonb;
  underlay public.billing_underlays%ROWTYPE;
  contract public.customer_contracts%ROWTYPE;
  site public.customer_sites%ROWTYPE;
  point public.metering_points%ROWTYPE;
  price public.pricing_runs%ROWTYPE;
  terms numeric;
  source_terms numeric;
  billing_configuration jsonb;
  price_snapshot public.contract_price_snapshots%ROWTYPE;
  series_key text;
  delivery jsonb;
  agreed_delivery jsonb;
  agreed_currency text;
  agreed_channel text;
  month_start date;
  selected_ids uuid[];
  current_ids uuid[];
  site_ids uuid[] := '{}';
  previous gridex_invoice_groups.drafts%ROWTYPE;
  invoice_id uuid := gen_random_uuid();
  document_snapshot jsonb;
  saved_snapshot jsonb;
  native_money jsonb;
  native_lines jsonb := '[]';
  grouped_money jsonb;
  grouped_document_rows jsonb;
  calculation jsonb;
  sealed_count bigint;
  sealed_digest bytea;
  sources jsonb := '[]';
  intent jsonb;
  first_period date;
  last_period date;
  quantity numeric := 0;
  subtotal numeric := 0;
  vat numeric := 0;
  total numeric := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'invoice_group_service_role_required' USING ERRCODE='42501';
  END IF;
  IF p_company_id IS NULL OR p_customer_id IS NULL OR p_actor_user_id IS NULL OR
    coalesce(p_billing_month,'') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR
    nullif(p_provider,'') IS NULL OR coalesce(p_environment,'') NOT IN ('test','production') OR
    jsonb_typeof(p_sources) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invoice_group_input_invalid' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_sources) NOT BETWEEN 2 AND 100 THEN
    RAISE EXCEPTION 'invoice_group_source_count_invalid' USING ERRCODE='22023';
  END IF;
  month_start := (p_billing_month || '-01')::date;
  SELECT array_agg((value->>'underlayId')::uuid ORDER BY (value->>'underlayId')::uuid),
    jsonb_agg(value ORDER BY (value->>'underlayId')::uuid)
  INTO selected_ids,intent FROM jsonb_array_elements(p_sources);
  IF array_position(selected_ids,NULL) IS NOT NULL OR
    cardinality(selected_ids)<>(SELECT count(DISTINCT id) FROM unnest(selected_ids) id) THEN
    RAISE EXCEPTION 'invoice_group_source_count_invalid' USING ERRCODE='22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':invoice-group:' ||
    p_customer_id::text || ':' || p_billing_month,0));
  SELECT * INTO previous FROM gridex_invoice_groups.drafts d WHERE d.company_id=p_company_id AND
    d.customer_id=p_customer_id AND d.billing_month=p_billing_month;
  IF FOUND AND (previous.intent IS DISTINCT FROM intent OR previous.provider IS DISTINCT FROM p_provider OR
      previous.environment IS DISTINCT FROM p_environment) THEN
    RAISE EXCEPTION 'invoice_group_changed_replay' USING ERRCODE='23505';
  END IF;

  IF previous.invoice_id IS NOT NULL THEN
    SELECT i.calculation_snapshot INTO STRICT saved_snapshot FROM public.customer_invoices i
    WHERE i.company_id=p_company_id AND i.id=previous.invoice_id;
  END IF;

  SELECT * INTO company FROM public.companies WHERE id=p_company_id FOR SHARE;
  SELECT * INTO customer FROM public.customers WHERE id=p_customer_id AND company_id=p_company_id FOR SHARE;
  IF NOT FOUND OR company.invoice_export_target_system IS DISTINCT FROM p_provider OR
     company.billing_provider_environment IS DISTINCT FROM p_environment THEN
    RAISE EXCEPTION 'invoice_group_company_scope_mismatch' USING ERRCODE='23514';
  END IF;
  -- Rollout uses an explicit seller and existing series. Never auto-create an invoice series.
  IF company.billing_settings #>> '{invoice_profile,consolidation,issuer_company_id}' IS DISTINCT FROM p_company_id::text OR
     company.billing_settings #>> '{invoice_profile,consolidation,environment}' IS DISTINCT FROM p_environment THEN
    RAISE EXCEPTION 'invoice_group_issuer_series_missing' USING ERRCODE='23514';
  END IF;
  series_key := nullif(company.billing_settings #>> '{invoice_profile,consolidation,issuer_series_key}','');
  IF series_key IS NULL OR series_key IN ('application','contract') THEN
    RAISE EXCEPTION 'invoice_group_issuer_series_missing' USING ERRCODE='23514';
  END IF;

  SELECT array_agg(u.id ORDER BY u.id) INTO current_ids
  FROM public.billing_underlays u
  JOIN public.customer_contracts c ON c.company_id=u.company_id AND c.customer_id=u.customer_id
    AND c.id=coalesce(u.customer_contract_id,u.contract_id)
  WHERE u.company_id=p_company_id AND u.customer_id=p_customer_id
    AND u.underlay_year=extract(year from month_start) AND u.underlay_month=extract(month from month_start)
    AND c.consolidated_invoice IS TRUE AND u.energy_direction='consumption' AND u.settlement_type='invoice';
  IF current_ids IS DISTINCT FROM selected_ids THEN
    RAISE EXCEPTION 'invoice_group_selection_changed' USING ERRCODE='23514';
  END IF;

  -- Reserve the exact group before acquiring the native correction locks.
  FOR source IN SELECT value FROM jsonb_array_elements(intent) LOOP
    PERFORM gridex_invoice_groups.lock_source(p_company_id,(source->>'underlayId')::uuid);
  END LOOP;
  PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company_id,selected_ids);

  FOR source IN SELECT value FROM jsonb_array_elements(intent) LOOP
    SELECT * INTO underlay FROM public.billing_underlays u WHERE u.company_id=p_company_id AND
      u.customer_id=p_customer_id AND u.id=(source->>'underlayId')::uuid FOR SHARE;
    IF NOT FOUND OR underlay.status<>'validated' OR underlay.readiness_status IS DISTINCT FROM 'ready' OR
       coalesce(underlay.missing_values_count,0)<>0 OR underlay.total_kwh IS NULL OR
       underlay.billing_period_start IS NULL OR underlay.billing_period_end IS NULL OR
       underlay.energy_direction<>'consumption' OR underlay.settlement_type<>'invoice' OR
       underlay.underlay_year IS DISTINCT FROM extract(year from month_start)::int OR
       underlay.underlay_month IS DISTINCT FROM extract(month from month_start)::int THEN
      RAISE EXCEPTION 'invoice_group_source_not_ready' USING ERRCODE='23514';
    END IF;
    SELECT * INTO contract FROM public.customer_contracts c WHERE c.company_id=p_company_id AND c.customer_id=p_customer_id
      AND c.id=coalesce(underlay.customer_contract_id,underlay.contract_id) FOR SHARE;
    IF NOT FOUND OR contract.consolidated_invoice IS NOT TRUE OR contract.export_blocked OR
      (underlay.contract_id IS NOT NULL AND underlay.contract_id<>contract.id) OR
      (source->>'contractUpdatedAt')::timestamptz IS DISTINCT FROM contract.updated_at OR
      (source->>'customerBillingProfileRevision')::bigint IS DISTINCT FROM customer.billing_profile_revision THEN
      RAISE EXCEPTION 'invoice_group_customer_choice_changed' USING ERRCODE='23514';
    END IF;
    SELECT * INTO site FROM public.customer_sites s WHERE s.company_id=p_company_id AND s.customer_id=p_customer_id
      AND s.id=coalesce(underlay.customer_site_id,underlay.site_id) FOR SHARE;
    IF NOT FOUND OR (underlay.site_id IS NOT NULL AND underlay.site_id<>site.id) OR
      (contract.site_id IS NOT NULL AND contract.site_id<>site.id) OR
      (contract.customer_site_id IS NOT NULL AND contract.customer_site_id<>site.id) OR
      (source->>'siteUpdatedAt')::timestamptz IS DISTINCT FROM site.updated_at THEN
      RAISE EXCEPTION 'invoice_group_site_mismatch' USING ERRCODE='23514';
    END IF;
    SELECT * INTO point FROM public.metering_points m WHERE m.company_id=p_company_id AND m.customer_id=p_customer_id
      AND m.id=underlay.metering_point_id AND coalesce(m.customer_site_id,m.site_id)=site.id FOR SHARE;
    IF NOT FOUND OR (point.site_id IS NOT NULL AND point.site_id<>site.id) OR
      (contract.metering_point_id IS NOT NULL AND contract.metering_point_id<>point.id) THEN
      RAISE EXCEPTION 'invoice_group_site_mismatch' USING ERRCODE='23514';
    END IF;
    IF previous.invoice_id IS NULL OR saved_snapshot ? 'groupMoney' THEN
    SELECT * INTO price FROM public.pricing_runs r WHERE r.company_id=p_company_id AND r.billing_underlay_id=underlay.id
      AND r.id=(source->>'pricingRunId')::uuid AND r.status='locked' AND r.locked_at IS NOT NULL FOR UPDATE NOWAIT;
    ELSE
    SELECT * INTO price FROM public.pricing_runs r WHERE r.company_id=p_company_id AND r.billing_underlay_id=underlay.id
      AND r.id=(source->>'pricingRunId')::uuid AND r.status='locked' AND r.locked_at IS NOT NULL FOR SHARE;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_price_not_locked' USING ERRCODE='23514'; END IF;
    SELECT * INTO price_snapshot FROM public.contract_price_snapshots s WHERE s.company_id=p_company_id AND s.contract_id=contract.id AND
      s.id=coalesce(underlay.contract_price_snapshot_id,underlay.pricing_snapshot_id,contract.contract_price_snapshot_id) FOR SHARE;
    IF NOT FOUND OR price_snapshot.invoice_delivery_method IS NULL OR coalesce(price_snapshot.snapshot_hash,'')='' THEN
      RAISE EXCEPTION 'invoice_group_delivery_missing' USING ERRCODE='23514';
    END IF;
    billing_configuration := underlay.billing_configuration_snapshot;
    source_terms := nullif(billing_configuration #>> '{payment_terms,dueDays}','')::numeric;
    IF billing_configuration->>'schema' IS DISTINCT FROM 'billing_configuration_v1' OR
      billing_configuration->>'company_id' IS DISTINCT FROM p_company_id::text OR
      billing_configuration->>'customer_id' IS DISTINCT FROM p_customer_id::text OR
      billing_configuration->>'contract_id' IS DISTINCT FROM contract.id::text OR
      billing_configuration #>> '{provider,provider}' IS DISTINCT FROM p_provider OR
      billing_configuration #>> '{provider,environment}' IS DISTINCT FROM p_environment OR
      billing_configuration #>> '{payment_terms,defaulted}' IS DISTINCT FROM 'false' OR
      source_terms IS NULL OR source_terms<0 OR trunc(source_terms)<>source_terms OR
      underlay.billing_configuration_snapshot_sha256 IS NULL THEN
      RAISE EXCEPTION 'invoice_group_issuer_terms_missing' USING ERRCODE='23514';
    END IF;
    IF terms IS NOT NULL AND terms IS DISTINCT FROM source_terms THEN
      RAISE EXCEPTION 'invoice_group_terms_conflict' USING ERRCODE='23514';
    END IF;
    terms := source_terms;
    delivery := source->'delivery';
    IF delivery IS NULL OR nullif(delivery->>'recipient','') IS NULL OR
       delivery->>'recipient' IS DISTINCT FROM coalesce(nullif(btrim(contract.invoice_recipient),''),
         nullif(btrim(customer.full_name),''),nullif(btrim(customer.company_name),'')) OR
       (price_snapshot.invoice_delivery_method='email' AND (nullif(delivery->>'email','') IS NULL OR
         delivery->>'email' IS DISTINCT FROM coalesce(nullif(btrim(contract.invoice_email),''),nullif(btrim(customer.invoice_email),'')))) OR
       (price_snapshot.invoice_delivery_method='paper' AND (delivery->'postalAddress' IS NULL OR delivery->'postalAddress'='null')) OR
       price_snapshot.invoice_delivery_method NOT IN ('email','paper') THEN
      RAISE EXCEPTION 'invoice_group_delivery_missing' USING ERRCODE='23514';
    END IF;
    IF agreed_delivery IS NULL THEN
      agreed_delivery := delivery;
      agreed_currency := underlay.currency;
      agreed_channel := price_snapshot.invoice_delivery_method;
    ELSIF (agreed_delivery->>'recipient') IS DISTINCT FROM (delivery->>'recipient') THEN
      RAISE EXCEPTION 'invoice_group_recipient_conflict' USING ERRCODE='23514';
    ELSIF agreed_currency IS DISTINCT FROM underlay.currency THEN
      RAISE EXCEPTION 'invoice_group_currency_conflict' USING ERRCODE='23514';
    ELSIF agreed_channel IS DISTINCT FROM price_snapshot.invoice_delivery_method OR agreed_delivery IS DISTINCT FROM delivery THEN
      RAISE EXCEPTION 'invoice_group_channel_conflict' USING ERRCODE='23514';
    END IF;

    calculation := source->'calculation';
    IF jsonb_typeof(calculation) IS DISTINCT FROM 'object' OR
      calculation->>'billing_month' IS DISTINCT FROM p_billing_month OR
      calculation->>'billing_underlay_id' IS DISTINCT FROM underlay.id::text OR
      calculation->>'customer_contract_id' IS DISTINCT FROM contract.id::text OR
      calculation->>'pricing_run_id' IS DISTINCT FROM price.id::text OR
      calculation->>'period_start' IS DISTINCT FROM underlay.billing_period_start::text OR
      calculation->>'period_end' IS DISTINCT FROM underlay.billing_period_end::text OR
      calculation->>'billing_configuration_snapshot_sha256' IS DISTINCT FROM underlay.billing_configuration_snapshot_sha256 OR
      (calculation->>'contract_price_snapshot_hash') IS DISTINCT FROM price_snapshot.snapshot_hash OR
      (calculation->>'contract_price_snapshot_id') IS DISTINCT FROM price_snapshot.id::text OR
      (calculation->>'price_area') IS DISTINCT FROM coalesce(underlay.price_area,contract.price_area_used) OR
      coalesce(calculation->>'price_area','') NOT IN ('SE1','SE2','SE3','SE4') OR
      (calculation->>'total_kwh')::numeric IS DISTINCT FROM underlay.total_kwh OR
      (calculation->>'subtotal_sek_ex_vat')::numeric IS DISTINCT FROM price.total_ex_vat OR
      (calculation->>'vat_sek')::numeric IS DISTINCT FROM price.vat_amount OR
      (calculation->>'total_sek_inc_vat')::numeric IS DISTINCT FROM price.total_inc_vat THEN
      RAISE EXCEPTION 'invoice_group_calculation_changed' USING ERRCODE='23514';
    END IF;
    -- Persisted pricing-core amounts are SEK. A display currency on the
    -- underlay is no authority to relabel those locked numbers.
    IF underlay.currency IS DISTINCT FROM 'SEK' OR
      jsonb_typeof(calculation->'pricing_lines') IS DISTINCT FROM 'array' OR
      jsonb_array_length(calculation->'pricing_lines')=0 OR
      EXISTS(SELECT FROM jsonb_array_elements(calculation->'pricing_lines') l
             WHERE l->>'currency' IS DISTINCT FROM underlay.currency) THEN
      RAISE EXCEPTION 'invoice_group_locked_currency_mismatch' USING ERRCODE='23514';
    END IF;
    IF previous.invoice_id IS NULL THEN
      PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company_id,underlay.id);
      SELECT s.evidence_count, s.evidence_digest INTO sealed_count, sealed_digest
        FROM gridex_locked_pricing_evidence.run_seals s
        WHERE s.company_id=p_company_id AND s.underlay_id=underlay.id AND s.run_id=price.id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'proof_authoritative_seal_missing' USING ERRCODE='55000';
      END IF;
      IF jsonb_typeof(calculation->'interval_evidence') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'proof_evidence_count_mismatch' USING ERRCODE='55000';
      END IF;
      IF jsonb_array_length(calculation->'interval_evidence') <> sealed_count THEN
        RAISE EXCEPTION 'proof_evidence_count_mismatch' USING ERRCODE='55000';
      END IF;
      IF gridex_locked_pricing_evidence.seal_digest(
        p_company_id,underlay.id,price.id,calculation->'interval_evidence'
      ) IS DISTINCT FROM sealed_digest THEN
        RAISE EXCEPTION 'proof_evidence_digest_mismatch' USING ERRCODE='55000';
      END IF;
    END IF;

    PERFORM gridex_billing_source.require_underlay_v1(p_company_id,underlay.id);
    PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company_id,underlay.id);
    IF EXISTS(SELECT FROM public.invoice_export_items e WHERE e.company_id=p_company_id AND
        e.billing_underlay_id=underlay.id AND e.status<>'cancelled') OR
      EXISTS(SELECT FROM public.billing_export_run_items e WHERE e.company_id=p_company_id AND
        e.billing_underlay_id=underlay.id AND e.status<>'blocked') OR
      EXISTS(SELECT FROM public.customer_invoices i WHERE i.company_id=p_company_id AND
        i.billing_underlay_id=underlay.id AND i.status<>'cancelled') OR
      EXISTS(SELECT FROM gridex_invoice_groups.sources s WHERE s.company_id=p_company_id AND s.billing_underlay_id=underlay.id AND s.invoice_id IS DISTINCT FROM previous.invoice_id) THEN
      RAISE EXCEPTION 'invoice_group_source_already_reserved' USING ERRCODE='23505';
    END IF;
    site_ids := array_append(site_ids,site.id);
    first_period := least(first_period,underlay.billing_period_start);
    last_period := greatest(last_period,underlay.billing_period_end);
    quantity := quantity+underlay.total_kwh;
    IF previous.invoice_id IS NULL OR saved_snapshot ? 'groupMoney' THEN
      native_money := gridex_locked_pricing_evidence.verify_money_receipt_v1(p_company_id,underlay.id,price.id,true);
      IF native_money IS NULL THEN
        RAISE EXCEPTION 'invoice_group_price_money_receipt_required' USING ERRCODE='23514';
      END IF;
      native_lines := native_lines || (native_money->'lines');
    END IF;
    subtotal := subtotal+price.total_ex_vat;
    vat := vat+price.vat_amount;
    total := total+price.total_inc_vat;
    sources := sources || jsonb_build_array(jsonb_build_object(
      'underlayId',underlay.id,'siteId',site.id,'meteringPointId',point.id,'pricingRunId',price.id,
      'contractId',contract.id,'periodStart',underlay.billing_period_start,'periodEnd',underlay.billing_period_end,
      'currency',underlay.currency,'calculation',calculation));
  END LOOP;
  IF (SELECT count(DISTINCT id) FROM unnest(site_ids) id)<2 THEN
    RAISE EXCEPTION 'invoice_group_distinct_sites_required' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM public.company_number_sequences s
    WHERE s.company_id=p_company_id AND s.sequence_key=series_key FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_issuer_series_missing' USING ERRCODE='23514'; END IF;
  IF previous.invoice_id IS NULL OR saved_snapshot ? 'groupMoney' THEN
    grouped_money := gridex_invoice_groups.project_invoice_group_vat_v1(native_lines);
    grouped_document_rows := gridex_invoice_groups.project_group_document_lines_v1(p_company_id,grouped_money);
    subtotal := (grouped_money->>'netMinor')::numeric * 0.01;
    vat := (grouped_money->>'vatMinor')::numeric * 0.01;
    total := (grouped_money->>'grossMinor')::numeric * 0.01;
    IF previous.invoice_id IS NOT NULL AND (
        saved_snapshot->'groupMoney' IS DISTINCT FROM grouped_money OR
        saved_snapshot->'groupDocumentLines' IS DISTINCT FROM grouped_document_rows
    ) THEN
      RAISE EXCEPTION 'invoice_group_calculation_changed' USING ERRCODE='23514';
    END IF;
  END IF;
  IF previous.invoice_id IS NOT NULL THEN
    RETURN jsonb_build_object('invoice_id',previous.invoice_id,'existing',true);
  END IF;

  document_snapshot := jsonb_build_object('schema','gridex_consolidated_invoice_calculation_v1',
    'billingMonth',p_billing_month,'paymentTermsDueDays',terms,'deliveryChannel',agreed_channel,
    'sources',sources,'groupMoney',grouped_money,'groupDocumentLines',grouped_document_rows);
  INSERT INTO public.customer_invoices(id,company_id,customer_id,invoice_reference,
    period_start,period_end,total_kwh,consumption_kwh,amount_ex_vat,vat_amount,amount_inc_vat,currency,status,
    source_system,created_by,calculation_snapshot,calculation_snapshot_sha256,metadata)
  VALUES(invoice_id,p_company_id,p_customer_id,public.gridex_new_public_resource_reference('invoice'),
    first_period,last_period,quantity,quantity,subtotal,vat,total,agreed_currency,'draft',
    'invoice_group_v1',p_actor_user_id,document_snapshot,encode(extensions.digest(document_snapshot::text,'sha256'),'hex'),
    jsonb_build_object('approval',jsonb_build_object('status','pending_review'),'consolidated',true));
  INSERT INTO gridex_invoice_groups.drafts VALUES
    (p_company_id,p_customer_id,p_billing_month,p_provider,p_environment,invoice_id,intent);
  INSERT INTO gridex_invoice_groups.sources
    SELECT p_company_id,(value->>'underlayId')::uuid,invoice_id,value FROM jsonb_array_elements(sources);
  RETURN jsonb_build_object('invoice_id',invoice_id,'existing',false);
END
$_$;

CREATE OR REPLACE FUNCTION gridex_invoice_groups.freeze_customer_document() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  scoped_issue gridex_invoice_groups.issue_outcomes%ROWTYPE;
  source_row gridex_invoice_groups.sources%ROWTYPE;
  facility text;
  calculation jsonb;
  price_lines jsonb;
  site_money jsonb;
  site_net text;
  site_vat text;
  site_gross text;
  sites jsonb := '[]';
  frozen bytea;
  projected integer;
BEGIN
 IF NEW.source_system IS DISTINCT FROM 'invoice_group_v1' OR OLD.status<>'draft' OR NEW.status<>'issued' THEN RETURN NEW; END IF;
 SELECT * INTO scoped_issue FROM gridex_invoice_groups.issue_outcomes o
 WHERE o.company_id=NEW.company_id AND o.invoice_id=NEW.id AND o.outcome='issued' AND o.number=NEW.invoice_number;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_issue_document_receipt_missing' USING ERRCODE='23514'; END IF;

 IF NEW.calculation_snapshot ? 'groupMoney' AND (
     (NEW.calculation_snapshot#>>'{groupMoney,netMinor}')::numeric * 0.01 IS DISTINCT FROM NEW.amount_ex_vat OR
     (NEW.calculation_snapshot#>>'{groupMoney,vatMinor}')::numeric * 0.01 IS DISTINCT FROM NEW.vat_amount OR
     (NEW.calculation_snapshot#>>'{groupMoney,grossMinor}')::numeric * 0.01 IS DISTINCT FROM NEW.amount_inc_vat
 ) THEN
   RAISE EXCEPTION 'invoice_group_calculation_changed' USING ERRCODE='23514';
 END IF;

 FOR source_row IN SELECT * FROM gridex_invoice_groups.sources s
   WHERE s.company_id=NEW.company_id AND s.invoice_id=NEW.id ORDER BY s.billing_underlay_id LOOP
   SELECT site.facility_reference INTO facility FROM public.customer_sites site
   WHERE site.company_id=NEW.company_id AND site.customer_id=NEW.customer_id
     AND site.id=(source_row.snapshot->>'siteId')::uuid FOR SHARE;
   calculation := source_row.snapshot->'calculation';
   IF NULLIF(facility,'') IS NULL OR jsonb_typeof(calculation->'pricing_lines') IS DISTINCT FROM 'array' OR
     jsonb_array_length(calculation->'pricing_lines')=0 THEN
     RAISE EXCEPTION 'invoice_group_issue_document_source_missing' USING ERRCODE='23514';
   END IF;
   IF NEW.calculation_snapshot ? 'groupMoney' THEN
     SELECT m INTO STRICT site_money
     FROM jsonb_array_elements(NEW.calculation_snapshot#>'{groupMoney,sources}') AS money(m)
     WHERE (m->>'underlayId')::uuid=source_row.billing_underlay_id
       AND m->>'pricingRunId'=source_row.snapshot->>'pricingRunId';
     SELECT jsonb_agg(
       (line - ARRAY['lineId','ordinal','underlayId','pricingRunId'])
         || jsonb_build_object('vatRate',line->>'vatRate')
       ORDER BY (line->>'ordinal')::numeric
     ) INTO price_lines
     FROM jsonb_array_elements(NEW.calculation_snapshot->'groupDocumentLines') AS lines(line)
     WHERE (line->>'underlayId')::uuid=source_row.billing_underlay_id
       AND line->>'pricingRunId'=source_row.snapshot->>'pricingRunId';
     IF price_lines IS NULL THEN
       RAISE EXCEPTION 'invoice_group_issue_document_price_invalid' USING ERRCODE='23514';
     END IF;
     site_net := ((site_money->>'netMinor')::numeric * 0.01)::text;
     site_vat := ((site_money->>'vatMinor')::numeric * 0.01)::text;
     site_gross := ((site_money->>'grossMinor')::numeric * 0.01)::text;
   ELSE
     SELECT jsonb_agg(jsonb_build_object(
         'description',line.value->>'componentLabel','quantity',line.value->>'quantity',
         'unit',line.value->>'calculationUnit','unitPriceExVat',line.value->>'valueAmount',
         'exVat',line.value->>'amountSekExVat','vat',line.value->>'vatAmount','total',line.value->>'amountIncVat')
         ORDER BY line.ordinality)
     INTO price_lines FROM jsonb_array_elements(calculation->'pricing_lines') WITH ORDINALITY line(value,ordinality)
     WHERE nullif(line.value->>'componentLabel','') IS NOT NULL AND jsonb_typeof(line.value->'amountIncVat')='number'
       AND jsonb_typeof(line.value->'vatAmount')='number' AND jsonb_typeof(line.value->'amountSekExVat')='number';
     IF price_lines IS NULL OR jsonb_array_length(price_lines)<>jsonb_array_length(calculation->'pricing_lines') THEN
       RAISE EXCEPTION 'invoice_group_issue_document_price_invalid' USING ERRCODE='23514';
     END IF;
     site_net := calculation->>'subtotal_sek_ex_vat';
     site_vat := calculation->>'vat_sek';
     site_gross := calculation->>'total_sek_inc_vat';
   END IF;
   sites := sites || jsonb_build_array(jsonb_build_object(
      'facilityReference',facility,'sourceReference',gridex_invoice_groups.public_source_reference(NEW.company_id,source_row.billing_underlay_id),
      'periodStart',source_row.snapshot->>'periodStart','periodEnd',source_row.snapshot->>'periodEnd',
      'priceArea',calculation->>'price_area','quantityKwh',calculation->>'total_kwh',
      'amountExVat',site_net,'vatAmount',site_vat,
      'amountIncVat',site_gross,'pricing',price_lines));
 END LOOP;
 IF jsonb_array_length(sites)<2 THEN RAISE EXCEPTION 'invoice_group_issue_document_source_missing' USING ERRCODE='23514'; END IF;
 frozen := convert_to(jsonb_build_object(
   'format','gridex_customer_group_invoice_v1','invoiceReference',NEW.invoice_reference,'invoiceNumber',NEW.invoice_number,
   'issuedDate',(scoped_issue.effective_at AT TIME ZONE 'Europe/Stockholm')::date,'dueDate',NEW.due_date,
   'currency',NEW.currency,'quantityKwh',NEW.total_kwh::text,'amountExVat',NEW.amount_ex_vat::text,
   'vatAmount',NEW.vat_amount::text,'amountIncVat',NEW.amount_inc_vat::text,'sites',sites)::text,'UTF8');
 INSERT INTO gridex_invoice_groups.customer_documents(company_id,invoice_id,customer_id,body,body_sha256)
 VALUES(NEW.company_id,NEW.id,NEW.customer_id,frozen,encode(sha256(frozen),'hex'));
 -- Project genuine issuance to every reserved underlay using the existing
 -- customer invoice status semantics, without inventing a singleton run.
 UPDATE public.billing_underlays u SET invoice_readiness_status='invoiced',
   invoice_export_locked_at=coalesce(u.invoice_export_locked_at,scoped_issue.effective_at),
   updated_at=scoped_issue.effective_at
 FROM gridex_invoice_groups.sources s
 WHERE s.company_id=NEW.company_id AND s.invoice_id=NEW.id AND u.id=s.billing_underlay_id
   AND u.company_id=NEW.company_id AND u.customer_id=NEW.customer_id;
 GET DIAGNOSTICS projected=ROW_COUNT;
 IF projected<>jsonb_array_length(sites) THEN RAISE EXCEPTION 'invoice_group_issue_source_projection_missing' USING ERRCODE='23514'; END IF;

 RETURN NEW;
END
$$;
CREATE OR REPLACE FUNCTION gridex_invoice_groups.verified_neutral_file_source(p_company uuid, p_invoice uuid, p_issue_hash text) RETURNS gridex_invoice_groups.customer_documents
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE source_id uuid;
DECLARE evidence_count integer;
DECLARE body_source_count integer;
DECLARE copy gridex_invoice_groups.customer_documents%ROWTYPE;
DECLARE parsed jsonb;
DECLARE witness record;
BEGIN
  SELECT d AS document, i.invoice_number, i.invoice_reference, i.currency, i.amount_inc_vat, i.calculation_snapshot INTO witness
  FROM gridex_invoice_groups.customer_documents d
  JOIN gridex_invoice_groups.issue_outcomes o ON o.company_id=d.company_id AND o.invoice_id=d.invoice_id
  JOIN public.customer_invoices i ON i.company_id=d.company_id AND i.id=d.invoice_id AND i.customer_id=d.customer_id
  WHERE d.company_id=p_company AND d.invoice_id=p_invoice AND o.outcome='issued'
    AND o.review_hash=p_issue_hash AND o.number=i.invoice_number AND i.source_system='invoice_group_v1'
    AND i.status IN ('issued','sent','paid','overdue','credited');
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_file_not_issued' USING ERRCODE='23514'; END IF;

  copy:=witness.document;
  PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company,NULL,p_invoice);
  FOR source_id IN SELECT s.billing_underlay_id FROM gridex_invoice_groups.sources s
    WHERE s.company_id=p_company AND s.invoice_id=p_invoice ORDER BY s.billing_underlay_id LOOP
    PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company,source_id);
  END LOOP;
  parsed:=convert_from(copy.body,'UTF8')::jsonb;
  IF copy.body_sha256 IS DISTINCT FROM encode(sha256(copy.body),'hex') OR
    parsed->>'format' IS DISTINCT FROM 'gridex_customer_group_invoice_v1' OR
    parsed->>'invoiceNumber' IS DISTINCT FROM witness.invoice_number OR
    parsed->>'invoiceReference' IS DISTINCT FROM witness.invoice_reference OR
    parsed->>'currency' IS DISTINCT FROM witness.currency OR
    parsed->>'amountIncVat' IS DISTINCT FROM witness.amount_inc_vat::text OR
    jsonb_typeof(parsed->'sites') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invoice_group_file_source_invalid' USING ERRCODE='23514';
  END IF;
  SELECT count(*)::integer INTO evidence_count FROM gridex_invoice_groups.sources s
    WHERE s.company_id=p_company AND s.invoice_id=p_invoice;
  SELECT count(DISTINCT part->>'sourceReference')::integer INTO body_source_count
    FROM jsonb_array_elements(parsed->'sites') part
    JOIN gridex_invoice_groups.sources s ON s.company_id=p_company AND s.invoice_id=p_invoice
      AND part->>'sourceReference'=gridex_invoice_groups.public_source_reference(p_company,s.billing_underlay_id)
      AND part->>'periodStart'=s.snapshot->>'periodStart' AND part->>'periodEnd'=s.snapshot->>'periodEnd'
      AND part->>'quantityKwh'=s.snapshot#>>'{calculation,total_kwh}'
    WHERE CASE WHEN witness.calculation_snapshot ? 'groupMoney' THEN EXISTS(
      SELECT FROM jsonb_array_elements(witness.calculation_snapshot#>'{groupMoney,sources}') AS money(value)
      WHERE money.value->>'underlayId'=s.billing_underlay_id::text
        AND money.value->>'pricingRunId'=s.snapshot->>'pricingRunId'
        AND part->>'amountExVat'=((money.value->>'netMinor')::numeric*0.01)::text
        AND part->>'vatAmount'=((money.value->>'vatMinor')::numeric*0.01)::text
        AND part->>'amountIncVat'=((money.value->>'grossMinor')::numeric*0.01)::text
      ) ELSE part->>'amountIncVat'=s.snapshot#>>'{calculation,total_sek_inc_vat}' END;
  IF evidence_count<2 OR evidence_count<>body_source_count OR evidence_count<>jsonb_array_length(parsed->'sites') THEN
    RAISE EXCEPTION 'invoice_group_file_source_invalid' USING ERRCODE='23514';
  END IF;
  RETURN copy;
END
$$;

CREATE OR REPLACE FUNCTION public.gridex_list_consolidated_invoice_reviews_v1(p_company_id uuid, p_billing_month text, p_customer_id uuid DEFAULT NULL::uuid, p_after_invoice_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE items jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'invoice_group_service_role_required' USING ERRCODE='42501';
  END IF;
  IF p_company_id IS NULL OR coalesce(p_billing_month,'') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'invoice_group_review_scope_invalid' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
       'companyId',g.company_id,'invoiceId',g.invoice_id,'customerId',g.customer_id,'billingMonth',g.billing_month,
       'customerName',coalesce(nullif(c.full_name,''),nullif(c.company_name,''),nullif(c.name,''),c.customer_number),
       'reviewHash',gridex_invoice_groups.review_hash(g.company_id,g.invoice_id,g.billing_month,
           g.provider,g.environment,i.calculation_snapshot,g.intent),
       'status',CASE WHEN o.outcome='cancelled' THEN 'cancelled' WHEN i.status='draft' THEN CASE WHEN a.invoice_id IS NULL THEN 'pending_review' ELSE 'approved' END ELSE i.status END,
       'canIssue',i.status='draft' AND a.invoice_id IS NOT NULL AND o.invoice_id IS NULL
         AND gridex_invoice_groups.qualified_internal_series(g.company_id,g.environment) IS NOT NULL,
       'invoiceNumber',i.invoice_number,'currency',i.currency,'totalAmount',i.amount_inc_vat,
       'sources',(SELECT jsonb_agg(jsonb_build_object(
           'underlayId',s.billing_underlay_id,'siteId',s.snapshot->>'siteId','facilityReference',site.facility_reference,
           'priceArea',s.snapshot#>>'{calculation,price_area}','periodStart',s.snapshot->>'periodStart',
           'periodEnd',s.snapshot->>'periodEnd','quantityKwh',s.snapshot#>'{calculation,total_kwh}',
           'totalAmount',CASE WHEN i.calculation_snapshot ? 'groupMoney' THEN (
             SELECT to_jsonb((money.value->>'grossMinor')::numeric*0.01)
             FROM jsonb_array_elements(i.calculation_snapshot#>'{groupMoney,sources}') AS money(value)
             WHERE money.value->>'underlayId'=s.billing_underlay_id::text
               AND money.value->>'pricingRunId'=s.snapshot->>'pricingRunId'
           ) ELSE s.snapshot#>'{calculation,total_sek_inc_vat}' END
         ) ORDER BY s.billing_underlay_id)
         FROM gridex_invoice_groups.sources s LEFT JOIN public.customer_sites site
           ON site.company_id=s.company_id AND site.customer_id=g.customer_id AND site.id=(s.snapshot->>'siteId')::uuid
         WHERE s.company_id=g.company_id AND s.invoice_id=g.invoice_id))
    ORDER BY g.invoice_id),'[]')
  INTO items
  FROM (
    SELECT * FROM gridex_invoice_groups.drafts d WHERE d.company_id=p_company_id AND d.billing_month=p_billing_month
      AND (p_customer_id IS NULL OR d.customer_id=p_customer_id)
      AND (p_after_invoice_id IS NULL OR d.invoice_id>p_after_invoice_id)
    ORDER BY d.invoice_id LIMIT 21
  ) g
  JOIN public.customer_invoices i ON i.company_id=g.company_id AND i.id=g.invoice_id AND i.customer_id=g.customer_id
  JOIN public.customers c ON c.company_id=g.company_id AND c.id=g.customer_id
  LEFT JOIN gridex_invoice_groups.approvals a ON a.company_id=g.company_id AND a.invoice_id=g.invoice_id
  LEFT JOIN gridex_invoice_groups.issue_outcomes o ON o.company_id=g.company_id AND o.invoice_id=g.invoice_id;
  SELECT coalesce(jsonb_agg(row ORDER BY row->>'invoiceId'),'[]'::jsonb) INTO items FROM (
    SELECT row FROM jsonb_array_elements(items || gridex_billing_source.list_test_price_series_reviews_v1(
      p_company_id,p_billing_month,p_customer_id,p_after_invoice_id)) row ORDER BY row->>'invoiceId' LIMIT 21
  ) combined;
  RETURN items;
END
$_$;

CREATE FUNCTION gridex_billing_source.project_price_series_money_v1(
  p_reservation gridex_billing_source.price_series_reservations
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $money$
DECLARE
  member record;
  receipt jsonb;
  rows_for_invoice jsonb := '[]';
  projection jsonb;
  document_lines jsonb;
  periods jsonb;
  member_count integer := 0;
BEGIN
  FOR member IN
    SELECT m.billing_underlay_id,m.pricing_run_id,
      p_reservation.basis->'members'->(m.ordinal-1) AS frozen
    FROM gridex_billing_source.price_series_reservation_members m
    WHERE (m.company_id,m.reservation_id)=(p_reservation.company_id,p_reservation.id)
    ORDER BY m.billing_underlay_id
  LOOP
    IF (member.frozen->>'underlayId',member.frozen->>'pricingRunId') IS DISTINCT FROM
       (member.billing_underlay_id::text,member.pricing_run_id::text) THEN
      RAISE EXCEPTION 'invoice_price_series_money_basis_changed' USING ERRCODE='23514';
    END IF;
    receipt:=gridex_locked_pricing_evidence.verify_money_receipt_v1(
      p_reservation.company_id,member.billing_underlay_id,member.pricing_run_id,true);
    IF receipt IS NULL OR (member.frozen->>'amountExVat')::numeric<0 OR (
      (receipt->>'netMinor')::numeric,(receipt->>'vatMinor')::numeric,(receipt->>'grossMinor')::numeric
    ) IS DISTINCT FROM (
      (member.frozen->>'amountExVat')::numeric*100,(member.frozen->>'lockedVatAmount')::numeric*100,
      (member.frozen->>'lockedAmountIncVat')::numeric*100
    ) THEN
      RAISE EXCEPTION 'invoice_price_series_accounting_review_required' USING ERRCODE='23514';
    END IF;
    rows_for_invoice:=rows_for_invoice||(receipt->'lines');
    member_count:=member_count+1;
  END LOOP;
  IF member_count<2 OR member_count IS DISTINCT FROM jsonb_array_length(p_reservation.basis->'members') THEN
    RAISE EXCEPTION 'invoice_price_series_money_basis_changed' USING ERRCODE='23514';
  END IF;
  projection:=gridex_invoice_groups.project_invoice_group_vat_v1(rows_for_invoice);
  IF (projection->>'netMinor')::numeric IS DISTINCT FROM (p_reservation.basis->>'amountExVat')::numeric*100 THEN
    RAISE EXCEPTION 'invoice_price_series_money_basis_changed' USING ERRCODE='23514';
  END IF;

  document_lines:=gridex_invoice_groups.project_group_document_lines_v1(p_reservation.company_id,projection);
  SELECT jsonb_agg(jsonb_build_object(
    'facilityReference',site.facility_reference,
    'sourceReference',gridex_invoice_groups.public_source_reference(m.company_id,m.billing_underlay_id),
    'periodStartAt',frozen.value->>'from',
    'periodEndExclusiveAt',frozen.value->>'until',
    'periodStartDate',((frozen.value->>'from')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,
    'periodEndExclusiveDate',((frozen.value->>'until')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,
    'lastIncludedDate',(((frozen.value->>'until')::timestamptz-interval '1 microsecond') AT TIME ZONE 'Europe/Stockholm')::date,
    'priceArea',u.price_area,'quantityKwh',frozen.value->>'quantityKwh',
    'amountExVat',round(amount."netMinor"/100,2)::text,
    'vatAmount',round(amount."vatMinor"/100,2)::text,
    'amountIncVat',round(amount."grossMinor"/100,2)::text,'pricing',lines.pricing
  ) ORDER BY m.ordinal) INTO periods
  FROM gridex_billing_source.price_series_reservation_members m
  JOIN public.billing_underlays u ON (u.company_id,u.id)=(m.company_id,m.billing_underlay_id)
  JOIN public.customer_sites site ON (site.company_id,site.customer_id,site.id)=
    (p_reservation.company_id,p_reservation.customer_id,p_reservation.site_id)
  JOIN jsonb_to_recordset(projection->'sources') AS amount(
    "underlayId" uuid,"pricingRunId" uuid,"netMinor" numeric,"vatMinor" numeric,"grossMinor" numeric
  ) ON (amount."underlayId",amount."pricingRunId")=(m.billing_underlay_id,m.pricing_run_id)
  CROSS JOIN LATERAL (SELECT p_reservation.basis->'members'->(m.ordinal-1) AS value) frozen
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(
      (line-'underlayId'-'pricingRunId'-'lineId'-'ordinal'-'vatRate')
      ||jsonb_build_object('vatRate',line->>'vatRate')
      ORDER BY (line->>'ordinal')::bigint
    ) AS pricing
    FROM jsonb_array_elements(document_lines) AS rows(line)
    WHERE (line->>'underlayId',line->>'pricingRunId')=(m.billing_underlay_id::text,m.pricing_run_id::text)
  ) lines
  WHERE (m.company_id,m.reservation_id)=(p_reservation.company_id,p_reservation.id)
    AND jsonb_array_length(lines.pricing)>0
    AND btrim(site.facility_reference)<>'' AND u.price_area IN ('SE1','SE2','SE3','SE4');

  IF jsonb_array_length(periods) IS DISTINCT FROM member_count THEN
    RAISE EXCEPTION 'invoice_group_issue_document_source_missing' USING ERRCODE='23514';
  END IF;
  RETURN jsonb_build_object('projection',projection,'periods',periods);
END;
$money$;

CREATE FUNCTION gridex_billing_source.verify_price_series_money_v1(
  p_reservation gridex_billing_source.price_series_reservations,p_snapshot jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $verify$
DECLARE
  refreshed jsonb;
BEGIN
  IF p_snapshot->>'schema'='gridex_same_meter_price_series_invoice_test_v1' AND NOT (p_snapshot ? 'money') THEN
    RETURN NULL;
  END IF;
  IF p_snapshot->>'schema' IS DISTINCT FROM 'gridex_same_meter_price_series_invoice_test_v2' THEN
    RAISE EXCEPTION 'invoice_price_series_money_basis_changed' USING ERRCODE='23514';
  END IF;
  refreshed:=gridex_billing_source.project_price_series_money_v1(p_reservation);
  IF p_snapshot->'money' IS DISTINCT FROM refreshed
    OR (p_snapshot->>'vatAmount')::numeric*100 IS DISTINCT FROM (refreshed#>>'{projection,vatMinor}')::numeric
    OR (p_snapshot->>'amountIncVat')::numeric*100 IS DISTINCT FROM (refreshed#>>'{projection,grossMinor}')::numeric THEN
    RAISE EXCEPTION 'invoice_price_series_money_basis_changed' USING ERRCODE='23514';
  END IF;
  RETURN refreshed->'periods';
END;
$verify$;

REVOKE ALL ON FUNCTION
  gridex_billing_source.project_price_series_money_v1(gridex_billing_source.price_series_reservations),
  gridex_billing_source.verify_price_series_money_v1(gridex_billing_source.price_series_reservations,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
DO $preflight$
BEGIN
  IF encode(sha256(convert_to((SELECT prosrc FROM pg_proc WHERE oid='gridex_billing_source.prepare_test_price_series_invoice_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure),'UTF8')),'hex')
       IS DISTINCT FROM '7f47aba57eae8bd58ab2439ece8050a2cf38bc10f7d6a013404981ff84abec91' THEN
    RAISE EXCEPTION 'price_series_money_predecessor_changed';
  END IF;
END;
$preflight$;
CREATE OR REPLACE FUNCTION gridex_billing_source.prepare_test_price_series_invoice_v1(p_company uuid, p_actor uuid, p_customer uuid, p_contract uuid, p_site uuid, p_point uuid, p_month text, p_expected jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  token jsonb;
  reservation gridex_billing_source.price_series_reservations%ROWTYPE;
  draft gridex_billing_source.price_series_invoice_drafts%ROWTYPE;
  new_invoice uuid:=gen_random_uuid();
  snapshot jsonb;
  snapshot_hash text;
  tax numeric;
  gross numeric;
  money jsonb;
BEGIN
  PERFORM gridex_billing_source.require_test_price_series_actor_v1(p_company,p_actor);
  token:=gridex_billing_source.reserve_price_series_v1(p_company,p_customer,p_contract,p_site,p_point,p_month,p_expected);
  IF EXISTS(SELECT 1 FROM public.customer_contracts c WHERE c.company_id=p_company AND c.id=p_contract
    AND (c.consolidated_invoice IS TRUE OR c.export_blocked IS TRUE)) THEN
    RAISE EXCEPTION 'invoice_price_series_separate_billing_required' USING ERRCODE='23514';
  END IF;
  SELECT * INTO STRICT reservation FROM gridex_billing_source.price_series_reservations r
    WHERE r.company_id=p_company AND r.id=(token->>'id')::uuid FOR UPDATE;
  SELECT * INTO draft FROM gridex_billing_source.price_series_invoice_drafts d
    WHERE d.company_id=p_company AND d.reservation_id=reservation.id;
  IF FOUND THEN
    RETURN jsonb_build_object('invoiceId',draft.invoice_id,'reservationId',reservation.id,'reviewHash',draft.review_hash,'existing',true);
  END IF;

  PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company,ARRAY(
    SELECT m.billing_underlay_id FROM gridex_billing_source.price_series_reservation_members m
    WHERE m.company_id=p_company AND m.reservation_id=reservation.id ORDER BY m.ordinal));
  PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company,m.billing_underlay_id)
    FROM gridex_billing_source.price_series_reservation_members m WHERE m.company_id=p_company AND m.reservation_id=reservation.id;

  money:=gridex_billing_source.project_price_series_money_v1(reservation);
  tax:=round((money#>>'{projection,vatMinor}')::numeric/100,2);
  gross:=round((money#>>'{projection,grossMinor}')::numeric/100,2);
  snapshot:=jsonb_build_object('schema','gridex_same_meter_price_series_invoice_test_v2',
    'reservationId',reservation.id,'basisSha256',reservation.basis_sha256,'basis',reservation.basis,
    'vatAmount',tax,'amountIncVat',gross,'money',money);
  snapshot_hash:=encode(sha256(convert_to(snapshot::text,'UTF8')),'hex');
  INSERT INTO public.customer_invoices(id,company_id,customer_id,contract_id,customer_contract_id,invoice_reference,
    period_start,period_end,total_kwh,consumption_kwh,amount_ex_vat,vat_amount,amount_inc_vat,currency,status,
    source_system,created_by,calculation_snapshot,calculation_snapshot_sha256)
  VALUES(new_invoice,p_company,p_customer,p_contract,p_contract,public.gridex_new_public_resource_reference('invoice'),
    ((reservation.basis#>>'{members,0,from}')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,
    ((reservation.basis#>>'{members,-1,until}')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,
    (reservation.basis->>'quantityKwh')::numeric,(reservation.basis->>'quantityKwh')::numeric,
    (reservation.basis->>'amountExVat')::numeric,tax,gross,'SEK','draft','invoice_price_series_test_v1',p_actor,snapshot,snapshot_hash);
  INSERT INTO gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  VALUES(p_company,reservation.id,new_invoice,encode(sha256(convert_to(jsonb_build_array(
    p_company,reservation.id,new_invoice,snapshot_hash)::text,'UTF8')),'hex')) RETURNING * INTO draft;
  RETURN jsonb_build_object('invoiceId',draft.invoice_id,'reservationId',reservation.id,'reviewHash',draft.review_hash,'existing',false);
END
$$;
DO $preflight$
BEGIN
  IF encode(sha256(convert_to((SELECT prosrc FROM pg_proc WHERE oid='gridex_billing_source.approve_test_price_series_invoice_v1(uuid,uuid,uuid,text)'::regprocedure),'UTF8')),'hex')
       IS DISTINCT FROM 'b4afff10e94791f88f62a320a9ed4ef424d381f334f9fce5d975a66c51ba0d50' THEN
    RAISE EXCEPTION 'price_series_money_predecessor_changed';
  END IF;
END;
$preflight$;
CREATE OR REPLACE FUNCTION gridex_billing_source.approve_test_price_series_invoice_v1(p_company uuid, p_actor uuid, p_invoice uuid, p_review_hash text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  reservation gridex_billing_source.price_series_reservations%ROWTYPE;
  draft gridex_billing_source.price_series_invoice_drafts%ROWTYPE;
  invoice public.customer_invoices%ROWTYPE;
  receipt gridex_billing_source.price_series_invoice_approvals%ROWTYPE;
  expected jsonb;
  member_ids uuid[];
  existing boolean;
BEGIN
  PERFORM gridex_billing_source.require_test_price_series_actor_v1(p_company,p_actor);
  SELECT * INTO draft FROM gridex_billing_source.price_series_invoice_drafts d
    WHERE d.company_id=p_company AND d.invoice_id=p_invoice;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_price_series_draft_missing' USING ERRCODE='P0002'; END IF;
  SELECT * INTO STRICT reservation FROM gridex_billing_source.price_series_reservations r
    WHERE r.company_id=p_company AND r.id=draft.reservation_id;
  SELECT * INTO invoice FROM public.customer_invoices i
    WHERE i.company_id=p_company AND i.customer_id=reservation.customer_id AND i.id=p_invoice;
  IF NOT FOUND OR NOT (
    (invoice.status='draft' AND invoice.invoice_number IS NULL) OR
    (invoice.status='issued' AND EXISTS(SELECT FROM gridex_billing_source.price_series_invoice_issues o
      WHERE (o.company_id,o.reservation_id,o.invoice_id,o.review_hash,o.invoice_number,o.calculation_sha256)
        =(p_company,reservation.id,p_invoice,p_review_hash,invoice.invoice_number,invoice.calculation_snapshot_sha256)))
  ) OR invoice.source_system<>'invoice_price_series_test_v1'
    OR invoice.amount_ex_vat IS DISTINCT FROM (reservation.basis->>'amountExVat')::numeric
    OR invoice.vat_amount IS DISTINCT FROM (invoice.calculation_snapshot->>'vatAmount')::numeric
    OR invoice.amount_inc_vat IS DISTINCT FROM (invoice.calculation_snapshot->>'amountIncVat')::numeric
    OR invoice.total_kwh IS DISTINCT FROM (reservation.basis->>'quantityKwh')::numeric
    OR invoice.calculation_snapshot->>'basisSha256' IS DISTINCT FROM reservation.basis_sha256
    OR invoice.calculation_snapshot->'basis' IS DISTINCT FROM reservation.basis
    OR invoice.calculation_snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(invoice.calculation_snapshot::text,'UTF8')),'hex')
    OR draft.review_hash IS DISTINCT FROM encode(sha256(convert_to(jsonb_build_array(
      p_company,reservation.id,p_invoice,invoice.calculation_snapshot_sha256)::text,'UTF8')),'hex')
    OR p_review_hash IS DISTINCT FROM draft.review_hash
  THEN RAISE EXCEPTION 'invoice_price_series_review_changed' USING ERRCODE='23514'; END IF;

  SELECT * INTO receipt FROM gridex_billing_source.price_series_invoice_approvals a
    WHERE a.company_id=p_company AND a.reservation_id=reservation.id;
  existing:=FOUND;
  IF NOT existing THEN
    SELECT jsonb_agg(jsonb_build_object('underlayId',m.billing_underlay_id,'pricingRunId',m.pricing_run_id) ORDER BY m.ordinal),
      array_agg(m.billing_underlay_id ORDER BY m.ordinal)
    INTO expected,member_ids FROM gridex_billing_source.price_series_reservation_members m
    WHERE m.company_id=p_company AND m.reservation_id=reservation.id;
    BEGIN
      PERFORM gridex_billing_source.reserve_price_series_v1(p_company,reservation.customer_id,reservation.contract_id,
        reservation.site_id,reservation.metering_point_id,reservation.billing_month,expected);
    EXCEPTION WHEN SQLSTATE 'PT409' THEN
      RAISE EXCEPTION 'price_timeline_invoice_review_required' USING ERRCODE='23514';
    END;
  IF EXISTS(SELECT 1 FROM public.customer_contracts c WHERE c.company_id=p_company AND c.id=reservation.contract_id
    AND (c.consolidated_invoice IS TRUE OR c.export_blocked IS TRUE)) THEN
    RAISE EXCEPTION 'invoice_price_series_separate_billing_required' USING ERRCODE='23514';
  END IF;
    PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company,member_ids);
    PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company,member) FROM unnest(member_ids) member;
    SELECT * INTO receipt FROM gridex_billing_source.price_series_invoice_approvals a
      WHERE a.company_id=p_company AND a.reservation_id=reservation.id;
    existing:=FOUND;
    IF NOT existing THEN
      PERFORM gridex_billing_source.verify_price_series_money_v1(reservation,invoice.calculation_snapshot);
      INSERT INTO gridex_billing_source.price_series_invoice_approvals(company_id,reservation_id,review_hash,approved_by)
      VALUES(p_company,reservation.id,p_review_hash,p_actor) RETURNING * INTO receipt;
    END IF;
  END IF;
  IF receipt.review_hash IS DISTINCT FROM draft.review_hash THEN
    RAISE EXCEPTION 'invoice_price_series_review_changed' USING ERRCODE='23514';
  END IF;
  RETURN jsonb_build_object('invoiceId',p_invoice,'reviewHash',receipt.review_hash,'approvedBy',receipt.approved_by,
    'approvedAt',receipt.approved_at,'existing',existing);
END
$$;
DO $preflight$
BEGIN
  IF encode(sha256(convert_to((SELECT prosrc FROM pg_proc WHERE oid='gridex_billing_source.finish_test_price_series_invoice_v1(uuid,uuid,uuid,text,text)'::regprocedure),'UTF8')),'hex')
       IS DISTINCT FROM '384ce921f896add9313c5a0409ff0729577970f90a760994fac1ee49524f9c58' THEN
    RAISE EXCEPTION 'price_series_money_predecessor_changed';
  END IF;
END;
$preflight$;
CREATE OR REPLACE FUNCTION gridex_billing_source.finish_test_price_series_invoice_v1(p_company uuid, p_invoice uuid, p_actor uuid, p_review text, p_outcome text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
  DECLARE
    draft gridex_billing_source.price_series_invoice_drafts%rowtype;
    reservation gridex_billing_source.price_series_reservations%rowtype;
    issued gridex_billing_source.price_series_invoice_issues%rowtype;
    invoice public.customer_invoices%rowtype;
    members jsonb;
    member_ids uuid[];
    periods jsonb;
    token jsonb;
    terms jsonb;
    due date;
    series text;
    issue_number text;
    issue_time timestamptz:=transaction_timestamp();
    frozen bytea;
    projected integer;
  BEGIN
    PERFORM gridex_billing_source.require_test_price_series_actor_v1(p_company,p_actor);
    SELECT * INTO STRICT draft FROM gridex_billing_source.price_series_invoice_drafts
      WHERE (company_id,invoice_id)=(p_company,p_invoice);
    IF draft.review_hash IS DISTINCT FROM p_review THEN
      RAISE EXCEPTION 'invoice_group_review_changed' USING ERRCODE='40001';
    END IF;
    SELECT * INTO issued FROM gridex_billing_source.price_series_invoice_issues
      WHERE (company_id,reservation_id)=(p_company,draft.reservation_id);
    IF FOUND THEN
      IF p_outcome='cancelled' THEN RAISE EXCEPTION 'invoice_group_issued_credit_required' USING ERRCODE='55000'; END IF;
      IF (issued.invoice_id,issued.review_hash) IS DISTINCT FROM (p_invoice,p_review) THEN
        RAISE EXCEPTION 'invoice_group_review_changed' USING ERRCODE='40001';
      END IF;
      RETURN gridex_billing_source.price_series_issue_result_v1(issued,true);
    END IF;
    IF p_outcome IS DISTINCT FROM 'issued' THEN
      RAISE EXCEPTION 'invoice_group_issue_input_invalid' USING ERRCODE='22023';
    END IF;

    SELECT * INTO STRICT reservation FROM gridex_billing_source.price_series_reservations
      WHERE (company_id,id)=(p_company,draft.reservation_id);
    PERFORM gridex_invoice_groups.lock_period(p_company,reservation.billing_month);
    -- An earlier identical call may have committed while this call entered the period.
    SELECT * INTO issued FROM gridex_billing_source.price_series_invoice_issues
      WHERE (company_id,reservation_id)=(p_company,draft.reservation_id);
    IF FOUND THEN
      IF (issued.invoice_id,issued.review_hash) IS DISTINCT FROM (p_invoice,p_review) THEN
        RAISE EXCEPTION 'invoice_group_review_changed' USING ERRCODE='40001';
      END IF;
      RETURN gridex_billing_source.price_series_issue_result_v1(issued,true);
    END IF;
    IF EXISTS (SELECT FROM public.billing_period_locks l WHERE l.company_id=p_company
          AND l.billing_year=split_part(reservation.billing_month,'-',1)::integer
          AND l.billing_month=split_part(reservation.billing_month,'-',2)::integer AND l.status IN ('locked','exported','closed'))
      OR EXISTS (SELECT FROM public.price_period_locks l WHERE l.company_id=p_company AND l.billing_month=reservation.billing_month
          AND l.lock_scope IN ('billing_period','invoice_export') AND l.status='locked') THEN
      RAISE EXCEPTION 'invoice_group_issue_period_locked' USING ERRCODE='55000';
    END IF;
    IF NOT EXISTS(SELECT FROM gridex_billing_source.price_series_invoice_approvals a
      WHERE (a.company_id,a.reservation_id,a.review_hash)=(p_company,reservation.id,p_review)) THEN
      RAISE EXCEPTION 'invoice_group_issue_approval_required' USING ERRCODE='23514';
    END IF;
    SELECT jsonb_agg(jsonb_build_object('underlayId',m.billing_underlay_id,'pricingRunId',m.pricing_run_id) ORDER BY m.ordinal),
      array_agg(m.billing_underlay_id ORDER BY m.ordinal)
    INTO members,member_ids FROM gridex_billing_source.price_series_reservation_members m
    WHERE (m.company_id,m.reservation_id)=(p_company,reservation.id);
    BEGIN
      token:=gridex_billing_source.reserve_price_series_v1(p_company,reservation.customer_id,reservation.contract_id,
        reservation.site_id,reservation.metering_point_id,reservation.billing_month,members);
    EXCEPTION WHEN SQLSTATE 'PT409' THEN
      RAISE EXCEPTION 'price_timeline_invoice_review_required' USING ERRCODE='23514';
    END;
    IF (token->>'id',token->>'basisSha256') IS DISTINCT FROM (reservation.id::text,reservation.basis_sha256) THEN
      RAISE EXCEPTION 'invoice_group_review_changed' USING ERRCODE='40001';
    END IF;
    IF EXISTS(SELECT FROM public.customer_contracts c WHERE (c.company_id,c.id)=(p_company,reservation.contract_id)
      AND (c.export_blocked IS TRUE OR c.consolidated_invoice IS TRUE)) THEN
      RAISE EXCEPTION 'invoice_price_series_separate_billing_required' USING ERRCODE='23514';
    END IF;
    PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company,member_ids);
    PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company,NULL,p_invoice);
    PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company,member) FROM unnest(member_ids) member;
    PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company,member) FROM unnest(member_ids) member;

    SELECT * INTO invoice FROM public.customer_invoices i
      WHERE (i.company_id,i.id,i.customer_id)=(p_company,p_invoice,reservation.customer_id) FOR UPDATE;
    IF invoice.id IS NULL OR invoice.status IS DISTINCT FROM 'draft' OR invoice.invoice_number IS NOT NULL
      OR invoice.source_system IS DISTINCT FROM 'invoice_price_series_test_v1' OR invoice.currency IS DISTINCT FROM 'SEK'
      OR btrim(coalesce(invoice.invoice_reference,''))=''
      OR (invoice.amount_ex_vat,invoice.vat_amount,invoice.amount_inc_vat,invoice.total_kwh) IS DISTINCT FROM (
        (reservation.basis->>'amountExVat')::numeric,(invoice.calculation_snapshot->>'vatAmount')::numeric,
        (invoice.calculation_snapshot->>'amountIncVat')::numeric,(reservation.basis->>'quantityKwh')::numeric)
      OR (invoice.calculation_snapshot->'basis',invoice.calculation_snapshot->>'basisSha256')
           IS DISTINCT FROM (reservation.basis,reservation.basis_sha256)
      OR invoice.calculation_snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(invoice.calculation_snapshot::text,'UTF8')),'hex')
      OR draft.review_hash IS DISTINCT FROM encode(sha256(convert_to(jsonb_build_array(
        p_company,reservation.id,p_invoice,invoice.calculation_snapshot_sha256)::text,'UTF8')),'hex') THEN
      RAISE EXCEPTION 'invoice_group_review_changed' USING ERRCODE='40001';
    END IF;
    terms:=gridex_billing_source.price_series_payment_terms_v1(p_company,reservation.id);
    IF terms IS NULL THEN RAISE EXCEPTION 'invoice_group_issuer_terms_missing' USING ERRCODE='23514'; END IF;
    periods:=coalesce(gridex_billing_source.verify_price_series_money_v1(reservation,invoice.calculation_snapshot),
      gridex_billing_source.price_series_issue_periods_v1(reservation));
    IF jsonb_array_length(periods) IS DISTINCT FROM cardinality(member_ids) THEN
      RAISE EXCEPTION 'invoice_group_issue_document_source_missing' USING ERRCODE='23514';
    END IF;
    series:=gridex_invoice_groups.qualified_internal_series(p_company,'test');
    IF series IS NULL THEN RAISE EXCEPTION 'invoice_group_issue_issuer_required' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM public.company_number_sequences s WHERE (s.company_id,s.sequence_key)=(p_company,series)
      AND s.metadata#>>'{invoice_issuer,company_id}'=p_company::text
      AND s.metadata#>>'{invoice_issuer,environment}'='test' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_issue_issuer_required' USING ERRCODE='23514'; END IF;
    due:=(issue_time AT TIME ZONE 'Europe/Stockholm')::date+(terms->>'days')::integer;
    issue_number:=public.gridex_next_document_number(p_company,series,NULL);
    IF NOT pg_try_advisory_xact_lock(hashtextextended(p_company::text||':issued-invoice-number:'||issue_number,0)) THEN
      RAISE EXCEPTION 'invoice_group_number_busy' USING ERRCODE='55P03';
    END IF;
    IF EXISTS(SELECT FROM public.customer_invoices i WHERE (i.company_id,i.invoice_number)=(p_company,issue_number)) THEN
      RAISE EXCEPTION 'invoice_group_number_collision' USING ERRCODE='23505';
    END IF;
    frozen:=convert_to(jsonb_build_object('format','gridex_customer_price_series_invoice_test_v1','environment','test',
      'invoiceReference',invoice.invoice_reference,'invoiceNumber',issue_number,
      'issuedDate',(issue_time AT TIME ZONE 'Europe/Stockholm')::date,'dueDate',due,
      'currency',invoice.currency,'quantityKwh',invoice.total_kwh::text,'amountExVat',invoice.amount_ex_vat::text,
      'vatAmount',invoice.vat_amount::text,'amountIncVat',invoice.amount_inc_vat::text,'periods',periods)::text,'UTF8');
    INSERT INTO gridex_billing_source.price_series_invoice_issues(
      company_id,reservation_id,invoice_id,review_hash,calculation_sha256,series_key,invoice_number,
      actor_user_id,effective_at,due_date,payment_configuration_evidence,body,body_sha256
    ) VALUES(p_company,reservation.id,p_invoice,p_review,invoice.calculation_snapshot_sha256,series,issue_number,
      p_actor,issue_time,due,terms->'configurations',frozen,encode(sha256(frozen),'hex')) RETURNING * INTO issued;
    UPDATE public.customer_invoices SET status='issued',invoice_number=issue_number,issued_at=issue_time,
      due_date=due,updated_by=p_actor,updated_at=issue_time WHERE (company_id,id)=(p_company,p_invoice);
    UPDATE public.billing_underlays u SET invoice_readiness_status='invoiced',invoice_readiness_issues='[]'::jsonb,
      invoice_export_locked_at=coalesce(u.invoice_export_locked_at,issue_time),updated_at=issue_time
      WHERE u.company_id=p_company AND u.id=ANY(member_ids) AND u.customer_id=reservation.customer_id;
    SELECT count(*) INTO projected FROM public.billing_underlays u
    WHERE u.company_id=p_company AND u.id=ANY(member_ids) AND u.customer_id=reservation.customer_id
      AND u.invoice_readiness_status='invoiced' AND u.invoice_readiness_issues='[]'::jsonb
      AND u.invoice_export_locked_at IS NOT NULL AND u.updated_at=issue_time;
    IF projected<>cardinality(member_ids) THEN
      RAISE EXCEPTION 'invoice_group_issue_source_projection_missing' USING ERRCODE='23514';
    END IF;
    RETURN gridex_billing_source.price_series_issue_result_v1(issued,false);
  END
  $$;
DO $preflight$
BEGIN
  IF encode(sha256(convert_to((SELECT prosrc FROM pg_proc WHERE oid='gridex_billing_source.list_test_price_series_reviews_v1(uuid,text,uuid,uuid)'::regprocedure),'UTF8')),'hex')
       IS DISTINCT FROM '8eb0993b9a1fd720ba059eada63381e5e67d5ae245175b2c6387fec252dfe83d' THEN
    RAISE EXCEPTION 'price_series_money_predecessor_changed';
  END IF;
END;
$preflight$;
CREATE OR REPLACE FUNCTION gridex_billing_source.list_test_price_series_reviews_v1(p_company uuid, p_month text, p_customer uuid, p_after uuid) RETURNS jsonb
    LANGUAGE sql
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce(jsonb_agg(result ORDER BY result->>'invoiceId'),'[]'::jsonb) FROM (
    SELECT jsonb_build_object('companyId',d.company_id,'customerId',r.customer_id,'billingMonth',r.billing_month,
      'invoiceId',i.id,'invoiceNumber',issued.invoice_number,'reviewHash',d.review_hash,'canIssue',
        (issued.invoice_id IS NULL AND a.reservation_id IS NOT NULL AND co.is_active AND co.status='active'
         AND co.invoice_export_enabled
         AND gridex_invoice_groups.qualified_internal_series(d.company_id,'test') IS NOT NULL
         AND gridex_billing_source.price_series_payment_terms_v1(d.company_id,d.reservation_id) IS NOT NULL),
      'reviewType','test_price_series',
      'status',CASE WHEN issued.invoice_id IS NOT NULL THEN 'issued' WHEN a.reservation_id IS NULL THEN 'pending_review' ELSE 'approved' END,
      'currency',i.currency,'totalAmount',i.amount_inc_vat,
      'customerName',coalesce(nullif(c.full_name,''),nullif(c.company_name,''),c.customer_number),
      'sources',(SELECT jsonb_agg(jsonb_build_object('underlayId',u.id,'siteId',r.site_id,'facilityReference',NULL,
        'priceArea',u.price_area,
        'periodStart',((frozen.member->>'from')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,
        'periodEnd',((frozen.member->>'until')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,
        'quantityKwh',(frozen.member->>'quantityKwh')::numeric,
        'totalAmount',CASE WHEN i.calculation_snapshot->>'schema'='gridex_same_meter_price_series_invoice_test_v2'
          THEN (i.calculation_snapshot->'money'->'periods'->(m.ordinal-1)->>'amountIncVat')::numeric
          ELSE (frozen.member->>'lockedAmountIncVat')::numeric END) ORDER BY m.ordinal)
      FROM gridex_billing_source.price_series_reservation_members m
      JOIN public.billing_underlays u ON u.company_id=m.company_id AND u.id=m.billing_underlay_id
      CROSS JOIN LATERAL (SELECT r.basis->'members'->(m.ordinal-1) AS member) frozen
      WHERE m.company_id=d.company_id AND m.reservation_id=d.reservation_id
        AND frozen.member->>'underlayId'=m.billing_underlay_id::text
        AND frozen.member->>'pricingRunId'=m.pricing_run_id::text)) AS result
    FROM gridex_billing_source.price_series_invoice_drafts d
    JOIN gridex_billing_source.price_series_reservations r ON r.company_id=d.company_id AND r.id=d.reservation_id
    JOIN public.customer_invoices i ON i.company_id=d.company_id AND i.id=d.invoice_id AND i.customer_id=r.customer_id
    JOIN public.customers c ON c.company_id=r.company_id AND c.id=r.customer_id
    JOIN public.companies co ON co.id=r.company_id AND co.billing_provider_environment='test' AND co.invoice_export_target_system='file_export'
    LEFT JOIN gridex_billing_source.price_series_invoice_approvals a ON a.company_id=d.company_id AND a.reservation_id=d.reservation_id
    LEFT JOIN gridex_billing_source.price_series_invoice_issues issued
      ON (issued.company_id,issued.reservation_id,issued.invoice_id)=(d.company_id,d.reservation_id,d.invoice_id)
    WHERE d.company_id=p_company AND r.billing_month=p_month AND (p_customer IS NULL OR r.customer_id=p_customer)
      AND (p_after IS NULL OR d.invoice_id>p_after)
    ORDER BY d.invoice_id LIMIT 21
  ) reviews
$$;

DO $migration$
BEGIN
CREATE TABLE gridex_invoice_groups.full_credit_review_intents (
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  original_invoice_id uuid NOT NULL,
  original_review_hash text NOT NULL CHECK (original_review_hash ~ '^[a-f0-9]{64}$'),
  original_document_sha256 text NOT NULL CHECK (original_document_sha256 ~ '^[a-f0-9]{64}$'),
  original_calculation_sha256 text NOT NULL CHECK (original_calculation_sha256 ~ '^[a-f0-9]{64}$'),
  environment text NOT NULL CHECK (environment IN ('test','production')),
  reason text NOT NULL CHECK (reason=btrim(reason) AND char_length(reason) BETWEEN 1 AND 1000),
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY (company_id, original_invoice_id),
  FOREIGN KEY (company_id, original_invoice_id)
    REFERENCES gridex_invoice_groups.customer_documents(company_id, invoice_id)
);
ALTER TABLE gridex_invoice_groups.full_credit_review_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.full_credit_review_intents
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_invoice_groups.deny_full_credit_intent_mutation_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog AS $immutable$
BEGIN
  RAISE EXCEPTION 'invoice_group_full_credit_intent_immutable' USING ERRCODE='55000';
END
$immutable$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.deny_full_credit_intent_mutation_v1()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER full_credit_intent_no_update_delete
  BEFORE UPDATE OR DELETE ON gridex_invoice_groups.full_credit_review_intents
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.deny_full_credit_intent_mutation_v1();
CREATE TRIGGER full_credit_intent_no_truncate
  BEFORE TRUNCATE ON gridex_invoice_groups.full_credit_review_intents
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.deny_full_credit_intent_mutation_v1();

CREATE FUNCTION public.gridex_request_group_full_credit_review_v1(
  p_company_id uuid,
  p_original_invoice_id uuid,
  p_actor_user_id uuid,
  p_original_review_hash text,
  p_original_document_sha256 text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog
AS $intent$
DECLARE
  grouped gridex_invoice_groups.drafts%ROWTYPE;
  invoice public.customer_invoices%ROWTYPE;
  approved gridex_invoice_groups.approvals%ROWTYPE;
  issued gridex_invoice_groups.issue_outcomes%ROWTYPE;
  document gridex_invoice_groups.customer_documents%ROWTYPE;
  intent gridex_invoice_groups.full_credit_review_intents%ROWTYPE;
  reason_value text := nullif(btrim(p_reason),'');
  existing boolean;
  digest text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR
    public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_group_full_credit_review_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_original_invoice_id IS NULL OR reason_value IS NULL OR char_length(reason_value)>1000
    OR coalesce(p_original_review_hash,'') !~ '^[a-f0-9]{64}$'
    OR coalesce(p_original_document_sha256,'') !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invoice_group_full_credit_review_input_invalid' USING ERRCODE='22023';
  END IF;

  -- Serialize new requests and their replays with the ordinary grouped writer.
  SELECT * INTO grouped FROM gridex_invoice_groups.drafts g
  WHERE g.company_id=p_company_id AND g.invoice_id=p_original_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_missing' USING ERRCODE='P0002';
  END IF;
  SELECT * INTO invoice FROM public.customer_invoices i
  WHERE (i.company_id,i.customer_id,i.id)=(p_company_id,grouped.customer_id,p_original_invoice_id)
    AND i.source_system='invoice_group_v1' AND i.status IN ('issued','sent','paid','overdue')
    AND i.issued_at IS NOT NULL AND i.currency='SEK' AND nullif(btrim(i.invoice_number),'') IS NOT NULL
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_missing' USING ERRCODE='P0002';
  END IF;
  PERFORM 1 FROM public.companies c WHERE c.id=p_company_id
    AND c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice_group_full_credit_review_forbidden' USING ERRCODE='42501';
  END IF;
  -- The issued original may legitimately have later metering corrections.
  -- Check its retained issuance authorities, not current meter revisions.
  PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company_id,NULL,p_original_invoice_id);
  SELECT * INTO approved FROM gridex_invoice_groups.approvals a
  WHERE (a.company_id,a.invoice_id)=(p_company_id,p_original_invoice_id) FOR SHARE;
  SELECT * INTO issued FROM gridex_invoice_groups.issue_outcomes o
  WHERE (o.company_id,o.invoice_id)=(p_company_id,p_original_invoice_id) AND o.outcome='issued' FOR SHARE;
  digest := gridex_invoice_groups.review_hash(p_company_id,p_original_invoice_id,grouped.billing_month,
    grouped.provider,grouped.environment,invoice.calculation_snapshot,grouped.intent);
  IF approved.review_hash IS DISTINCT FROM digest OR issued.review_hash IS DISTINCT FROM digest
    OR issued.number IS DISTINCT FROM invoice.invoice_number OR issued.effective_at IS DISTINCT FROM invoice.issued_at
    OR digest IS DISTINCT FROM p_original_review_hash
    OR invoice.calculation_snapshot_sha256 IS DISTINCT FROM
      encode(sha256(convert_to(invoice.calculation_snapshot::text,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001';
  END IF;
  document := gridex_invoice_groups.verified_neutral_file_source(p_company_id,p_original_invoice_id,digest);
  IF document.body_sha256 IS DISTINCT FROM p_original_document_sha256 THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001';
  END IF;

  SELECT * INTO intent FROM gridex_invoice_groups.full_credit_review_intents r
  WHERE (r.company_id,r.original_invoice_id)=(p_company_id,p_original_invoice_id);
  existing := FOUND;
  IF existing THEN
    IF intent.original_review_hash IS DISTINCT FROM digest
      OR intent.original_document_sha256 IS DISTINCT FROM document.body_sha256
      OR intent.original_calculation_sha256 IS DISTINCT FROM invoice.calculation_snapshot_sha256
      OR intent.environment IS DISTINCT FROM grouped.environment
      OR intent.reason IS DISTINCT FROM reason_value THEN
      RAISE EXCEPTION 'invoice_group_full_credit_review_conflict' USING ERRCODE='23505';
    END IF;
  ELSE
    -- Reconfirm the currently eligible Staff actor before the first insert.
    IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
      RAISE EXCEPTION 'invoice_group_full_credit_review_forbidden' USING ERRCODE='42501';
    END IF;
    INSERT INTO gridex_invoice_groups.full_credit_review_intents (
      company_id,original_invoice_id,original_review_hash,original_document_sha256,
      original_calculation_sha256,environment,reason,requested_by
    ) VALUES (p_company_id,p_original_invoice_id,digest,document.body_sha256,
      invoice.calculation_snapshot_sha256,grouped.environment,reason_value,p_actor_user_id)
    RETURNING * INTO intent;
    INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
    VALUES(p_company_id,p_actor_user_id,'invoice_group_full_credit_review',intent.id::text,
      'invoice_group_full_credit_review_requested',jsonb_build_object(
        'originalInvoiceId',p_original_invoice_id,'originalReviewHash',digest,'originalDocumentSha256',document.body_sha256));
  END IF;
  RETURN jsonb_build_object(
    'intentId',intent.id,'originalInvoiceId',p_original_invoice_id,'originalReviewHash',digest,
    'originalDocumentSha256',document.body_sha256,'originalInvoiceNumber',invoice.invoice_number,
    'environment',intent.environment,'requestedBy',intent.requested_by,'requestedAt',intent.requested_at,
    'status','pending_finance_review','existing',existing);
END
$intent$;

REVOKE ALL ON FUNCTION public.gridex_request_group_full_credit_review_v1(uuid,uuid,uuid,text,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_request_group_full_credit_review_v1(uuid,uuid,uuid,text,text,text)
  TO service_role;
END
$migration$;

-- This registers the permission vocabulary only. No actor or business role gets it.
INSERT INTO public.permissions(key,name,description,category)
VALUES ('billing_adjustment.full_credit_decide','Besluta om helkredit',
  'Registrera ett ekonomibeslut för en helkreditbegäran inom ett uttryckligt behörigt bolag.','billing')
ON CONFLICT (key) DO NOTHING;

CREATE FUNCTION gridex_invoice_groups.full_credit_intent_sha256_v1(
  p_intent gridex_invoice_groups.full_credit_review_intents
) RETURNS text
LANGUAGE sql IMMUTABLE STRICT
SET search_path TO pg_catalog
SET "TimeZone" TO 'UTC'
AS $intent_hash$
  SELECT encode(sha256(convert_to(jsonb_build_array(
    'gridex_group_full_credit_intent_v1',p_intent.id,p_intent.company_id,p_intent.original_invoice_id,
    p_intent.original_review_hash,p_intent.original_document_sha256,p_intent.original_calculation_sha256,
    p_intent.environment,p_intent.reason,p_intent.requested_by,p_intent.requested_at
  )::text,'UTF8')),'hex')
$intent_hash$;

CREATE FUNCTION gridex_invoice_groups.full_credit_finance_actor_v1(p_company uuid,p_actor uuid)
RETURNS boolean
LANGUAGE sql
SET search_path TO pg_catalog
AS $finance_actor$
  SELECT EXISTS (
    SELECT FROM public.user_permissions assignment
    JOIN public.permissions scope ON scope.id=assignment.permission_id
    JOIN auth.users login ON login.id=assignment.user_id
    JOIN public.user_profiles profile ON profile.id=login.id
    JOIN public.company_memberships member ON (member.user_id,member.company_id)=(login.id,assignment.company_id)
    WHERE (assignment.company_id,assignment.user_id)=(p_company,p_actor)
      AND assignment.is_active AND assignment.status='active' AND assignment.effect='allow'
      AND scope.key='billing_adjustment.full_credit_decide' AND scope.is_active
      AND member.is_active AND member.status='active'
      AND login.deleted_at IS NULL AND login.email_confirmed_at IS NOT NULL
      AND (login.banned_until IS NULL OR login.banned_until<=clock_timestamp())
      AND profile.user_status='active'
  ) AND public.gridex_actor_has_company_permission(p_actor,p_company,'billing_adjustment.full_credit_decide') IS TRUE
$finance_actor$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.full_credit_intent_sha256_v1(gridex_invoice_groups.full_credit_review_intents),
  gridex_invoice_groups.full_credit_finance_actor_v1(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE gridex_invoice_groups.full_credit_finance_decisions (
  intent_id uuid PRIMARY KEY REFERENCES gridex_invoice_groups.full_credit_review_intents(id),
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  original_invoice_id uuid NOT NULL,
  intent_sha256 text NOT NULL CHECK (intent_sha256 ~ '^[a-f0-9]{64}$'),
  original_review_hash text NOT NULL CHECK (original_review_hash ~ '^[a-f0-9]{64}$'),
  original_document_sha256 text NOT NULL CHECK (original_document_sha256 ~ '^[a-f0-9]{64}$'),
  original_calculation_sha256 text NOT NULL CHECK (original_calculation_sha256 ~ '^[a-f0-9]{64}$'),
  environment text NOT NULL CHECK (environment IN ('test','production')),
  outcome text NOT NULL CHECK (outcome IN ('approved','rejected')),
  note text CHECK (note=btrim(note) AND char_length(note) BETWEEN 1 AND 1000),
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
ALTER TABLE gridex_invoice_groups.full_credit_finance_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.full_credit_finance_decisions FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_invoice_groups.deny_full_credit_decision_mutation_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog AS $immutable$
BEGIN
  RAISE EXCEPTION 'invoice_group_full_credit_finance_decision_immutable' USING ERRCODE='55000';
END;
$immutable$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.deny_full_credit_decision_mutation_v1()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER full_credit_decision_no_update_delete
  BEFORE UPDATE OR DELETE ON gridex_invoice_groups.full_credit_finance_decisions
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.deny_full_credit_decision_mutation_v1();
CREATE TRIGGER full_credit_decision_no_truncate
  BEFORE TRUNCATE ON gridex_invoice_groups.full_credit_finance_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.deny_full_credit_decision_mutation_v1();

CREATE FUNCTION public.gridex_record_group_full_credit_finance_decision_v1(
  p_company_id uuid,
  p_intent_id uuid,
  p_actor_user_id uuid,
  p_intent_sha256 text,
  p_outcome text,
  p_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog
AS $decision$
DECLARE
  intent gridex_invoice_groups.full_credit_review_intents%ROWTYPE;
  recorded gridex_invoice_groups.full_credit_finance_decisions%ROWTYPE;
  grouped gridex_invoice_groups.drafts%ROWTYPE;
  invoice public.customer_invoices%ROWTYPE;
  issued gridex_invoice_groups.issue_outcomes%ROWTYPE;
  approved_hash text;
  current_review_hash text;
  intent_hash text;
  document gridex_invoice_groups.customer_documents%ROWTYPE;
  parsed jsonb;
  note_value text:=nullif(btrim(p_note),'');
  existing boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR
     gridex_invoice_groups.full_credit_finance_actor_v1(p_company_id,p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_group_full_credit_finance_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_intent_id IS NULL OR coalesce(p_intent_sha256,'') !~ '^[a-f0-9]{64}$'
    OR coalesce(p_outcome,'') NOT IN ('approved','rejected') OR char_length(note_value)>1000 THEN
    RAISE EXCEPTION 'invoice_group_full_credit_finance_input_invalid' USING ERRCODE='22023';
  END IF;

  SELECT * INTO intent FROM gridex_invoice_groups.full_credit_review_intents r
    WHERE r.company_id=p_company_id AND r.id=p_intent_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_full_credit_intent_missing' USING ERRCODE='P0002'; END IF;

  -- Match the original request lock order, and serialize decisions on its group.
  SELECT * INTO grouped FROM gridex_invoice_groups.drafts g
    WHERE (g.company_id,g.invoice_id)=(p_company_id,intent.original_invoice_id) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001'; END IF;
  SELECT * INTO recorded FROM gridex_invoice_groups.full_credit_finance_decisions d WHERE d.intent_id=intent.id;
  existing:=FOUND;
  SELECT * INTO invoice FROM public.customer_invoices i
    WHERE (i.company_id,i.customer_id,i.id)=(p_company_id,grouped.customer_id,intent.original_invoice_id)
      AND i.source_system='invoice_group_v1'
      AND (i.status IN ('issued','sent','paid','overdue') OR (existing AND i.status='credited'))
      AND i.issued_at IS NOT NULL AND i.currency='SEK' AND nullif(btrim(i.invoice_number),'') IS NOT NULL
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001'; END IF;
  PERFORM 1 FROM public.companies c WHERE c.id=p_company_id
    AND c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_full_credit_finance_forbidden' USING ERRCODE='42501'; END IF;

  intent_hash:=gridex_invoice_groups.full_credit_intent_sha256_v1(intent);
  IF intent_hash IS DISTINCT FROM p_intent_sha256 OR intent.environment IS DISTINCT FROM grouped.environment THEN
    RAISE EXCEPTION 'invoice_group_full_credit_intent_changed' USING ERRCODE='40001';
  END IF;
  SELECT a.review_hash INTO approved_hash FROM gridex_invoice_groups.approvals a
    WHERE (a.company_id,a.invoice_id)=(p_company_id,intent.original_invoice_id) FOR SHARE;
  SELECT * INTO issued FROM gridex_invoice_groups.issue_outcomes o
    WHERE (o.company_id,o.invoice_id)=(p_company_id,intent.original_invoice_id) AND o.outcome='issued' FOR SHARE;
  current_review_hash:=gridex_invoice_groups.review_hash(p_company_id,intent.original_invoice_id,grouped.billing_month,
    grouped.provider,grouped.environment,invoice.calculation_snapshot,grouped.intent);
  IF approved_hash IS DISTINCT FROM current_review_hash OR issued.review_hash IS DISTINCT FROM current_review_hash
    OR intent.original_review_hash IS DISTINCT FROM current_review_hash
    OR issued.number IS DISTINCT FROM invoice.invoice_number OR issued.effective_at IS DISTINCT FROM invoice.issued_at
    OR intent.original_calculation_sha256 IS DISTINCT FROM invoice.calculation_snapshot_sha256
    OR invoice.calculation_snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(invoice.calculation_snapshot::text,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001';
  END IF;
  document:=gridex_invoice_groups.verified_neutral_file_source(p_company_id,intent.original_invoice_id,current_review_hash);
  parsed:=convert_from(document.body,'UTF8')::jsonb;
  IF document.body_sha256 IS DISTINCT FROM intent.original_document_sha256
    OR (parsed->>'amountExVat')::numeric IS DISTINCT FROM invoice.amount_ex_vat
    OR (parsed->>'vatAmount')::numeric IS DISTINCT FROM invoice.vat_amount THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001';
  END IF;

  IF gridex_invoice_groups.full_credit_finance_actor_v1(p_company_id,p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_group_full_credit_finance_forbidden' USING ERRCODE='42501';
  END IF;
  IF existing THEN
    IF (recorded.company_id,recorded.original_invoice_id,recorded.intent_sha256,recorded.environment,
      recorded.original_review_hash,recorded.original_document_sha256,recorded.original_calculation_sha256,
      recorded.outcome,recorded.note,recorded.decided_by) IS DISTINCT FROM
      (p_company_id,intent.original_invoice_id,intent_hash,intent.environment,
      intent.original_review_hash,intent.original_document_sha256,intent.original_calculation_sha256,
      p_outcome,note_value,p_actor_user_id) THEN
      RAISE EXCEPTION 'invoice_group_full_credit_finance_conflict' USING ERRCODE='23505';
    END IF;
  ELSE
    INSERT INTO gridex_invoice_groups.full_credit_finance_decisions(
      intent_id,company_id,original_invoice_id,intent_sha256,environment,
      original_review_hash,original_document_sha256,original_calculation_sha256,outcome,note,decided_by
    ) VALUES(intent.id,p_company_id,intent.original_invoice_id,intent_hash,intent.environment,
      intent.original_review_hash,intent.original_document_sha256,intent.original_calculation_sha256,p_outcome,note_value,p_actor_user_id)
    RETURNING * INTO recorded;
    INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
    VALUES(p_company_id,p_actor_user_id,'invoice_group_full_credit_review',intent.id::text,
      'invoice_group_full_credit_finance_decision_recorded',jsonb_build_object('decisionId',recorded.id,
        'intentSha256',intent_hash,'outcome',recorded.outcome,'originalInvoiceId',intent.original_invoice_id,
        'originalReviewHash',intent.original_review_hash,'originalDocumentSha256',intent.original_document_sha256,
        'originalCalculationSha256',intent.original_calculation_sha256,'environment',intent.environment));
  END IF;

  RETURN jsonb_build_object('decisionId',recorded.id,'intentId',recorded.intent_id,'intentSha256',recorded.intent_sha256,
    'originalInvoiceId',recorded.original_invoice_id,'originalReviewHash',recorded.original_review_hash,
    'originalDocumentSha256',recorded.original_document_sha256,'originalCalculationSha256',recorded.original_calculation_sha256,
    'environment',recorded.environment,'decidedBy',recorded.decided_by,'decidedAt',recorded.decided_at,
    'status','finance_decision_recorded','outcome',recorded.outcome,'existing',existing);
END;
$decision$;

REVOKE ALL ON FUNCTION public.gridex_record_group_full_credit_finance_decision_v1(uuid,uuid,uuid,text,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_record_group_full_credit_finance_decision_v1(uuid,uuid,uuid,text,text,text)
  TO service_role;

CREATE FUNCTION public.gridex_read_group_full_credit_finance_review_v1(
  p_company_id uuid, p_intent_id uuid, p_actor_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO pg_catalog
SET "TimeZone" TO 'UTC'
AS $finance_read$
DECLARE
  intent gridex_invoice_groups.full_credit_review_intents%ROWTYPE;
  decision gridex_invoice_groups.full_credit_finance_decisions%ROWTYPE;
  original record;
  document gridex_invoice_groups.customer_documents%ROWTYPE;
  parsed jsonb;
  intent_hash text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR gridex_invoice_groups.full_credit_finance_actor_v1(p_company_id,p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_group_full_credit_finance_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_intent_id IS NULL THEN
    RAISE EXCEPTION 'invoice_group_full_credit_finance_input_invalid' USING ERRCODE='22023';
  END IF;
  PERFORM FROM public.companies c WHERE c.id=p_company_id
    AND c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice_group_full_credit_finance_forbidden' USING ERRCODE='42501';
  END IF;

  SELECT * INTO intent FROM gridex_invoice_groups.full_credit_review_intents r
    WHERE r.company_id=p_company_id AND r.id=p_intent_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice_group_full_credit_intent_missing' USING ERRCODE='P0002';
  END IF;

  intent_hash:=gridex_invoice_groups.full_credit_intent_sha256_v1(intent);
  SELECT * INTO decision FROM gridex_invoice_groups.full_credit_finance_decisions d WHERE d.intent_id=intent.id;
  IF FOUND AND (
    decision.company_id,decision.original_invoice_id,decision.intent_sha256,decision.environment,
    decision.original_review_hash,decision.original_document_sha256,decision.original_calculation_sha256
  ) IS DISTINCT FROM (
    p_company_id,intent.original_invoice_id,intent_hash,intent.environment,
    intent.original_review_hash,intent.original_document_sha256,intent.original_calculation_sha256
  ) THEN
    RAISE EXCEPTION 'invoice_group_full_credit_intent_changed' USING ERRCODE='40001';
  END IF;

  SELECT i.invoice_number,i.currency,i.amount_ex_vat,i.vat_amount,i.amount_inc_vat
  INTO original
  FROM gridex_invoice_groups.drafts grouped
  JOIN public.customer_invoices i ON (i.company_id,i.customer_id,i.id)=(grouped.company_id,grouped.customer_id,grouped.invoice_id)
  JOIN gridex_invoice_groups.approvals a ON (a.company_id,a.invoice_id)=(grouped.company_id,grouped.invoice_id)
  JOIN gridex_invoice_groups.issue_outcomes issued ON (issued.company_id,issued.invoice_id)=(grouped.company_id,grouped.invoice_id)
  WHERE (grouped.company_id,grouped.invoice_id,grouped.environment)=(p_company_id,intent.original_invoice_id,intent.environment)
    AND i.source_system='invoice_group_v1'
    AND (i.status IN ('issued','sent','paid','overdue') OR (decision.id IS NOT NULL AND i.status='credited'))
    AND i.currency='SEK' AND nullif(btrim(i.invoice_number),'') IS NOT NULL
    AND issued.outcome='issued' AND (issued.number,issued.effective_at)=(i.invoice_number,i.issued_at)
    AND intent.original_review_hash=a.review_hash AND intent.original_review_hash=issued.review_hash
    AND intent.original_review_hash=gridex_invoice_groups.review_hash(
      p_company_id,intent.original_invoice_id,grouped.billing_month,grouped.provider,grouped.environment,i.calculation_snapshot,grouped.intent)
    AND intent.original_calculation_sha256=i.calculation_snapshot_sha256
    AND intent.original_calculation_sha256=encode(sha256(convert_to(i.calculation_snapshot::text,'UTF8')),'hex');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001';
  END IF;

  -- The archive owner verifies both the invoice copy and every source copy
  -- before exposing the frozen archive body to this private projection.
  document:=gridex_invoice_groups.verified_neutral_file_source(p_company_id,intent.original_invoice_id,intent.original_review_hash);
  parsed:=convert_from(document.body,'UTF8')::jsonb;
  IF document.body_sha256 IS DISTINCT FROM intent.original_document_sha256
    OR (parsed->>'amountExVat')::numeric IS DISTINCT FROM original.amount_ex_vat
    OR (parsed->>'vatAmount')::numeric IS DISTINCT FROM original.vat_amount
    OR (parsed->>'amountIncVat')::numeric IS DISTINCT FROM original.amount_inc_vat THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001';
  END IF;

  IF gridex_invoice_groups.full_credit_finance_actor_v1(p_company_id,p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_group_full_credit_finance_forbidden' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object(
    'intentId',intent.id,'intentSha256',intent_hash,'environment',intent.environment,'reason',intent.reason,
    'requestedAt',intent.requested_at,'originalInvoiceId',intent.original_invoice_id,'originalInvoiceNumber',original.invoice_number,
    'originalReviewHash',intent.original_review_hash,'originalDocumentSha256',intent.original_document_sha256,
    'originalCalculationSha256',intent.original_calculation_sha256,'currency',original.currency,
    'amountExVat',parsed->>'amountExVat','vatAmount',parsed->>'vatAmount','amountIncVat',parsed->>'amountIncVat',
    'status',CASE WHEN decision.id IS NULL THEN 'pending_finance_review' ELSE 'finance_decision_recorded' END,
    'decisionId',decision.id,'outcome',decision.outcome,'decidedAt',decision.decided_at);
END;
$finance_read$;

REVOKE ALL ON FUNCTION public.gridex_read_group_full_credit_finance_review_v1(uuid,uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_read_group_full_credit_finance_review_v1(uuid,uuid,uuid)
  TO service_role;

CREATE TABLE gridex_invoice_groups.full_credit_test_issues (
  company_id uuid NOT NULL,
  original_invoice_id uuid NOT NULL,
  intent_id uuid NOT NULL UNIQUE REFERENCES gridex_invoice_groups.full_credit_review_intents(id),
  finance_decision_id uuid NOT NULL UNIQUE REFERENCES gridex_invoice_groups.full_credit_finance_decisions(id),
  intent_sha256 text NOT NULL CHECK (intent_sha256 ~ '^[a-f0-9]{64}$'),
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  environment text NOT NULL DEFAULT 'test' CHECK (environment='test'),
  series_key text NOT NULL,
  credit_number text NOT NULL,
  issued_by uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  body bytea NOT NULL,
  body_sha256 text NOT NULL CHECK (body_sha256=encode(sha256(body),'hex')),
  PRIMARY KEY (company_id,original_invoice_id),
  UNIQUE (company_id,credit_number),
  FOREIGN KEY (company_id,original_invoice_id)
    REFERENCES gridex_invoice_groups.customer_documents(company_id,invoice_id)
);
ALTER TABLE gridex_invoice_groups.full_credit_test_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.full_credit_test_issues FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_invoice_groups.deny_full_credit_test_issue_mutation_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog AS $immutable$
BEGIN
  RAISE EXCEPTION 'invoice_group_full_credit_test_issue_immutable' USING ERRCODE='55000';
END;
$immutable$;
CREATE TRIGGER full_credit_test_issue_no_update_delete
  BEFORE UPDATE OR DELETE ON gridex_invoice_groups.full_credit_test_issues
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.deny_full_credit_test_issue_mutation_v1();
CREATE TRIGGER full_credit_test_issue_no_truncate
  BEFORE TRUNCATE ON gridex_invoice_groups.full_credit_test_issues
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.deny_full_credit_test_issue_mutation_v1();

CREATE FUNCTION gridex_invoice_groups.mirror_frozen_credit_amounts_v1(p_net text,p_tax text,p_gross text)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
SET search_path TO pg_catalog
AS $mirror$
DECLARE
  decimal_pattern constant text:='^-?[0-9]+(\.[0-9]+)?$';
BEGIN
  IF coalesce(p_net,'') !~ decimal_pattern OR coalesce(p_tax,'') !~ decimal_pattern OR coalesce(p_gross,'') !~ decimal_pattern THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_amounts_invalid' USING ERRCODE='23514';
  END IF;
  IF p_net::numeric+p_tax::numeric IS DISTINCT FROM p_gross::numeric THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_amounts_invalid' USING ERRCODE='23514';
  END IF;
  RETURN jsonb_build_object(
    'amountExVat',CASE WHEN left(p_net,1)='-' THEN substr(p_net,2) WHEN p_net::numeric=0 THEN p_net ELSE '-'||p_net END,
    'vatAmount',CASE WHEN left(p_tax,1)='-' THEN substr(p_tax,2) WHEN p_tax::numeric=0 THEN p_tax ELSE '-'||p_tax END,
    'amountIncVat',CASE WHEN left(p_gross,1)='-' THEN substr(p_gross,2) WHEN p_gross::numeric=0 THEN p_gross ELSE '-'||p_gross END);
END;
$mirror$;

CREATE FUNCTION gridex_invoice_groups.project_frozen_full_credit_v1(p_original jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
SET search_path TO pg_catalog
AS $projection$
DECLARE
  site jsonb;
  line jsonb;
  total jsonb;
  site_amounts jsonb;
  sites jsonb:='[]';
  pricing jsonb;
  sums record;
BEGIN
  IF p_original->>'format' IS DISTINCT FROM 'gridex_customer_group_invoice_v1'
    OR p_original->>'currency' IS DISTINCT FROM 'SEK'
    OR jsonb_typeof(p_original->'sites') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_original->'sites')<2 THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_amounts_invalid' USING ERRCODE='23514';
  END IF;
  total:=gridex_invoice_groups.mirror_frozen_credit_amounts_v1(p_original->>'amountExVat',p_original->>'vatAmount',p_original->>'amountIncVat');
  FOR site IN SELECT value FROM jsonb_array_elements(p_original->'sites') LOOP
    IF jsonb_typeof(site->'pricing') IS DISTINCT FROM 'array' OR jsonb_array_length(site->'pricing')=0
      OR coalesce(site->>'quantityKwh','') !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
      RAISE EXCEPTION 'invoice_group_full_credit_original_amounts_invalid' USING ERRCODE='23514';
    END IF;
    site_amounts:=gridex_invoice_groups.mirror_frozen_credit_amounts_v1(site->>'amountExVat',site->>'vatAmount',site->>'amountIncVat');
    pricing:='[]';
    FOR line IN SELECT value FROM jsonb_array_elements(site->'pricing') LOOP
      pricing:=pricing||jsonb_build_array(jsonb_build_object(
        'description',line->'description','originalQuantity',line->'quantity','originalUnit',line->'unit',
        'originalUnitPriceExVat',line->'unitPriceExVat','vatRate',line->'vatRate'
      )||gridex_invoice_groups.mirror_frozen_credit_amounts_v1(line->>'exVat',line->>'vat',line->>'total'));
    END LOOP;
    SELECT sum((p->>'amountExVat')::numeric) AS net,sum((p->>'vatAmount')::numeric) AS vat,
      sum((p->>'amountIncVat')::numeric) AS gross INTO sums FROM jsonb_array_elements(pricing) p;
    IF (sums.net,sums.vat,sums.gross) IS DISTINCT FROM
       ((site_amounts->>'amountExVat')::numeric,(site_amounts->>'vatAmount')::numeric,(site_amounts->>'amountIncVat')::numeric) THEN
      RAISE EXCEPTION 'invoice_group_full_credit_original_amounts_invalid' USING ERRCODE='23514';
    END IF;
    sites:=sites||jsonb_build_array(jsonb_build_object(
      'facilityReference',site->'facilityReference','sourceReference',site->'sourceReference',
      'periodStart',site->'periodStart','periodEnd',site->'periodEnd','priceArea',site->'priceArea',
      'originalQuantityKwh',site->'quantityKwh','pricing',pricing
    )||site_amounts);
  END LOOP;
  SELECT sum((s->>'amountExVat')::numeric) AS net,sum((s->>'vatAmount')::numeric) AS vat,
    sum((s->>'amountIncVat')::numeric) AS gross,sum((s->>'originalQuantityKwh')::numeric) AS quantity INTO sums
  FROM jsonb_array_elements(sites) s;
  IF coalesce(p_original->>'quantityKwh','') !~ '^-?[0-9]+(\.[0-9]+)?$'
    OR (sums.net,sums.vat,sums.gross,sums.quantity) IS DISTINCT FROM
       ((total->>'amountExVat')::numeric,(total->>'vatAmount')::numeric,(total->>'amountIncVat')::numeric,
        (p_original->>'quantityKwh')::numeric) THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_amounts_invalid' USING ERRCODE='23514';
  END IF;
  RETURN total||jsonb_build_object('currency','SEK','originalQuantityKwh',p_original->'quantityKwh','sites',sites);
END;
$projection$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.deny_full_credit_test_issue_mutation_v1(),
  gridex_invoice_groups.mirror_frozen_credit_amounts_v1(text,text,text),
  gridex_invoice_groups.project_frozen_full_credit_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_issue_group_full_credit_test_v1(
  p_company_id uuid,p_intent_id uuid,p_finance_decision_id uuid,p_intent_sha256 text,p_actor_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog
SET "TimeZone" TO 'UTC'
AS $issue$
DECLARE
  intent gridex_invoice_groups.full_credit_review_intents%ROWTYPE;
  finance gridex_invoice_groups.full_credit_finance_decisions%ROWTYPE;
  receipt gridex_invoice_groups.full_credit_test_issues%ROWTYPE;
  grouped gridex_invoice_groups.drafts%ROWTYPE;
  original public.customer_invoices%ROWTYPE;
  orig_issue gridex_invoice_groups.issue_outcomes%ROWTYPE;
  document gridex_invoice_groups.customer_documents%ROWTYPE;
  parsed jsonb;
  projection jsonb;
  series text;
  credit_no text;
  issue_time timestamptz:=transaction_timestamp();
  credit_id uuid:=gen_random_uuid();
  frozen bytea;
  existing boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR
    public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_group_full_credit_test_issue_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_intent_id IS NULL OR p_finance_decision_id IS NULL OR coalesce(p_intent_sha256,'') !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invoice_group_full_credit_test_issue_input_invalid' USING ERRCODE='22023';
  END IF;
  SELECT * INTO intent FROM gridex_invoice_groups.full_credit_review_intents x
    WHERE (x.company_id,x.id,x.environment)=(p_company_id,p_intent_id,'test');
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_full_credit_test_intent_missing' USING ERRCODE='P0002'; END IF;

  SELECT * INTO grouped FROM gridex_invoice_groups.drafts g
    WHERE (g.company_id,g.invoice_id,g.environment,g.provider)=(p_company_id,intent.original_invoice_id,'test','file_export')
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_full_credit_test_issue_forbidden' USING ERRCODE='42501'; END IF;
  SELECT * INTO receipt FROM gridex_invoice_groups.full_credit_test_issues r
    WHERE (r.company_id,r.original_invoice_id)=(p_company_id,intent.original_invoice_id);
  existing:=FOUND;
  SELECT * INTO original FROM public.customer_invoices i
    WHERE (i.company_id,i.customer_id,i.id)=(p_company_id,grouped.customer_id,intent.original_invoice_id)
      AND i.source_system='invoice_group_v1'
      AND (i.status IN ('issued','sent','paid','overdue') OR (existing AND i.status='credited'))
      AND i.currency='SEK' AND i.issued_at IS NOT NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001'; END IF;
  PERFORM FROM public.companies c WHERE c.id=p_company_id AND c.billing_provider_environment='test'
    AND c.invoice_export_target_system='file_export' AND c.status IN ('active','onboarding')
    AND c.is_active AND NOT c.is_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_full_credit_test_issue_forbidden' USING ERRCODE='42501'; END IF;

  SELECT * INTO finance FROM gridex_invoice_groups.full_credit_finance_decisions f
    WHERE (f.company_id,f.intent_id,f.id,f.environment,f.original_invoice_id,f.outcome)=
      (p_company_id,intent.id,p_finance_decision_id,'test',intent.original_invoice_id,'approved');
  IF NOT FOUND OR p_intent_sha256 IS DISTINCT FROM gridex_invoice_groups.full_credit_intent_sha256_v1(intent)
    OR (finance.intent_sha256,finance.original_review_hash,finance.original_document_sha256,finance.original_calculation_sha256)
      IS DISTINCT FROM (p_intent_sha256,intent.original_review_hash,intent.original_document_sha256,intent.original_calculation_sha256) THEN
    RAISE EXCEPTION 'invoice_group_full_credit_finance_approval_required' USING ERRCODE='23514';
  END IF;
  SELECT * INTO orig_issue FROM gridex_invoice_groups.issue_outcomes o
    WHERE (o.company_id,o.invoice_id,o.outcome)=(p_company_id,intent.original_invoice_id,'issued') FOR SHARE;
  IF NOT FOUND OR (orig_issue.review_hash,orig_issue.number,orig_issue.effective_at) IS DISTINCT FROM
    (intent.original_review_hash,original.invoice_number,original.issued_at)
    OR intent.original_review_hash IS DISTINCT FROM gridex_invoice_groups.review_hash(p_company_id,intent.original_invoice_id,
      grouped.billing_month,grouped.provider,grouped.environment,original.calculation_snapshot,grouped.intent)
    OR NOT EXISTS(SELECT FROM gridex_invoice_groups.approvals a
      WHERE (a.company_id,a.invoice_id,a.review_hash)=(p_company_id,intent.original_invoice_id,intent.original_review_hash))
    OR intent.original_calculation_sha256 IS DISTINCT FROM original.calculation_snapshot_sha256
    OR intent.original_calculation_sha256 IS DISTINCT FROM encode(sha256(convert_to(original.calculation_snapshot::text,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001';
  END IF;
  document:=gridex_invoice_groups.verified_neutral_file_source(p_company_id,intent.original_invoice_id,intent.original_review_hash);
  IF document.body_sha256 IS DISTINCT FROM intent.original_document_sha256 THEN
    RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001';
  END IF;
  IF existing THEN
    IF (receipt.intent_id,receipt.finance_decision_id,receipt.intent_sha256,receipt.issued_by) IS DISTINCT FROM
      (intent.id,finance.id,p_intent_sha256,p_actor_user_id)
      OR receipt.body_sha256 IS DISTINCT FROM encode(sha256(receipt.body),'hex') THEN
      RAISE EXCEPTION 'invoice_group_full_credit_test_issue_conflict' USING ERRCODE='23505';
    END IF;
  ELSE
    parsed:=convert_from(document.body,'UTF8')::jsonb;
    projection:=gridex_invoice_groups.project_frozen_full_credit_v1(parsed);
    IF ((parsed->>'amountExVat')::numeric,(parsed->>'vatAmount')::numeric,(parsed->>'amountIncVat')::numeric)
      IS DISTINCT FROM (original.amount_ex_vat,original.vat_amount,original.amount_inc_vat) THEN
      RAISE EXCEPTION 'invoice_group_full_credit_original_changed' USING ERRCODE='40001';
    END IF;
    series:=gridex_invoice_groups.qualified_internal_series(p_company_id,'test');
    PERFORM FROM public.company_number_sequences n WHERE (n.company_id,n.sequence_key)=(p_company_id,series)
      AND n.metadata#>>'{invoice_issuer,company_id}'=p_company_id::text
      AND n.metadata#>>'{invoice_issuer,environment}'='test' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_issue_issuer_required' USING ERRCODE='23514'; END IF;

    credit_no:=public.gridex_next_document_number(p_company_id,series,NULL);
    IF NOT pg_try_advisory_xact_lock(hashtextextended(p_company_id::text||':issued-invoice-number:'||credit_no,0)) THEN
      RAISE EXCEPTION 'invoice_group_number_busy' USING ERRCODE='55P03';
    END IF;
    IF EXISTS(SELECT FROM public.customer_invoices i WHERE (i.company_id,i.invoice_number)=(p_company_id,credit_no))
      OR EXISTS(SELECT FROM gridex_invoice_groups.issue_outcomes o WHERE (o.company_id,o.number)=(p_company_id,credit_no))
      OR EXISTS(SELECT FROM gridex_invoice_groups.full_credit_test_issues c WHERE (c.company_id,c.credit_number)=(p_company_id,credit_no)) THEN
      RAISE EXCEPTION 'invoice_group_number_collision' USING ERRCODE='23505';
    END IF;
    frozen:=convert_to((jsonb_build_object(
      'format','gridex_internal_test_full_credit_v1','environment','test','creditId',credit_id,
      'creditNumber',credit_no,'issuedDate',(issue_time AT TIME ZONE 'Europe/Stockholm')::date,
      'original',jsonb_build_object('invoiceId',original.id,'invoiceNumber',original.invoice_number,
        'invoiceReference',original.invoice_reference,'issuedDate',parsed->'issuedDate','reviewHash',intent.original_review_hash,
        'documentSha256',intent.original_document_sha256,'calculationSha256',intent.original_calculation_sha256),
      'financeDecisionId',finance.id,'intentSha256',p_intent_sha256
    )||projection)::text,'UTF8');
    INSERT INTO gridex_invoice_groups.full_credit_test_issues(
      company_id,original_invoice_id,intent_id,finance_decision_id,intent_sha256,id,series_key,credit_number,issued_by,issued_at,body,body_sha256
    ) VALUES(p_company_id,original.id,intent.id,finance.id,p_intent_sha256,credit_id,series,credit_no,p_actor_user_id,issue_time,
      frozen,encode(sha256(frozen),'hex')) RETURNING * INTO receipt;
    INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
    VALUES(p_company_id,p_actor_user_id,'invoice_group_full_credit_test',receipt.id::text,
      'invoice_group_full_credit_test_issued',jsonb_build_object('originalInvoiceId',original.id,'intentId',intent.id,
        'financeDecisionId',finance.id,'bodySha256',receipt.body_sha256,'environment','test'));
  END IF;
  RETURN jsonb_build_object('creditId',receipt.id,'creditNumber',receipt.credit_number,'bodySha256',receipt.body_sha256,
    'originalInvoiceId',receipt.original_invoice_id,'issuedAt',receipt.issued_at,'environment','test',
    'status','internal_test_credit_issued','existing',existing);
END;
$issue$;
REVOKE ALL ON FUNCTION public.gridex_issue_group_full_credit_test_v1(uuid,uuid,uuid,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_issue_group_full_credit_test_v1(uuid,uuid,uuid,text,uuid)
  TO service_role;
DO $preflight$
BEGIN
  IF encode(sha256(convert_to((SELECT prosrc FROM pg_proc
    WHERE oid='gridex_invoice_groups.fence_number()'::regprocedure),'UTF8')),'hex')
    IS DISTINCT FROM 'a491afe9589ae95887123285813db6c052546911ef2f89421315db2194f49d7c' THEN
    RAISE EXCEPTION 'full_credit_test_number_fence_predecessor_changed';
  END IF;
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
      WHERE (c.company_id,c.credit_number)=(NEW.company_id,NEW.invoice_number)) THEN
    RAISE EXCEPTION 'invoice_group_number_collision' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END
$$;

-- Experimental TEST source preparation. Never publishes a ready billing_underlays row.
CREATE TABLE gridex_invoice_groups.corrected_basis_test_receipts (
  company_id uuid NOT NULL,
  credit_id uuid NOT NULL REFERENCES gridex_invoice_groups.full_credit_test_issues(id),
  original_underlay_id uuid NOT NULL REFERENCES public.billing_underlays(id),
  actor_user_id uuid NOT NULL,
  basis jsonb NOT NULL,
  basis_sha256 text NOT NULL CHECK (basis_sha256=encode(sha256(convert_to(basis::text,'UTF8')),'hex')),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY(company_id,credit_id,original_underlay_id)
);
ALTER TABLE gridex_invoice_groups.corrected_basis_test_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.corrected_basis_test_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER corrected_basis_test_receipt_no_update_delete
  BEFORE UPDATE OR DELETE ON gridex_invoice_groups.corrected_basis_test_receipts
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.deny_full_credit_test_issue_mutation_v1();
CREATE TRIGGER corrected_basis_test_receipt_no_truncate
  BEFORE TRUNCATE ON gridex_invoice_groups.corrected_basis_test_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.deny_full_credit_test_issue_mutation_v1();

-- Inputs come exclusively from the scoped and locked native function below.
-- This component only verifies coverage and computes exact quantities.
CREATE FUNCTION gridex_invoice_groups.project_test_corrected_segments_v1(
  p_from timestamptz,p_to timestamptz,p_rows jsonb
) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path TO pg_catalog SET timezone='UTC'
AS $project$
DECLARE
  f jsonb;
  p_start timestamptz;
  p_end timestamptz;
  p_cursor timestamptz:=p_from;
  n numeric:=0;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_to<=p_from
    OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 5000
    OR (SELECT count(DISTINCT r->>'id') FROM jsonb_array_elements(p_rows) r)<>jsonb_array_length(p_rows)
  THEN RAISE EXCEPTION 'corrected_basis_test_coverage_unavailable' USING ERRCODE='23514'; END IF;
  FOR f IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    IF coalesce(pg_input_is_valid(f->>'start','timestamp with time zone'),false) IS NOT TRUE
      OR coalesce(pg_input_is_valid(f->>'end','timestamp with time zone'),false) IS NOT TRUE
      OR coalesce(f->>'quantityKwh','') !~ '^[0-9]+(\.[0-9]+)?$'
    THEN RAISE EXCEPTION 'corrected_basis_test_coverage_unavailable' USING ERRCODE='23514'; END IF;
    p_start:=(f->>'start')::timestamptz;p_end:=(f->>'end')::timestamptz;
    IF p_start IS DISTINCT FROM p_cursor OR p_end<=p_start OR p_end>p_to
    THEN RAISE EXCEPTION 'corrected_basis_test_coverage_unavailable' USING ERRCODE='23514'; END IF;
    p_cursor:=p_end;
    n:=n+(f->>'quantityKwh')::numeric;
  END LOOP;
  IF p_cursor IS DISTINCT FROM p_to
  THEN RAISE EXCEPTION 'corrected_basis_test_coverage_unavailable' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('totalKwh',trim_scale(n)::text,'sourceCount',jsonb_array_length(p_rows),'sources',p_rows);
END
$project$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.project_test_corrected_segments_v1(timestamptz,timestamptz,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_invoice_groups.list_test_corrected_locators_v1(
  p_company uuid,p_customer uuid,p_point uuid,p_supply uuid,p_from timestamptz,p_to timestamptz
) RETURNS uuid[]
LANGUAGE sql VOLATILE SET search_path TO pg_catalog
AS $locate$
  SELECT array_agg(candidate.id ORDER BY candidate.id) FROM (
    SELECT n.id FROM public.normalized_metering_values n
    WHERE (n.company_id,n.customer_id,n.metering_point_id,n.supply_period_id)=(p_company,p_customer,p_point,p_supply)
      AND n.revision_status='current' AND n.billing_gate_status='eligible' AND n.billing_status='billable'
      AND n.direction IN ('consumption','net_consumption')
      AND n.period_start<p_to AND n.period_end>p_from
    ORDER BY n.id LIMIT 5001
  ) candidate
$locate$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.list_test_corrected_locators_v1(uuid,uuid,uuid,uuid,timestamptz,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;

-- Internal only. NULL expected digest previews; a matching digest stores a
-- private frozen cohort. Neither mode claims that the credit is booked.
CREATE FUNCTION gridex_invoice_groups.prepare_test_corrected_basis_v1(
  p_company uuid,p_actor uuid,p_credit uuid,p_original_underlay uuid,p_expected_sha256 text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET timezone='UTC' SET lock_timeout='750ms'
AS $prepare$
DECLARE
  credit gridex_invoice_groups.full_credit_test_issues%ROWTYPE;
  prior gridex_invoice_groups.corrected_basis_test_receipts%ROWTYPE;
  original jsonb;
  previous_binding text;
  p_customer uuid;
  p_point uuid;
  p_site uuid;
  p_supply uuid;
  p_from timestamptz;
  p_to timestamptz;
  candidates uuid[];
  packed_bases jsonb;
  facts jsonb;
  source_neighbors jsonb;
  legal_basis jsonb;
  exact_basis jsonb;
  digest text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR public.gridex_actor_has_company_permission(p_actor,p_company,'billing_underlay.export') IS NOT TRUE
  THEN RAISE EXCEPTION 'corrected_basis_test_forbidden' USING ERRCODE='42501'; END IF;
  IF p_expected_sha256 IS NOT NULL AND p_expected_sha256 !~ '^[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'corrected_basis_test_digest_invalid' USING ERRCODE='22023'; END IF;
  SELECT * INTO credit FROM gridex_invoice_groups.full_credit_test_issues c
    WHERE (c.company_id,c.id,c.environment)=(p_company,p_credit,'test');
  IF NOT FOUND THEN RAISE EXCEPTION 'corrected_basis_test_credit_unavailable' USING ERRCODE='P0002'; END IF;

  PERFORM FROM public.companies c WHERE (c.id,c.billing_provider_environment,c.invoice_export_target_system)=
    (p_company,'test','file_export') AND c.is_active AND NOT c.is_paused AND c.status IN ('active','onboarding');
  IF NOT FOUND THEN RAISE EXCEPTION 'corrected_basis_test_forbidden' USING ERRCODE='42501'; END IF;
  -- Existing legal graph order precedes origin reads that share-lock supply.
  PERFORM gridex_bilateral_prodat.lock_supply_v1();
  PERFORM gridex_regulated_supply.lock_graph_v1();

  -- The credit observer and archive retain their own locks. Establish the
  -- existing grouped owner first and keep any lock wait bounded.
  PERFORM FROM gridex_invoice_groups.drafts g
    WHERE (g.company_id,g.invoice_id,g.environment,g.provider)=(p_company,credit.original_invoice_id,'test','file_export')
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'corrected_basis_test_forbidden' USING ERRCODE='42501'; END IF;
  original:=public.gridex_read_invoice_correction_origin_v1(p_company,credit.original_invoice_id,p_actor,p_original_underlay);
  IF (original->>'kind',original->>'environment',original->>'underlayId') IS DISTINCT FROM
      ('grouped_member','test',p_original_underlay::text)
    OR NOT EXISTS(SELECT FROM public.companies c WHERE (c.id,c.billing_provider_environment,c.invoice_export_target_system)=
      (p_company,'test','file_export') AND c.is_active AND NOT c.is_paused AND c.status IN ('active','onboarding'))
    OR credit.body_sha256 IS DISTINCT FROM encode(sha256(credit.body),'hex')
    OR (convert_from(credit.body,'UTF8')::jsonb#>>'{original,documentSha256}',
        convert_from(credit.body,'UTF8')::jsonb#>>'{original,calculationSha256}',
        convert_from(credit.body,'UTF8')::jsonb#>>'{original,reviewHash}')
      IS DISTINCT FROM (original->>'documentSha256',original->>'calculationSha256',original->>'reviewHash')
  THEN RAISE EXCEPTION 'corrected_basis_test_original_unavailable' USING ERRCODE='23514'; END IF;
  -- Do not permit a TEST preview to survive company reconfiguration during the call.
  PERFORM FROM public.companies c WHERE (c.id,c.billing_provider_environment,c.invoice_export_target_system)=
    (p_company,'test','file_export') AND c.is_active AND NOT c.is_paused AND c.status IN ('active','onboarding') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'corrected_basis_test_forbidden' USING ERRCODE='42501'; END IF;

  previous_binding:=original->>'sourceBasisSha256';
  p_customer:=(original->>'customerId')::uuid;p_site:=(original->>'siteId')::uuid;
  p_point:=(original->>'meteringPointId')::uuid;p_supply:=(original->>'supplyPeriodId')::uuid;
  p_from:=(original->>'periodStart')::timestamptz;p_to:=(original->>'periodEnd')::timestamptz;
  IF NOT coalesce(previous_binding ~ '^[a-f0-9]{64}$',false)
  THEN RAISE EXCEPTION 'corrected_basis_test_original_unavailable' USING ERRCODE='23514'; END IF;

  candidates:=gridex_invoice_groups.list_test_corrected_locators_v1(p_company,p_customer,p_point,p_supply,p_from,p_to);
  IF coalesce(cardinality(candidates),0) NOT BETWEEN 1 AND 5000
  THEN RAISE EXCEPTION 'corrected_basis_test_coverage_unavailable' USING ERRCODE='23514'; END IF;
  PERFORM gridex_billing_source.lock_values_v1(p_company,candidates,p_supply);
  IF candidates IS DISTINCT FROM
    gridex_invoice_groups.list_test_corrected_locators_v1(p_company,p_customer,p_point,p_supply,p_from,p_to)
  THEN RAISE EXCEPTION 'corrected_basis_test_sources_changed' USING ERRCODE='40001'; END IF;
  legal_basis:=gridex_received_sources.billing_supply_basis_v1(p_company,p_supply,p_from,p_to);
  IF (legal_basis->>'qualified',legal_basis->>'periodId',legal_basis->>'customerId',legal_basis->>'meteringPointId')
    IS DISTINCT FROM ('true',p_supply::text,p_customer::text,p_point::text)
  THEN RAISE EXCEPTION 'corrected_basis_test_legal_source_unavailable' USING ERRCODE='23514'; END IF;
  packed_bases:=gridex_billing_source.bases_v1(p_company,candidates,true,false);

  SELECT jsonb_agg(jsonb_build_object('id',n.id,'sourceMessageId',n.source_message_id,
    'sourcePayloadSha256',b.value->'sourcePayloadHash','contractSha256',b.value->'contractHash',
    'ordinal',b.value->'observationOrdinal','revisionNumber',n.revision_number,'start',n.period_start,'end',n.period_end,
    'quantityKwh',b.value->'quantityKwh','productCode',b.value->'productCode','registerCode',b.value->'registerCode')
    ORDER BY n.period_start,n.period_end,n.id)
  INTO facts
  FROM unnest(candidates) WITH ORDINALITY requested(id,pos)
  JOIN public.normalized_metering_values n ON (n.company_id,n.id)=(p_company,requested.id)
  JOIN public.ediel_messages s ON (s.company_id,s.id,s.environment,s.direction)=(p_company,n.source_message_id,'test','inbound')
  CROSS JOIN LATERAL (SELECT gridex_billing_source.basis_entry_v1(packed_bases->(requested.pos::int-1)) value) b
  WHERE (n.customer_id,n.metering_point_id,n.supply_period_id,coalesce(n.customer_site_id,n.site_id))=(p_customer,p_point,p_supply,p_site)
    AND (n.site_id IS NULL OR n.site_id=p_site)
    AND n.unit='kWh' AND n.revision_status='current' AND n.billing_gate_status='eligible' AND n.billing_status='billable'
    AND n.direction IN ('consumption','net_consumption')
    AND b.value->>'qualified'='true' AND b.value->>'qualityEstablished'='true'
    AND b.value->'quality'='null'::jsonb AND b.value->>'quantityType'='136'
    AND b.value->>'sourceMessageId'=n.source_message_id::text AND b.value->>'normalizedValueId'=n.id::text
    AND b.value->>'sourcePayloadHash' ~ '^[a-f0-9]{64}$' AND b.value->>'contractHash' ~ '^[a-f0-9]{64}$'
    AND b.value->>'observationOrdinal' ~ '^[0-9]+$';
  IF jsonb_array_length(coalesce(facts,'[]'))<>cardinality(candidates)
  THEN RAISE EXCEPTION 'corrected_basis_test_source_unqualified' USING ERRCODE='23514'; END IF;

  -- Positive lineage is required here. An original estimate that never had
  -- a normalized predecessor needs an explicit separately qualified owner.
  SELECT jsonb_agg(jsonb_build_object('oldValueId',j.previous_normalized_value_id,'newValueId',j.new_normalized_value_id,
    'sourceMessageId',j.new_source_message_id) ORDER BY j.new_normalized_value_id,j.previous_normalized_value_id)
  INTO source_neighbors FROM gridex_billing_source.correction_journal j
  WHERE (j.company_id,j.underlay_id,j.old_source_basis_hash)=(p_company,p_original_underlay,previous_binding)
    AND j.new_normalized_value_id=ANY(candidates)
    AND EXISTS (SELECT FROM jsonb_array_elements(facts) f
      WHERE f->>'id'=j.new_normalized_value_id::text AND f->>'sourceMessageId'=j.new_source_message_id::text);
  IF source_neighbors IS NULL
  THEN RAISE EXCEPTION 'corrected_basis_test_predecessor_required' USING ERRCODE='23514'; END IF;

  exact_basis:=jsonb_build_object('version',1,'environment','test','reconciliationRole','charge_final',
    'companyId',p_company,'original',original,'internalTestCreditId',credit.id,
    'internalTestCreditSha256',credit.body_sha256,'lineage',source_neighbors,'legalSupplyBasis',legal_basis,
    'metering',gridex_invoice_groups.project_test_corrected_segments_v1(p_from,p_to,facts));
  digest:=encode(sha256(convert_to(exact_basis::text,'UTF8')),'hex');
  IF p_expected_sha256 IS NULL THEN
    RETURN jsonb_build_object('status','test_basis_preview','basisSha256',digest,'basis',exact_basis);
  END IF;
  IF p_expected_sha256 IS DISTINCT FROM digest
  THEN RAISE EXCEPTION 'corrected_basis_test_sources_changed' USING ERRCODE='40001'; END IF;
  SELECT * INTO prior FROM gridex_invoice_groups.corrected_basis_test_receipts r
    WHERE (r.company_id,r.credit_id,r.original_underlay_id)=(p_company,p_credit,p_original_underlay);
  IF FOUND THEN
    IF (prior.actor_user_id,prior.basis_sha256,prior.basis) IS DISTINCT FROM (p_actor,digest,exact_basis)
    THEN RAISE EXCEPTION 'corrected_basis_test_requires_review' USING ERRCODE='23505'; END IF;
    RETURN jsonb_build_object('status','test_basis_prepared','basisSha256',digest,'replayed',true);
  END IF;
  INSERT INTO gridex_invoice_groups.corrected_basis_test_receipts(company_id,credit_id,original_underlay_id,actor_user_id,basis,basis_sha256)
    VALUES(p_company,p_credit,p_original_underlay,p_actor,exact_basis,digest);
  RETURN jsonb_build_object('status','test_basis_prepared','basisSha256',digest,'replayed',false);
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'corrected_basis_test_busy' USING ERRCODE='55P03';
END
$prepare$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.prepare_test_corrected_basis_v1(uuid,uuid,uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
