-- T26 / J03 (elmarknadslagen 12 kap. 12 §; R44.3 B.Q28): en elleverantör som säger
-- upp ett avtal om leverans i en uttagspunkt ska anmäla uppsägningen till den
-- systemansvariga samma dag. 20261208720000 och 20261221000001 startade uppgiften på
-- kundens uppsägning och på slutdagen, ankrade fristen i registreringstiden och lät
-- ett kvitto utan mottagare stänga uppgiften. Framåträttning:
-- - händelsetypen supplier_termination_withdrawal (leverantörens uppsägning i uttagspunkt);
-- - händelse och uppgift registreras atomiskt för uttagsavtal med mätpunkt i samma bolag;
--   fristen är slutet av uppsägningens svenska kalenderdag, registreringstiden sparas separat;
-- - uppgiften bär mätpunkt och systemansvarig och skapas direkt brådskande och eskalerad,
--   eftersom ingen mottagningsväg är verifierad. Ingen Z-kod väljs (inte Z08H);
-- - kvittot kräver systemansvarigs Ediel-ID som mottagare, prövas mot uppsägningstiden och
--   avvisar uttryckliga interna köbesked;
-- - kanal (ägarbeslut 2026-12-21): Ediel är standardkanal. En annan kanal godtas för en
--   enskild systemansvarig (nätägare) först när en plattformsadministratör uttryckligen
--   godkänt den för just den nätägaren, med typ, adress, bevisreferens och tidpunkt, och
--   godkännandet gällde vid anmälningstiden. Fri kanaltext godtas inte;
-- - de gamla registrerings- och kvittovägarna stängs för service_role.
-- Regelregistrets nya utgåva (ankare UPPSAGNING_GJORD) publiceras i 20261221200001.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.customer_contract_events DROP CONSTRAINT customer_contract_events_event_type_check;
ALTER TABLE public.customer_contract_events ADD CONSTRAINT customer_contract_events_event_type_check CHECK ((event_type = ANY (ARRAY[
  'created'::text, 'signature_requested'::text, 'signature_failed'::text, 'signature_retry_requested'::text, 'signed'::text,
  'activated'::text, 'updated'::text, 'termination_notice_received'::text, 'terminated'::text, 'cancelled'::text, 'note'::text,
  'supplier_termination_withdrawal'::text]))) NOT VALID;
ALTER TABLE public.customer_contract_events VALIDATE CONSTRAINT customer_contract_events_event_type_check;

