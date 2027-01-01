-- Two steps before the answer to an E66 joined the file's values in an order the planner chose. Without current table
-- statistics it could compare every value in the file with every stored value, and a month then passed the 8 second limit.
-- Each value is now read by its own key, in a fixed order (OFFSET 0 keeps the order), so the time follows the file size.
-- The conditions, answers, errors, locks and rights are the same.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $apply$
DECLARE target regprocedure; src text; updated text; attributes jsonb; change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('public.gridex_seal_e66_completion_v1(uuid,text,uuid,uuid,uuid,uuid)',
     $a$SELECT count(*) INTO actual FROM jsonb_array_elements(c->'observations') WITH ORDINALITY o(v,i)
 JOIN gridex_e66_metering_stage.effects e ON e.source_id=p_source AND e.ordinal=o.i-1
 JOIN public.metering_values m ON m.id=e.metering_id AND m.company_id=p_company
 JOIN public.normalized_metering_values n ON n.id=e.normalized_id AND n.company_id=p_company AND n.source_metering_value_id=m.id
 WHERE m.is_current AND m.revision_status='current' AND n.revision_status='current'
  AND CASE WHEN service_values THEN true WHEN (m.source_ediel_message_id,n.source_message_id)=(p_source,p_source) THEN
  m.source_transaction_reference=j.transaction_id AND n.source_transaction_reference=j.transaction_id
  AND m.raw_payload->'sourceOrdinal'=o.v->'sourceOrdinal' AND n.raw_payload->'sourceOrdinal'=o.v->'sourceOrdinal'
  AND m.billing_status='billable' AND m.billing_gate_status='eligible' AND n.billing_status='billable' AND n.billing_gate_status='eligible'
  AND m.billing_gate_snapshot=n.billing_gate_snapshot
  AND n.billing_gate_snapshot#>>'{supply_source_basis,qualified}'='true'
  AND n.billing_gate_snapshot#>>'{supply_source_basis,periodId}'=n.supply_period_id::text
  AND n.billing_gate_snapshot#>>'{source_basis,qualified}'='true'
  AND n.billing_gate_snapshot#>>'{source_basis,sourcePayloadHash}'=j.raw_hash
  AND n.billing_gate_snapshot#>>'{source_basis,contractHash}'=j.contract_hash
  AND n.billing_gate_snapshot#>>'{source_basis,observationOrdinal}'=e.ordinal::text
  ELSE gridex_e66_intake.has_retained_e66_primary_v1(j,e.ordinal,m,n) END;$a$,
     $b$SELECT count(*) INTO actual FROM jsonb_array_elements(c->'observations') WITH ORDINALITY o(v,i)
 CROSS JOIN LATERAL (SELECT x.ordinal,x.metering_id,x.normalized_id FROM gridex_e66_metering_stage.effects x
  WHERE x.source_id=p_source AND x.ordinal=(o.i-1)::integer OFFSET 0) e
 JOIN LATERAL (SELECT x.*,x AS stored FROM public.metering_values x WHERE x.id=e.metering_id OFFSET 0) m ON m.company_id=p_company
 JOIN LATERAL (SELECT x.*,x AS stored FROM public.normalized_metering_values x WHERE x.id=e.normalized_id OFFSET 0) n
  ON n.company_id=p_company AND n.source_metering_value_id=m.id
 WHERE m.is_current AND m.revision_status='current' AND n.revision_status='current'
  AND CASE WHEN service_values THEN true WHEN (m.source_ediel_message_id,n.source_message_id)=(p_source,p_source) THEN
  m.source_transaction_reference=j.transaction_id AND n.source_transaction_reference=j.transaction_id
  AND m.raw_payload->'sourceOrdinal'=o.v->'sourceOrdinal' AND n.raw_payload->'sourceOrdinal'=o.v->'sourceOrdinal'
  AND m.billing_status='billable' AND m.billing_gate_status='eligible' AND n.billing_status='billable' AND n.billing_gate_status='eligible'
  AND m.billing_gate_snapshot=n.billing_gate_snapshot
  AND n.billing_gate_snapshot#>>'{supply_source_basis,qualified}'='true'
  AND n.billing_gate_snapshot#>>'{supply_source_basis,periodId}'=n.supply_period_id::text
  AND n.billing_gate_snapshot#>>'{source_basis,qualified}'='true'
  AND n.billing_gate_snapshot#>>'{source_basis,sourcePayloadHash}'=j.raw_hash
  AND n.billing_gate_snapshot#>>'{source_basis,contractHash}'=j.contract_hash
  AND n.billing_gate_snapshot#>>'{source_basis,observationOrdinal}'=e.ordinal::text
  ELSE gridex_e66_intake.has_retained_e66_primary_v1(j,e.ordinal,m.stored,n.stored) END;$b$),
    -- Starts from the newer files for the same metering point, usually none, instead of from every value in this file.
    ('gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid)',
     $a$  SELECT EXISTS (
    SELECT FROM gridex_e66_intake.qualified q
    JOIN gridex_utilts_binding.contracts c
      ON (c.company_id,c.source_message_id,c.transaction_id,c.series_id,c.contract_hash)
        =(p_company,q.source_id,q.transaction_id,q.series_id,q.contract_hash)
    JOIN public.meter_reading_series own ON (own.company_id,own.id)=(p_company,q.series_id)
    CROSS JOIN LATERAL jsonb_array_elements(c.contract->'observations') WITH ORDINALITY x(o,slot)
    JOIN public.metering_values m ON m.company_id=p_company AND m.is_current AND m.revision_status='current'
      AND m.canonical_dedupe_key=concat_ws('|',p_company::text,c.contract#>>'{metering,meteringPointId}',o->>'periodStart',o->>'periodEnd',
        coalesce(o->>'registerCode','default-register'),coalesce(o->>'productCode','default-product'),o->>'direction',o->>'unit')
    LEFT JOIN gridex_e66_metering_stage.effects e ON (e.source_id,e.ordinal)=(p_source,slot::integer-1)
    WHERE q.source_id=p_source
      AND CASE WHEN e.source_id IS NULL THEN m.value_kwh IS DISTINCT FROM (o->>'quantity')::numeric OR m.quality_code IS DISTINCT FROM o->>'quality' ELSE e.metering_id<>m.id END
      AND EXISTS (SELECT FROM gridex_utilts_binding.metering_application_receipts r
        JOIN gridex_utilts_binding.contracts k
          ON (k.company_id,k.environment,k.source_message_id,k.transaction_id)=(r.company_id,r.environment,r.source_message_id,r.transaction_id)
        JOIN public.meter_reading_series h ON (h.company_id,h.id)=(k.company_id,k.series_id)
        WHERE (r.company_id,r.environment,r.value_id)=(p_company,c.environment,m.id) AND r.source_message_id<>p_source
          AND (h.period_start,h.period_end) IS DISTINCT FROM (own.period_start,own.period_end)
          AND (h.series_kind,h.message_code,h.external_metering_point_id,h.resolution)
            =(own.series_kind,own.message_code,own.external_metering_point_id,own.resolution)
          AND (h.grid_area_id,h.product_id) IS NOT DISTINCT FROM (own.grid_area_id,own.product_id)
          AND coalesce(h.latest_update_date,h.registration_date)>coalesce(own.latest_update_date,own.registration_date)))$a$,
     $b$  WITH file AS MATERIALIZED (
    SELECT c.environment,c.contract,own.* FROM gridex_e66_intake.qualified q
    JOIN gridex_utilts_binding.contracts c
      ON (c.company_id,c.source_message_id,c.transaction_id,c.series_id,c.contract_hash)
        =(p_company,q.source_id,q.transaction_id,q.series_id,q.contract_hash)
    JOIN public.meter_reading_series own ON (own.company_id,own.id)=(p_company,q.series_id)
    WHERE q.source_id=p_source
  ), hours AS MATERIALIZED (
    SELECT jsonb_object_agg(same.key,same.slots) AS by_key FROM (
      SELECT concat_ws('|',p_company::text,file.contract#>>'{metering,meteringPointId}',o->>'periodStart',o->>'periodEnd',
          coalesce(o->>'registerCode','default-register'),coalesce(o->>'productCode','default-product'),o->>'direction',o->>'unit') AS key,
        jsonb_agg(jsonb_build_object('slot',slot,'quantity',o->>'quantity','quality',o->>'quality')) AS slots
      FROM file CROSS JOIN LATERAL jsonb_array_elements(file.contract->'observations') WITH ORDINALITY x(o,slot) GROUP BY 1) same
  )
  SELECT EXISTS (
    SELECT FROM file
    CROSS JOIN LATERAL (SELECT h.id FROM public.meter_reading_series h WHERE h.company_id=p_company
      AND (h.period_start,h.period_end) IS DISTINCT FROM (file.period_start,file.period_end)
      AND (h.series_kind,h.message_code,h.external_metering_point_id,h.resolution)
        =(file.series_kind,file.message_code,file.external_metering_point_id,file.resolution)
      AND (h.grid_area_id,h.product_id) IS NOT DISTINCT FROM (file.grid_area_id,file.product_id)
      AND coalesce(h.latest_update_date,h.registration_date)>coalesce(file.latest_update_date,file.registration_date) OFFSET 0) h
    JOIN LATERAL (SELECT k.company_id,k.environment,k.source_message_id,k.transaction_id FROM gridex_utilts_binding.contracts k
      WHERE k.series_id=h.id OFFSET 0) k ON (k.company_id,k.environment)=(p_company,file.environment) AND k.source_message_id<>p_source
    CROSS JOIN LATERAL (SELECT r.value_id FROM gridex_utilts_binding.metering_application_receipts r
      WHERE (r.company_id,r.environment,r.source_message_id,r.transaction_id)
        =(p_company,k.environment,k.source_message_id,k.transaction_id) OFFSET 0) r
    JOIN LATERAL (SELECT m.id,m.company_id,m.is_current,m.revision_status,m.canonical_dedupe_key,m.value_kwh,m.quality_code
      FROM public.metering_values m WHERE m.id=r.value_id OFFSET 0) m
      ON m.company_id=p_company AND m.is_current AND m.revision_status='current'
    CROSS JOIN LATERAL jsonb_array_elements((SELECT by_key FROM hours)->m.canonical_dedupe_key) x(o)
    LEFT JOIN LATERAL (SELECT e.source_id,e.metering_id FROM gridex_e66_metering_stage.effects e
      WHERE (e.source_id,e.ordinal)=(p_source,(x.o->>'slot')::integer-1) OFFSET 0) e ON true
    WHERE CASE WHEN e.source_id IS NULL THEN m.value_kwh IS DISTINCT FROM (o->>'quantity')::numeric OR m.quality_code IS DISTINCT FROM o->>'quality' ELSE e.metering_id<>m.id END)$b$)
  ) c(signature,old_text,new_text) LOOP
    target:=change.signature::regprocedure;
    SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,attributes FROM pg_proc p WHERE p.oid=target;
    IF cardinality(string_to_array(src,change.old_text))<>2 THEN RAISE EXCEPTION 'e66_value_lookup_predecessor_changed: %',change.signature; END IF;
    updated:=replace(src,change.old_text,change.new_text);
    EXECUTE replace(pg_get_functiondef(target),src,updated);
    IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attributes)
    THEN RAISE EXCEPTION 'e66_value_lookup_attributes_changed: %',change.signature; END IF;
  END LOOP;
END $apply$;
-- The plan setting from 20270120679384 has nothing left to act on.
ALTER FUNCTION gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid) RESET enable_mergejoin;
COMMIT;
