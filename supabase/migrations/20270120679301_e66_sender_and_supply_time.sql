-- SIM-01 and SIM-03. The sender of the meter values was never compared with the
-- grid owner of the point: the point was compared with itself. Values outside
-- the supply were accepted and quarantined, although the company had no supply.
--   E55: the legal sender (NAD+MS) is not the grid owner of the point. An agent
--        that sends for the right grid owner has that grid owner in NAD+MS.
--   E50: the delivery period is not wholly inside the company's supply (decision
--        E14). The quarantine (decision E13) stays when the point has no registered
--        supply, or while one that can cover the period waits for its confirmation.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_e66_intake.foreign_sender_v1(p_company uuid,p_source uuid,p_point uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  -- Unknown on either side is no answer, so nothing is rejected.
  SELECT coalesce((SELECT sent.sender<>ALL(own.ids) FROM (
      SELECT gridex_ack_authority.wire_v1(m.raw_payload)->>'legalSender' sender FROM public.ediel_messages m
      WHERE (m.company_id,m.id,m.message_family,m.message_code)=(p_company,p_source,'UTILTS','E66')) sent
    CROSS JOIN (SELECT array_agg(btrim(g.ediel_id))||coalesce(array_agg(i.identifier_value) FILTER (WHERE i.identifier_value IS NOT NULL),'{}') ids
      FROM public.metering_points p JOIN public.grid_owners g ON g.id=p.grid_owner_id
      LEFT JOIN public.platform_actor_identifiers i ON i.actor_id=g.platform_market_actor_id AND lower(i.identifier_type) IN ('edielid','ediel_id')
      WHERE (p.company_id,p.id)=(p_company,p_point) AND nullif(btrim(g.ediel_id),'') IS NOT NULL) own
    WHERE sent.sender IS NOT NULL AND own.ids IS NOT NULL),false)
$$;

CREATE FUNCTION gridex_e66_intake.outside_supply_v1(p_company uuid,p_point uuid,p_start timestamptz,p_end timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  -- The same limits as gridex_metering_supply_period_match_v1. A change of
  -- customer inside the period is covered by both supplies together.
  SELECT p_start<p_end AND NOT coalesce(tstzrange(p_start,p_end)<@(SELECT range_agg(tstzrange(x.a,greatest(x.a,x.b))) FROM (
      SELECT coalesce(sp.market_start_at,coalesce(sp.actual_start_date,sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') a,
        coalesce(sp.market_end_at,CASE WHEN sp.source='ediel_qualified_source' AND sp.source_process='supplier_switch_confirmation'
          AND sp.source_message_id IS NOT NULL AND sp.source_end_message_id IS NULL AND sp.actual_end_date IS NULL
          AND sp.status IN ('active','confirmed_by_grid_owner') AND sp.market_start_at IS NOT NULL
          AND sp.metadata->>'planned_end_source'='customer_lifecycle_close' AND sp.metadata->>'planned_end_reason'='move_out'
          AND sp.metadata->>'planned_end_recorded_at' IS NOT NULL
          THEN (sp.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00'
          ELSE (coalesce(sp.actual_end_date,sp.end_date)+1)::timestamp AT TIME ZONE 'Europe/Stockholm' END,'infinity') b
      FROM public.customer_supply_periods sp WHERE (sp.company_id,sp.metering_point_id)=(p_company,p_point)
        AND sp.status IN ('active','confirmed_by_grid_owner','ending','ended')) x WHERE x.a IS NOT NULL),false)
    -- A point without any registered supply is a missing link, so decision E13 keeps
    -- it in quarantine. A company that has no supply at all cannot miss a link.
    AND (EXISTS(SELECT FROM public.customer_supply_periods sp WHERE (sp.company_id,sp.metering_point_id)=(p_company,p_point)
        AND sp.status IN ('active','confirmed_by_grid_owner','ending','ended'))
      OR NOT EXISTS(SELECT FROM public.customer_supply_periods sp WHERE sp.company_id=p_company)
        AND NOT EXISTS(SELECT FROM public.customer_contracts k WHERE (k.company_id,k.metering_point_id)=(p_company,p_point)
          AND k.status IN ('signed','active')))
    -- A supply without its confirmation can still cover the period.
    AND NOT EXISTS(SELECT FROM public.customer_supply_periods sp WHERE (sp.company_id,sp.metering_point_id)=(p_company,p_point)
      AND sp.status NOT IN ('active','confirmed_by_grid_owner','ending','ended','cancelled','rejected')
      AND coalesce(sp.actual_start_date,sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm'<p_end)
    AND NOT EXISTS(SELECT FROM public.supplier_switch_requests r WHERE (r.company_id,r.metering_point_id)=(p_company,p_point)
      AND r.status IN ('queued','submitted','accepted','completed','manual_followup_required','cancellation_requested','cancellation_sent')
      AND coalesce(r.request_type,'')<>'move_out_takeover' AND r.process_type IS DISTINCT FROM 'move_out'
      AND coalesce(r.confirmed_start_date,r.requested_start_date)::timestamp AT TIME ZONE 'Europe/Stockholm'<p_end
      AND NOT EXISTS(SELECT FROM public.customer_supply_periods sp WHERE (sp.company_id,sp.metering_point_id)=(p_company,p_point)
        AND (sp.source_switch_request_id=r.id OR coalesce(sp.contract_id,sp.customer_contract_id)=coalesce(r.contract_id,r.customer_contract_id))))
$$;

-- What the processing needs about every series before it decides the reply.
CREATE FUNCTION public.gridex_read_e66_series_basis_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_series jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  service boolean;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF jsonb_typeof(p_series) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'e66_series_basis_required' USING ERRCODE='22023';
  END IF;
  -- An energy service company has an assignment, not a supply.
  SELECT m.application_reference LIKE '23-DGI-%' INTO STRICT service FROM public.ediel_messages m WHERE m.id=w.source_id;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('transactionId',s->>'transactionId',
      'foreignSender',gridex_e66_intake.foreign_sender_v1(w.company_id,w.source_id,(s->>'meteringPointId')::uuid),
      'outsideSupply',service IS FALSE AND coalesce(gridex_e66_intake.outside_supply_v1(w.company_id,(s->>'meteringPointId')::uuid,
        (s->>'start')::timestamptz,(s->>'end')::timestamptz),false)) ORDER BY n)
    FROM jsonb_array_elements(p_series) WITH ORDINALITY x(s,n)
    WHERE EXISTS(SELECT FROM public.metering_points p WHERE (p.company_id,p.id)=(w.company_id,(s->>'meteringPointId')::uuid))),'[]');
END $$;

-- The reply for a value that cannot be stored compares the sender as well.
DO $patch$
DECLARE
  body text:=pg_get_functiondef('gridex_e66_intake.unstorable_code_v1(uuid,jsonb,text)'::regprocedure);
  before constant text:=$q$    WHEN p.grid_owner_id::text IS DISTINCT FROM p_contract#>>'{metering,gridOwnerId}' THEN 'E55'$q$;
BEGIN
  IF length(body)-length(replace(body,before,''))<>length(before) THEN RAISE EXCEPTION 'e66_unstorable_code_changed'; END IF;
  EXECUTE replace(body,before,$q$    WHEN p.grid_owner_id::text IS DISTINCT FROM p_contract#>>'{metering,gridOwnerId}'
      OR EXISTS(SELECT FROM gridex_utilts_binding.contracts k WHERE (k.company_id,k.transaction_id,k.contract)=(p_company,p_contract->>'transactionId',p_contract)
        AND gridex_e66_intake.foreign_sender_v1(p_company,k.source_message_id,p.id)) THEN 'E55'$q$);
END $patch$;

REVOKE ALL ON FUNCTION gridex_e66_intake.foreign_sender_v1(uuid,uuid,uuid),
  gridex_e66_intake.outside_supply_v1(uuid,uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_read_e66_series_basis_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_e66_series_basis_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb) TO service_role;
COMMIT;