-- Registrerar leverantörens uppsägning och, när lagkravet gäller, uppgiften. p_due_at och
-- regeluppgifterna kommer ur regelregistret; NULL betyder att uppsägningen ligger före
-- regelns första dag (2027-01-01) och då skrivs bara händelsen. Idempotent per avtal:
-- samma uppsägningstid ger befintlig händelse, en annan tid avvisas.
CREATE OR REPLACE FUNCTION public.gridex_record_supplier_termination_withdrawal_v1(
  p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid,
  p_terminated_at timestamptz, p_registered_at timestamptz,
  p_due_at timestamptz, p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text,
  p_supply_end_on date, p_note text, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  contract record;
  point record;
  owner record;
  prior public.customer_contract_events%ROWTYPE;
  event public.customer_contract_events%ROWTYPE;
  task_id uuid;
  termination_day date;
  owner_id uuid;
  owner_ediel text;
  owner_name text;
  reasons jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'supplier_termination_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_customer_contract_id IS NULL OR p_customer_id IS NULL OR p_terminated_at IS NULL OR p_registered_at IS NULL
     OR NOT isfinite(p_terminated_at) OR NOT isfinite(p_registered_at) OR p_terminated_at > p_registered_at
     OR length(coalesce(p_note, '')) > 2000 THEN
    RAISE EXCEPTION 'supplier_termination_invalid_input' USING ERRCODE = '22023';
  END IF;
  termination_day := (p_terminated_at AT TIME ZONE 'Europe/Stockholm')::date;
  IF p_due_at IS NOT NULL THEN
    -- Fristen (ur regelregistret) ligger på uppsägningens svenska kalenderdag, aldrig på
    -- en senare registreringsdag.
    IF p_due_at < date_trunc('milliseconds', p_terminated_at)
       OR (p_due_at AT TIME ZONE 'Europe/Stockholm')::date IS DISTINCT FROM termination_day
       OR p_rule_id IS DISTINCT FROM 'UPPSAGNING-ANMALAN-FRIST'
       OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$'
       OR p_period_from IS NULL OR termination_day < p_period_from
       OR p_period_mode IS NULL OR p_period_mode NOT IN ('logg','aktiv','manuell') THEN
      RAISE EXCEPTION 'supplier_termination_invalid_input' USING ERRCODE = '22023';
    END IF;
  ELSIF p_rule_id IS NOT NULL OR p_edition_hash IS NOT NULL OR p_period_from IS NOT NULL OR p_period_mode IS NOT NULL
     OR termination_day >= date '2027-01-01' THEN
    RAISE EXCEPTION 'supplier_termination_invalid_input' USING ERRCODE = '22023';
  END IF;
  IF p_supply_end_on IS NOT NULL AND p_supply_end_on < termination_day THEN
    RAISE EXCEPTION 'supplier_termination_invalid_input' USING ERRCODE = '22023';
  END IF;

  SELECT c.id, c.company_id, c.customer_id, c.energy_direction, c.metering_point_id INTO contract
    FROM public.customer_contracts c
    WHERE c.company_id = p_company_id AND c.id = p_customer_contract_id AND c.customer_id = p_customer_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_termination_contract_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF contract.energy_direction IS DISTINCT FROM 'consumption' THEN
    RAISE EXCEPTION 'supplier_termination_requires_withdrawal_contract' USING ERRCODE = '23514';
  END IF;
  SELECT mp.id, mp.site_id, mp.grid_owner_id, nullif(btrim(mp.grid_owner_ediel_id), '') AS ediel_id,
         nullif(btrim(mp.grid_owner_name), '') AS name,
         coalesce(nullif(btrim(mp.meter_point_id), ''), nullif(btrim(mp.metering_point_id), '')) AS reference INTO point
    FROM public.metering_points mp
    WHERE mp.company_id = p_company_id AND mp.id = contract.metering_point_id;
  IF contract.metering_point_id IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'supplier_termination_metering_point_required' USING ERRCODE = '23514';
  END IF;
  -- Systemansvarig: nätägaren på mätpunkten, gemensam eller i samma bolag.
  SELECT g.id, nullif(btrim(g.ediel_id), '') AS ediel_id, nullif(btrim(g.name), '') AS name INTO owner
    FROM public.grid_owners g
    WHERE g.id = point.grid_owner_id AND (g.company_id IS NULL OR g.company_id = p_company_id);
  IF FOUND THEN
    owner_id := owner.id;
    owner_ediel := coalesce(owner.ediel_id, point.ediel_id);
    owner_name := coalesce(owner.name, point.name);
  ELSE
    owner_ediel := point.ediel_id;
    owner_name := point.name;
  END IF;

  SELECT * INTO prior FROM public.customer_contract_events e
    WHERE e.company_id = p_company_id AND e.customer_contract_id = contract.id
      AND e.event_type = 'supplier_termination_withdrawal'
    ORDER BY e.created_at, e.id LIMIT 1;
  IF FOUND THEN
    IF prior.happened_at IS DISTINCT FROM p_terminated_at THEN
      RAISE EXCEPTION 'supplier_termination_already_recorded' USING ERRCODE = '23514';
    END IF;
    SELECT t.id INTO task_id FROM public.customer_operation_tasks t
      WHERE t.company_id = p_company_id AND t.task_type = 'grid_termination_notice' AND t.metadata->>'eventId' = prior.id::text;
    RETURN jsonb_build_object('result', CASE WHEN task_id IS NULL THEN 'not_applicable' ELSE 'existing' END,
      'event', to_jsonb(prior), 'taskId', task_id);
  END IF;

  INSERT INTO public.customer_contract_events (
    company_id, customer_contract_id, customer_id, event_type, happened_at, note, metadata, actor_user_id
  ) VALUES (
    p_company_id, contract.id, contract.customer_id, 'supplier_termination_withdrawal', p_terminated_at,
    nullif(btrim(p_note), ''),
    jsonb_build_object('legalRule','J03','deadlineRule','T26','supplierCompanyId',p_company_id,'energyDirection','consumption',
      'terminatedAt',p_terminated_at,'registeredAt',p_registered_at,'terminationDay',termination_day,'supplyEndOn',p_supply_end_on,
      'meteringPointId',point.id,'meteringPointReference',point.reference,'gridOwnerId',owner_id,'gridOwnerEdielId',owner_ediel),
    p_actor_user_id
  ) RETURNING * INTO event;
  IF p_due_at IS NULL THEN
    RETURN jsonb_build_object('result', 'not_applicable', 'event', to_jsonb(event), 'taskId', NULL);
  END IF;

  reasons := jsonb_build_array('channel_unverified')
    || CASE WHEN owner_ediel IS NULL THEN jsonb_build_array('system_operator_unknown') ELSE '[]'::jsonb END;
  INSERT INTO public.customer_operation_tasks (
    company_id, customer_id, site_id, metering_point_id, task_type, status, priority, title, description, due_at,
    created_by, updated_by, metadata
  ) VALUES (
    p_company_id, contract.customer_id, point.site_id, point.id, 'grid_termination_notice', 'open', 'urgent',
    'Anmäl leverantörens uppsägning till systemansvarig i dag – mottagningsvägen är inte verifierad',
    format('Leverantören sade upp uttagsavtalet %s den %s svensk tid (registrerat %s). Anmäl uppsägningen till %s (Ediel-ID %s) senast %s svensk tid via Ediel eller en kanal som godkänts för nätägaren. Registrera mottagare, kanal och kvitto. Ett internt köbesked räcker inte. Ingen Z-kod väljs.',
      contract.id, to_char(p_terminated_at AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI:SS'),
      to_char(p_registered_at AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI:SS'),
      coalesce(owner_name, 'systemansvarig saknas'), coalesce(owner_ediel, 'saknas'),
      to_char(p_due_at AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI:SS')),
    p_due_at, p_actor_user_id, p_actor_user_id,
    jsonb_build_object('createdBy','supplier_termination_withdrawal','contractId',contract.id,'customerId',contract.customer_id,
      'eventId',event.id,'sourceEvent','supplier_termination_withdrawal','terminatedAt',p_terminated_at,'registeredAt',p_registered_at,
      'supplyEndOn',p_supply_end_on,'anchor','UPPSAGNING_GJORD','anchorAt',p_terminated_at,'dueAt',p_due_at,'ruleId',p_rule_id,
      'editionHash',p_edition_hash,'periodFrom',p_period_from,'lage',p_period_mode,'meteringPointId',point.id,
      'meteringPointReference',point.reference,
      'gridOwnerId',owner_id,'gridOwnerEdielId',owner_ediel,'gridOwnerName',owner_name,'channelStatus','unverified',
      'escalatedAt',p_registered_at,'escalationReasons',reasons,'externalCode',NULL)
  ) ON CONFLICT (company_id, ((metadata->>'contractId'))) WHERE task_type = 'grid_termination_notice' DO NOTHING
  RETURNING id INTO task_id;
  IF task_id IS NULL THEN
    -- En äldre uppgift för avtalet finns redan; händelsen rullas tillbaka med felet.
    RAISE EXCEPTION 'supplier_termination_already_recorded' USING ERRCODE = '23514';
  END IF;
  RETURN jsonb_build_object('result', 'created', 'event', to_jsonb(event), 'taskId', task_id);
END;
$body$;

-- Godkända alternativa kanaler per systemansvarig (nätägare). grid_owners är gemensam
-- masterdata som bara plattformsadministratörer ändrar; godkännanden följer samma gräns.
-- Raderna ändras bara av funktionerna nedan: ett godkännande skrivs en gång och kan
-- återkallas, aldrig tidigareläggas eller tas bort.
CREATE TABLE public.grid_owner_termination_notice_channels (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  grid_owner_id uuid NOT NULL REFERENCES public.grid_owners(id) ON DELETE RESTRICT,
  channel_type text NOT NULL,
  address text NOT NULL,
  evidence_reference text NOT NULL,
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL,
  revoked_by uuid,
  revoked_at timestamptz,
  CONSTRAINT grid_owner_termination_notice_channels_type_check CHECK (channel_type IN ('email','portal','other')),
  CONSTRAINT grid_owner_termination_notice_channels_address_check CHECK (address = btrim(address) AND length(address) BETWEEN 1 AND 320),
  CONSTRAINT grid_owner_termination_notice_channels_email_check
    CHECK (channel_type <> 'email' OR address ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  CONSTRAINT grid_owner_termination_notice_channels_evidence_check
    CHECK (evidence_reference = btrim(evidence_reference) AND length(evidence_reference) BETWEEN 1 AND 500),
  CONSTRAINT grid_owner_termination_notice_channels_revocation_check
    CHECK ((revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL OR revoked_at >= approved_at))
);
CREATE UNIQUE INDEX grid_owner_termination_notice_channels_active_uidx
  ON public.grid_owner_termination_notice_channels (grid_owner_id, channel_type, lower(address)) WHERE revoked_at IS NULL;
ALTER TABLE public.grid_owner_termination_notice_channels ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.grid_owner_termination_notice_channels FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.grid_owner_termination_notice_channels TO authenticated, service_role;
-- Inloggade användare läser bara som plattformsadministratör (nätägarsidan). Lagkravssidan
-- läser serverside för nätägare som bolagets egna uppgifter redan pekar på.
CREATE POLICY grid_owner_termination_notice_channels_platform_read ON public.grid_owner_termination_notice_channels
  FOR SELECT TO authenticated USING ((SELECT public.gridex_user_is_platform_admin()));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('grid_owner_termination_notice_channels', 'platform_shared', 'T26: av plattformen godkända anmälningskanaler per systemansvarig; ingen company_id, läses bara av plattformsadministratör och serverside, skrivs bara via godkännande-/återkallelsefunktionerna.', NULL, 'migration:20261221200000')
ON CONFLICT (table_name) DO NOTHING;

CREATE OR REPLACE FUNCTION public.gridex_approve_grid_owner_termination_notice_channel_v1(
  p_grid_owner_id uuid, p_channel_type text, p_address text, p_evidence_reference text, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  v_address text := btrim(coalesce(p_address, ''));
  v_evidence text := btrim(coalesce(p_evidence_reference, ''));
  approved public.grid_owner_termination_notice_channels%ROWTYPE;
  internal_queue constant text :=
    '(^|[^[:alnum:]])(intern[[:alpha:]]*[[:space:]_-]*(kö|queue)[[:alpha:]]*|internal[[:space:]_-]*queue[[:alpha:]]*|köbesked|köad|köat|queued|outbox|utkorg[[:alpha:]]*)([^[:alnum:]]|$)';
BEGIN
  IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'termination_notice_channel_approval_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_grid_owner_id IS NULL OR p_channel_type IS NULL OR p_channel_type NOT IN ('email','portal','other')
     OR v_address = '' OR length(v_address) > 320 OR v_evidence = '' OR length(v_evidence) > 500
     OR (p_channel_type = 'email' AND v_address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
     OR lower(v_address) ~ internal_queue THEN
    RAISE EXCEPTION 'termination_notice_channel_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.grid_owners g WHERE g.id = p_grid_owner_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'termination_notice_channel_grid_owner_unknown' USING ERRCODE = '23503';
  END IF;
  SELECT * INTO approved FROM public.grid_owner_termination_notice_channels c
    WHERE c.grid_owner_id = p_grid_owner_id AND c.channel_type = p_channel_type AND lower(c.address) = lower(v_address)
      AND c.revoked_at IS NULL;
  IF FOUND THEN
    RETURN jsonb_build_object('result', 'existing', 'channel', to_jsonb(approved));
  END IF;
  INSERT INTO public.grid_owner_termination_notice_channels (
    grid_owner_id, channel_type, address, evidence_reference, approved_by, approved_at
  ) VALUES (p_grid_owner_id, p_channel_type, v_address, v_evidence, p_actor_user_id, now())
  RETURNING * INTO approved;
  RETURN jsonb_build_object('result', 'created', 'channel', to_jsonb(approved));
END;
$body$;

CREATE OR REPLACE FUNCTION public.gridex_revoke_grid_owner_termination_notice_channel_v1(
  p_grid_owner_id uuid, p_channel_id uuid, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  revoked public.grid_owner_termination_notice_channels%ROWTYPE;
BEGIN
  IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'termination_notice_channel_approval_forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.grid_owner_termination_notice_channels c
    SET revoked_at = greatest(now(), c.approved_at), revoked_by = p_actor_user_id
    WHERE c.id = p_channel_id AND c.grid_owner_id = p_grid_owner_id AND c.revoked_at IS NULL
    RETURNING * INTO revoked;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'termination_notice_channel_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN to_jsonb(revoked);
END;
$body$;

-- Kvitto: mottagare (systemansvarigs Ediel-ID), kanal, referens och tidpunkt. Anmälan
-- prövas mot uppsägningstiden; ett sent kvitto sparas men markeras som sent. p_channel är
-- 'ediel' eller id för en kanal som godkänts för uppgiftens systemansvariga och gällde
-- vid anmälningstiden; allt annat avvisas med termination_notice_channel_not_approved.
CREATE OR REPLACE FUNCTION public.gridex_complete_termination_grid_notice_v2(
  p_company_id uuid, p_task_id uuid, p_notified_at timestamptz, p_channel text, p_receipt_reference text,
  p_recipient_ediel_id text, p_actor_user_id uuid, p_recorded_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  task public.customer_operation_tasks%ROWTYPE;
  recipient text := btrim(coalesce(p_recipient_ediel_id, ''));
  channel_key text := lower(btrim(coalesce(p_channel, '')));
  expected text;
  owner_id uuid;
  approved public.grid_owner_termination_notice_channels%ROWTYPE;
  on_time boolean;
  -- Uttryckliga interna köbesked är aldrig ett leveransbevis.
  internal_queue constant text :=
    '(^|[^[:alnum:]])(intern[[:alpha:]]*[[:space:]_-]*(kö|queue)[[:alpha:]]*|internal[[:space:]_-]*queue[[:alpha:]]*|köbesked|köad|köat|queued|outbox|utkorg[[:alpha:]]*)([^[:alnum:]]|$)';
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'termination_notice_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_task_id IS NULL OR p_notified_at IS NULL OR p_recorded_at IS NULL
     OR NOT isfinite(p_notified_at) OR NOT isfinite(p_recorded_at) OR p_notified_at > p_recorded_at
     OR nullif(btrim(coalesce(p_channel, '')), '') IS NULL OR length(p_channel) > 200
     OR nullif(btrim(coalesce(p_receipt_reference, '')), '') IS NULL OR length(p_receipt_reference) > 500
     OR recipient = '' OR length(recipient) > 35 THEN
    RAISE EXCEPTION 'termination_notice_receipt_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO task FROM public.customer_operation_tasks t
    WHERE t.company_id = p_company_id AND t.id = p_task_id AND t.task_type = 'grid_termination_notice'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'termination_notice_task_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF task.status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'termination_notice_task_closed' USING ERRCODE = '55000';
  END IF;
  IF task.metadata->>'anchor' IS DISTINCT FROM 'UPPSAGNING_GJORD' OR task.metadata->>'terminatedAt' IS NULL THEN
    RAISE EXCEPTION 'termination_notice_task_without_termination_time' USING ERRCODE = '55000';
  END IF;
  IF lower(p_channel) ~ internal_queue OR lower(p_receipt_reference) ~ internal_queue THEN
    RAISE EXCEPTION 'termination_notice_internal_queue' USING ERRCODE = '22023';
  END IF;
  IF p_notified_at < (task.metadata->>'terminatedAt')::timestamptz THEN
    RAISE EXCEPTION 'termination_notice_before_termination' USING ERRCODE = '22023';
  END IF;
  expected := nullif(btrim(task.metadata->>'gridOwnerEdielId'), '');
  IF expected IS NULL THEN
    -- Systemansvarig kompletterad efter registreringen: läs mätpunkten i samma bolag.
    SELECT coalesce(nullif(btrim(g.ediel_id), ''), nullif(btrim(mp.grid_owner_ediel_id), '')) INTO expected
      FROM public.metering_points mp
      LEFT JOIN public.grid_owners g ON g.id = mp.grid_owner_id AND (g.company_id IS NULL OR g.company_id = p_company_id)
      WHERE mp.company_id = p_company_id AND mp.id = task.metering_point_id;
  END IF;
  IF expected IS NULL THEN
    RAISE EXCEPTION 'termination_notice_recipient_unknown' USING ERRCODE = '55000';
  END IF;
  IF recipient IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'termination_notice_wrong_recipient' USING ERRCODE = '22023';
  END IF;
  IF channel_key <> 'ediel' THEN
    IF channel_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'termination_notice_channel_not_approved' USING ERRCODE = '22023';
    END IF;
    IF task.metadata->>'gridOwnerId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      owner_id := (task.metadata->>'gridOwnerId')::uuid;
    ELSE
      SELECT g.id INTO owner_id FROM public.metering_points mp
        JOIN public.grid_owners g ON g.id = mp.grid_owner_id AND (g.company_id IS NULL OR g.company_id = p_company_id)
        WHERE mp.company_id = p_company_id AND mp.id = task.metering_point_id;
    END IF;
    -- Godkänd för exakt uppgiftens systemansvariga (gemensam eller i samma bolag) och
    -- gällande vid anmälningstiden.
    SELECT c.* INTO approved FROM public.grid_owner_termination_notice_channels c
      JOIN public.grid_owners g ON g.id = c.grid_owner_id AND (g.company_id IS NULL OR g.company_id = p_company_id)
      WHERE c.id = channel_key::uuid AND c.grid_owner_id = owner_id
        AND c.approved_at <= p_notified_at AND (c.revoked_at IS NULL OR c.revoked_at > p_notified_at);
    IF owner_id IS NULL OR NOT FOUND THEN
      RAISE EXCEPTION 'termination_notice_channel_not_approved' USING ERRCODE = '22023';
    END IF;
  END IF;
  on_time := date_trunc('milliseconds', p_notified_at) <= task.due_at;
  UPDATE public.customer_operation_tasks t
    SET status = 'completed', resolved_at = p_recorded_at, updated_at = p_recorded_at, updated_by = p_actor_user_id,
        metadata = t.metadata || jsonb_build_object('notifiedAt',p_notified_at,
          'channel',CASE WHEN channel_key = 'ediel' THEN 'ediel' ELSE approved.channel_type END,
          'channelId',approved.id,'channelAddress',approved.address,'channelApprovedAt',approved.approved_at,
          'channelApprovedBy',approved.approved_by,'channelEvidenceReference',approved.evidence_reference,
          'receiptReference',btrim(p_receipt_reference),'recipientEdielId',recipient,'onTime',on_time,
          'recordedAt',p_recorded_at,'recordedBy',p_actor_user_id)
    WHERE t.company_id = p_company_id AND t.id = task.id;
  RETURN jsonb_build_object('taskId',task.id,'contractId',task.metadata->>'contractId','onTime',on_time,
    'channel',CASE WHEN channel_key = 'ediel' THEN 'ediel' ELSE approved.channel_type END,'channelId',approved.id);
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_record_supplier_termination_withdrawal_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_supplier_termination_withdrawal_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_complete_termination_grid_notice_v2(uuid,uuid,timestamptz,text,text,text,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_complete_termination_grid_notice_v2(uuid,uuid,timestamptz,text,text,text,uuid,timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_approve_grid_owner_termination_notice_channel_v1(uuid,text,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_approve_grid_owner_termination_notice_channel_v1(uuid,text,text,text,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_revoke_grid_owner_termination_notice_channel_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_revoke_grid_owner_termination_notice_channel_v1(uuid,uuid,uuid) TO service_role;

-- De gamla vägarna ankrade i registreringen och godtog kvitto utan mottagare.
REVOKE EXECUTE ON FUNCTION public.gridex_record_termination_grid_notice_task_v1(uuid,uuid,timestamptz,timestamptz,text,text,date,text,text) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.gridex_complete_termination_grid_notice_v1(uuid,uuid,timestamptz,text,text,uuid,timestamptz) FROM service_role;

RESET statement_timeout;
RESET lock_timeout;
