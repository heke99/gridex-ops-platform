-- SIM-01 and SIM-03. The sender of the meter values was never compared with the
-- grid owner of the point: the point was compared with itself. Values outside
-- the supply were accepted and quarantined, although the company had no supply.
--   E55: the legal sender (NAD+MS) is not the grid owner that the received PRODAT
--        messages prove for the supply. An agent that sends for the right grid
--        owner has that grid owner in NAD+MS.
--   E50: the delivery period is not wholly inside the company's supply (decision
--        E14). The quarantine (decision E13) stays when the point has no registered
--        supply.
-- A refusal is only sent for a proven deviation. When the basis is unclear the file
-- waits with an open case. No value is stored and no answer is sent until then.
BEGIN;
SET LOCAL lock_timeout='5s';

-- An id can only be compared as an Ediel id (SVK, 260). GLN and EIC need an agreement.
CREATE FUNCTION gridex_e66_intake.legal_ediel_id_v1(p_raw text,p_role text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  WITH t AS MATERIALIZED (SELECT x,(x->>'index')::integer n FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(p_raw)) x
    WHERE x->>'tag' IN ('NAD','IDE','LIN'))
  SELECT CASE WHEN count(*)=1 THEN min(nullif(btrim(x#>>'{elements,2,0}'),'')) FILTER (WHERE x#>>'{elements,2,2}' IN ('260','SVK')) END
  FROM t WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'=p_role
    AND n<coalesce((SELECT min(d.n) FROM t d WHERE d.x->>'tag'<>'NAD'),2147483647)
$$;

-- foreign: proven to be another grid owner. unclear: neither proven nor disproven. NULL: the right sender.
CREATE FUNCTION gridex_e66_intake.sender_basis_v1(p_company uuid,p_sender text,p_point uuid,p_start timestamptz,p_end timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH point AS (SELECT p.grid_area_code,array_remove(ARRAY[p.metering_point_id,p.ediel_metering_point_id,p.meter_point_id],NULL) ids,nullif(btrim(g.ediel_id),'') registered,g.platform_market_actor_id actor
      FROM public.metering_points p LEFT JOIN public.grid_owners g ON g.id=p.grid_owner_id WHERE (p.company_id,p.id)=(p_company,p_point)),
  -- The start (Z04) and the end (Z05) of the supply come from the grid owner.
  proof AS (SELECT DISTINCT gridex_e66_intake.legal_ediel_id_v1(m.raw_payload,'FR') id
      FROM public.customer_supply_periods sp
      JOIN gridex_received_sources.supply_source_transitions t ON t.company_id=sp.company_id AND t.source_message_id IN (sp.source_message_id,sp.source_end_message_id)
      JOIN public.ediel_messages m ON (m.company_id,m.id)=(t.company_id,t.source_message_id)
      WHERE (sp.company_id,sp.metering_point_id)=(p_company,p_point) AND sp.status IN ('active','confirmed_by_grid_owner','ending','ended')
        AND (m.direction,m.message_family)=('inbound','PRODAT') AND t.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
        AND EXISTS(SELECT FROM jsonb_array_elements(t.resulting_states) own WHERE own->>'id'=sp.id::text)
        AND coalesce(sp.market_start_at,coalesce(sp.actual_start_date,sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm')<p_end
        AND coalesce(sp.market_end_at,(coalesce(sp.actual_end_date,sp.end_date)+1)::timestamp AT TIME ZONE INTERVAL '+01:00','infinity')>p_start),
  -- The same company can have several Ediel ids, each with its own validity.
  owner AS (SELECT i.actor_id FROM public.platform_actor_identifiers i JOIN proof ON proof.id=i.identifier_value WHERE lower(i.identifier_type) IN ('edielid','ediel_id')
      UNION SELECT actor FROM point WHERE actor IS NOT NULL),
  known AS (SELECT i.actor_id,coalesce(i.is_verified,false) AND (i.valid_from IS NULL OR i.valid_from::timestamp AT TIME ZONE INTERVAL '+01:00'<=p_start)
        AND (i.valid_to IS NULL OR (i.valid_to+1)::timestamp AT TIME ZONE INTERVAL '+01:00'>=p_end) valid
      FROM public.platform_actor_identifiers i WHERE i.identifier_value=p_sender AND lower(i.identifier_type) IN ('edielid','ediel_id')
        AND i.actor_id IN (SELECT actor_id FROM owner))
  SELECT CASE
    WHEN p_sender IS NULL OR NOT EXISTS(SELECT FROM point) THEN 'unclear'
    WHEN EXISTS(SELECT FROM proof WHERE id=p_sender) OR EXISTS(SELECT FROM known WHERE valid) THEN NULL
    WHEN EXISTS(SELECT FROM known) THEN 'unclear'
    WHEN (SELECT registered FROM point)=p_sender THEN NULL
    -- The grid owner in the register can be the customer's own statement. It counts as proof only together
    -- with the grid owner's messages and a grid area that belongs to the same grid owner for the whole period.
    -- A missing fact is no proof. A PRODAT from the sender about the point, also through its agent (NAD+FR),
    -- can mean that the grid has a new owner.
    WHEN EXISTS(SELECT FROM proof WHERE id IS NOT NULL) AND NOT EXISTS(SELECT FROM proof WHERE id IS NULL)
      AND (SELECT registered FROM point) IN (SELECT id FROM proof)
      AND EXISTS(SELECT FROM point JOIN public.platform_grid_areas a ON a.grid_area_code=point.grid_area_code
        JOIN public.platform_grid_owners g ON g.id=a.grid_owner_id
        WHERE a.is_active AND g.is_active AND btrim(g.ediel_id)=point.registered
          AND (a.valid_from IS NULL OR a.valid_from::timestamp AT TIME ZONE INTERVAL '+01:00'<=p_start)
          AND (a.valid_to IS NULL OR (a.valid_to+1)::timestamp AT TIME ZONE INTERVAL '+01:00'>=p_end))
      AND NOT EXISTS(SELECT FROM public.ediel_messages m WHERE m.company_id=p_company AND (m.direction,m.message_family)=('inbound','PRODAT')
        AND EXISTS(SELECT FROM point,unnest(point.ids) own WHERE own<>'' AND position(own IN m.raw_payload)>0)
        AND (m.sender_ediel_id=p_sender OR CASE WHEN position(p_sender IN m.raw_payload)>0 THEN gridex_e66_intake.legal_ediel_id_v1(m.raw_payload,'FR')=p_sender END)) THEN 'foreign'
    ELSE 'unclear' END
$$;

-- outside: proven to be outside the supply. unclear: a planned end, or a supply or change that is not confirmed, can still cover the period.
CREATE FUNCTION gridex_e66_intake.supply_basis_v1(p_company uuid,p_point uuid,p_start timestamptz,p_end timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  -- A change of customer inside the period is covered by both supplies together.
  -- The Ediel day ends at midnight in +01:00 all year (UTL-01), one hour after Swedish midnight in the summer.
  WITH supply AS (SELECT coalesce(sp.market_start_at,coalesce(sp.actual_start_date,sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') a,
      coalesce(sp.market_end_at,(coalesce(sp.actual_end_date,sp.end_date)+1)::timestamp AT TIME ZONE INTERVAL '+01:00','infinity') b,
      -- An end that only the company has planned is not confirmed by the grid owner.
      sp.end_date IS NOT NULL AND sp.source_end_message_id IS NULL AND sp.actual_end_date IS NULL AND sp.market_end_at IS NULL planned
    FROM public.customer_supply_periods sp WHERE (sp.company_id,sp.metering_point_id)=(p_company,p_point)
      AND sp.status IN ('active','confirmed_by_grid_owner','ending','ended')),
  waiting AS (SELECT coalesce(sp.actual_start_date,sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm' a
    FROM public.customer_supply_periods sp WHERE (sp.company_id,sp.metering_point_id)=(p_company,p_point)
      AND sp.status NOT IN ('active','confirmed_by_grid_owner','ending','ended','cancelled','rejected')
    UNION ALL SELECT coalesce(r.confirmed_start_date,r.requested_start_date)::timestamp AT TIME ZONE 'Europe/Stockholm'
    FROM public.supplier_switch_requests r WHERE (r.company_id,r.metering_point_id)=(p_company,p_point)
      AND r.status IN ('queued','submitted','accepted','completed','manual_followup_required','cancellation_requested','cancellation_sent')
      AND coalesce(r.request_type,'')<>'move_out_takeover' AND r.process_type IS DISTINCT FROM 'move_out'
      AND NOT EXISTS(SELECT FROM public.customer_supply_periods sp WHERE (sp.company_id,sp.metering_point_id)=(p_company,p_point)
        AND (sp.source_switch_request_id=r.id OR coalesce(sp.contract_id,sp.customer_contract_id)=coalesce(r.contract_id,r.customer_contract_id))))
  SELECT CASE
    WHEN p_start IS NULL OR p_end IS NULL OR p_start>=p_end THEN NULL
    WHEN tstzrange(p_start,p_end)<@(SELECT range_agg(tstzrange(a,greatest(a,b))) FROM supply WHERE a IS NOT NULL) THEN NULL
    WHEN EXISTS(SELECT FROM waiting WHERE a IS NULL) OR EXISTS(SELECT FROM supply WHERE a IS NULL) THEN 'unclear'
    WHEN EXISTS(SELECT FROM supply) THEN CASE WHEN EXISTS(SELECT FROM supply WHERE planned AND b<p_end)
      OR EXISTS(SELECT FROM waiting WHERE a<p_end) THEN 'unclear' ELSE 'outside' END
    -- A point without any registered supply is a missing link, so decision E13 keeps
    -- it in quarantine. A company that has no supply at all cannot miss a link.
    WHEN NOT EXISTS(SELECT FROM waiting WHERE a<p_end)
      AND NOT EXISTS(SELECT FROM public.customer_supply_periods sp WHERE sp.company_id=p_company)
      AND NOT EXISTS(SELECT FROM public.customer_contracts k WHERE (k.company_id,k.metering_point_id)=(p_company,p_point)
        AND k.status IN ('signed','active')) THEN 'outside' END
$$;

-- What the processing needs about every series before it decides the reply.
CREATE FUNCTION public.gridex_read_e66_series_basis_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_series jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  service boolean;
  sender text;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF jsonb_typeof(p_series) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'e66_series_basis_required' USING ERRCODE='22023';
  END IF;
  -- An energy service company has an assignment, not a supply.
  SELECT m.application_reference LIKE '23-DGI-%',gridex_e66_intake.legal_ediel_id_v1(m.raw_payload,'MS') INTO STRICT service,sender
    FROM public.ediel_messages m WHERE m.id=w.source_id;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('transactionId',s->>'transactionId',
      'sender',gridex_e66_intake.sender_basis_v1(w.company_id,sender,(s->>'meteringPointId')::uuid,(s->>'start')::timestamptz,(s->>'end')::timestamptz),
      'supply',CASE WHEN service IS FALSE THEN gridex_e66_intake.supply_basis_v1(w.company_id,(s->>'meteringPointId')::uuid,
        (s->>'start')::timestamptz,(s->>'end')::timestamptz) END) ORDER BY n)
    FROM jsonb_array_elements(p_series) WITH ORDINALITY x(s,n)
    WHERE EXISTS(SELECT FROM public.metering_points p WHERE (p.company_id,p.id)=(w.company_id,(s->>'meteringPointId')::uuid))),'[]');
END $$;

-- The file waits with an open case. Nothing is stored and nothing is answered.
-- An unclear basis is read again every hour. A saved refusal that no longer
-- agrees with the basis is never replaced by itself: a person decides.
CREATE FUNCTION public.gridex_hold_e66_basis_review_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_cause text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  saved gridex_e66_intake.registration_rejections;
  code text:=p_cause;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO saved FROM gridex_e66_intake.registration_rejections r WHERE r.source_id=p_source;
  IF FOUND THEN code:='e66_rejection_basis_changed'; END IF;
  IF code IS NULL OR code NOT IN ('e66_sender_unclear','e66_supply_unclear','e66_day_length_unclear','e66_rejection_basis_changed')
    OR saved.completed_at IS NOT NULL OR (code='e66_rejection_basis_changed' AND saved.source_id IS NULL)
  THEN RAISE EXCEPTION 'e66_basis_review_invalid' USING ERRCODE='22023'; END IF;
  IF gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'qualify_normally'
    OR EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=p_source)
  THEN RAISE EXCEPTION 'e66_basis_review_already_owned' USING ERRCODE='55000'; END IF;
  -- The answer has already been given. Only the last step of the refusal remains.
  IF saved.rejection_reason='UTILTS_E66_SERIES_REJECTED' AND EXISTS(SELECT FROM public.ediel_ack_transaction_results a
    WHERE (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)=(w.company_id,w.environment,w.source_id,saved.transaction_id)
      AND a.finalized_at IS NOT NULL AND a.response_message_id IS NOT NULL)
  THEN
    PERFORM public.gridex_finish_e66_series_rejection_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
    RETURN 'finished';
  END IF;
  INSERT INTO gridex_e66_intake.delivery_failures AS f(source_id,reason,actor_id) VALUES(p_source,code,p_actor)
    ON CONFLICT (source_id) DO UPDATE SET reason=excluded.reason,actor_id=excluded.actor_id,last_at=clock_timestamp();
  PERFORM gridex_e66_intake.open_delivery_case_v1(w,code);
  UPDATE public.ediel_unresolved_items i SET reason=CASE code
      WHEN 'e66_sender_unclear' THEN 'Det är inte klarlagt att avsändaren är nätägare för anläggningen under perioden. Inga mätvärden är inlästa och filen är inte besvarad. Kontrollera nätägaren för anläggningen. Filen prövas automatiskt igen varje timme.'
      WHEN 'e66_supply_unclear' THEN 'Det är inte klarlagt om perioden ingår i leveransen. Slutet eller starten är inte bekräftad av nätägaren. Inga mätvärden är inlästa och filen är inte besvarad. Kontrollera leveransens datum. Filen prövas automatiskt igen varje timme.'
      WHEN 'e66_day_length_unclear' THEN 'Serien har dygnsvärden för mer än ett dygn utan mätarställningar. Reglerna är inte entydiga för det. Inga mätvärden är inlästa och filen är inte besvarad. Kontakta nätägaren.'
      ELSE 'Uppgifterna om anläggningen har ändrats sedan filen avvisades men innan svaret skickades. Inga mätvärden är inlästa och inget svar om mätvärdena är skickat. Kontrollera uppgifterna och kontakta nätägaren. Välj Pröva om filen om uppgifterna har rättats, annars Avsluta.' END
    WHERE (i.company_id,i.environment,i.source_message_id)=(w.company_id,w.environment,w.source_id)
      AND i.extracted_identifiers->>'reason'='e66_delivery_failed' AND i.status IN ('open','manual_review','in_review');
  UPDATE gridex_e66_intake.work SET ready_at=CASE code WHEN 'e66_rejection_basis_changed' THEN 'infinity' ELSE clock_timestamp()+interval '1 hour' END,
    lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
  RETURN 'held';
END $$;

-- The reply for a value that cannot be stored compares the sender as well.
DO $patch$
DECLARE
  body text:=pg_get_functiondef('gridex_e66_intake.unstorable_code_v1(uuid,jsonb,text)'::regprocedure);
  before constant text:=$q$    WHEN p.grid_owner_id::text IS DISTINCT FROM p_contract#>>'{metering,gridOwnerId}' THEN 'E55'$q$;
BEGIN
  IF length(body)-length(replace(body,before,''))<>length(before) THEN RAISE EXCEPTION 'e66_unstorable_code_changed'; END IF;
  EXECUTE replace(body,before,$q$    WHEN p.grid_owner_id::text IS DISTINCT FROM p_contract#>>'{metering,gridOwnerId}'
      OR EXISTS(SELECT FROM gridex_utilts_binding.contracts k JOIN public.ediel_messages m ON (m.company_id,m.id)=(k.company_id,k.source_message_id)
        CROSS JOIN LATERAL (SELECT min((o->>'periodStart')::timestamptz) a,max((o->>'periodEnd')::timestamptz) b FROM jsonb_array_elements(p_contract->'observations') o) span
        WHERE (k.company_id,k.transaction_id,k.contract)=(p_company,p_contract->>'transactionId',p_contract)
          AND gridex_e66_intake.sender_basis_v1(p_company,gridex_e66_intake.legal_ediel_id_v1(m.raw_payload,'MS'),p.id,span.a,span.b)='foreign') THEN 'E55'$q$);
END $patch$;

REVOKE ALL ON FUNCTION gridex_e66_intake.legal_ediel_id_v1(text,text),
  gridex_e66_intake.sender_basis_v1(uuid,text,uuid,timestamptz,timestamptz),
  gridex_e66_intake.supply_basis_v1(uuid,uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_read_e66_series_basis_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb),
  public.gridex_hold_e66_basis_review_v1(uuid,text,uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_e66_series_basis_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb),
  public.gridex_hold_e66_basis_review_v1(uuid,text,uuid,uuid,uuid,uuid,text) TO service_role;

-- Only functions that read the keys are changed. The ledger is rebuilt as the guard for the keys requires.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
