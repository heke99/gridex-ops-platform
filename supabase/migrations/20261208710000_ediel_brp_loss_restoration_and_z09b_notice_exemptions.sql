-- Steg 3 i rättningsplanen 2026-12-07: BRP-bortfall och Z09B-undantag.
-- Fel-ID: G2-BRP-BORTFALL, C2-Z09B (lagkrav från 2027-01-01).
--
-- 1. public.ediel_brp_loss_notices registrerar att balansansvaret upphört för en
--    anläggning (nätets första underrättelse). Fristen för att återställa
--    räknas av regelregistret (lib/ediel/rules/frist/BRP-BORTFALL-FRIST.ts:
--    tio vardagar, dock högst femton kalenderdagar, helgflytt enligt lag
--    1930:173) i appen. Databasen tar emot fristens slut (p_due_at) med regelns
--    id, utgåvans hash och periodens läge och räknar ingen egen frist.
--    Registreringen skapar en uppgift med fristen som due_at. Bevakningen
--    (gridex_brp_loss_watch_candidates_v1 + gridex_record_brp_loss_outcome_v1)
--    stänger uppgiften först när nätägaren bevisligen tagit emot en
--    återställande Z09B (elmarknadslagen 11 kap. 22-25 §§): en positiv
--    CONTRL eller APERAK från mottagaren, korrelerad av kvittensauktoriteten
--    (gridex_ack_authority.source_correlations) till exakt det utgående
--    meddelandets innehåll, och ingen negativ kvittens. En bara reserverad
--    eller skickad Z09B räknas inte. Mottagningstiden är när kvittensen togs
--    emot; fristen prövas mot den och återställandet gäller från dagen efter
--    mottagandet i svensk tid (restored_effective_from). Bevakningen skapar en
--    överskriden uppgift när fristen passerat utan mottagen återställning.
-- 2. Månadsspärren för Z09B i gridex_brp_changes (ursprungligen
--    20260930200545, numera context_before_supply_physical_scope_v1 efter
--    20260930211156) får två undantag, via gridex_brp_changes.notice_exemption_v1:
--    a) återställning efter registrerat bortfall för samma anläggning, så länge
--       bortfallet är öppet och fristen inte passerat;
--    b) Z09B efter mottagen Z04 där händelsens leveransgrund är den mottagna
--       Z04 och startdatumet är leveransens start (Elmarknadshandboken 26B
--       s. 100-101: snarast, med samma startdatum, utan månadsvarsel).
--    Funktionen ersätts med CREATE OR REPLACE; kroppen är oförändrad utöver
--    undantaget. Den frysta grunden (basis) ändras inte.
--
-- RLS per bolag: bolagets medlemmar läser sina egna bortfall. Skrivningar sker
-- bara genom SECURITY DEFINER-funktioner med låst search_path och obligatoriskt
-- company_id, som bara service_role får köra.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

CREATE TABLE public.ediel_brp_loss_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  environment text NOT NULL CHECK (environment IN ('test','production')),
  metering_point_id uuid NOT NULL REFERENCES public.metering_points(id),
  -- När elhandlaren tog del av, eller kunde ta del av, den första underrättelsen.
  notified_at timestamptz NOT NULL,
  source_reference text NOT NULL CHECK (length(source_reference) > 0),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  restore_due_at timestamptz NOT NULL CHECK (restore_due_at > notified_at),
  rule_id text NOT NULL CHECK (rule_id = 'BRP-BORTFALL-FRIST'),
  edition_hash text NOT NULL CHECK (edition_hash ~ '^[0-9a-f]{64}$'),
  period_mode text NOT NULL CHECK (period_mode IN ('logg','aktiv','manuell')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','restored','overdue')),
  -- Mottagningstiden för den återställande Z09B (kvittensens mottagning).
  restored_at timestamptz,
  restored_event_id uuid REFERENCES gridex_brp_changes.events(id),
  -- Återställandet gäller från dagen efter mottagandet (svensk tid).
  restored_effective_from date,
  registered_by uuid NOT NULL REFERENCES auth.users(id),
  registered_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, environment, metering_point_id, notified_at),
  CHECK ((status = 'restored') = (restored_at IS NOT NULL AND restored_event_id IS NOT NULL AND restored_effective_from IS NOT NULL)),
  CHECK (restored_effective_from IS NULL
    OR restored_effective_from = (restored_at AT TIME ZONE 'Europe/Stockholm')::date + 1)
);
CREATE INDEX ediel_brp_loss_notices_open_idx
  ON public.ediel_brp_loss_notices (company_id, environment, metering_point_id, restore_due_at)
  WHERE status = 'open';
COMMENT ON TABLE public.ediel_brp_loss_notices IS
  'Registrerade BRP-bortfall per anläggning (elmarknadslagen 11 kap. 22 §). Fristen kommer från regelregistret (BRP-BORTFALL-FRIST).';

ALTER TABLE public.ediel_brp_loss_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_brp_loss_notices FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_brp_loss_notices FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ediel_brp_loss_notices TO authenticated;
CREATE POLICY ediel_brp_loss_notices_company_select_v1 ON public.ediel_brp_loss_notices
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT public.gridex_is_current_session_allowed())
    AND (
      (SELECT public.gridex_user_is_platform_admin())
      OR company_id IN (SELECT public.gridex_user_company_ids())
    )
  );
-- Restriktivt bolagsskydd för alla kommandon (F-6). Klienter har bara SELECT.
CREATE POLICY ediel_brp_loss_notices_company_guard_v1 ON public.ediel_brp_loss_notices
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    (SELECT public.gridex_is_current_session_allowed())
    AND ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT public.gridex_user_company_ids()))
  )
  WITH CHECK (
    (SELECT public.gridex_is_current_session_allowed())
    AND ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT public.gridex_user_company_ids()))
  );

-- Tenant-klassning (F-6): bortfallen är per bolag (company_id NOT NULL).
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_brp_loss_notices', 'tenant', 'Registrerade BRP-bortfall per bolag och anläggning; company_id NOT NULL, RLS per bolag.', NULL, 'migration:20261208710000')
ON CONFLICT (table_name) DO NOTHING;

-- Undantag från månadsspärren. Svar: 'brp_loss_restoration', 'late_z04_same_start' eller NULL.
CREATE FUNCTION gridex_brp_changes.notice_exemption_v1(
  c uuid, p_environment text, p_metering_point_id uuid, p_supply_period_id uuid,
  p_supply_source_message_id uuid, p_effective_at timestamptz, p_at timestamptz
) RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF c IS NULL OR p_environment IS NULL OR p_metering_point_id IS NULL OR p_effective_at IS NULL OR p_at IS NULL THEN
    RETURN NULL;
  END IF;
  -- a) Återställning efter registrerat bortfall, inom fristen.
  IF EXISTS (SELECT FROM public.ediel_brp_loss_notices l
    WHERE l.company_id = c AND l.environment = p_environment
      AND l.metering_point_id = p_metering_point_id
      AND l.status = 'open' AND p_at <= l.restore_due_at
      AND p_effective_at > l.notified_at) THEN
    RETURN 'brp_loss_restoration';
  END IF;
  -- b) Leveransgrunden är en mottagen Z04 i samma bolag och miljö som kom SENT,
  --    dvs. efter månadsspärrens gräns (leveransstart - 1 månad, samma tidszon
  --    som spärren), Z09B gäller från leveransens start och prövningen sker
  --    tidigast 2027-01-01 (regelns giltighet).
  IF p_at >= timestamptz '2027-01-01 00:00:00+01' AND EXISTS (SELECT FROM public.ediel_messages m
      JOIN public.customer_supply_periods sp ON sp.id = p_supply_period_id AND sp.company_id = c
    WHERE m.id = p_supply_source_message_id AND m.company_id = c
      AND m.environment = p_environment AND m.direction = 'inbound'
      AND m.message_family = 'PRODAT' AND m.message_code = 'Z04'
      AND m.message_received_at IS NOT NULL
      AND m.message_received_at > ((p_effective_at AT TIME ZONE 'Etc/GMT-1' - interval '1 month') AT TIME ZONE 'Etc/GMT-1')
      AND sp.metering_point_id = p_metering_point_id
      AND (sp.source_message_id IS NULL OR sp.source_message_id = m.id)
      AND p_effective_at = coalesce(sp.market_start_at,
            (sp.start_date::timestamp AT TIME ZONE 'Etc/GMT-1'))) THEN
    RETURN 'late_z04_same_start';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_brp_changes.notice_exemption_v1(uuid,text,uuid,uuid,uuid,timestamptz,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- Registrerar ett bortfall och skapar uppgiften. Fristen (p_due_at) kommer från
-- regelregistret. Svar: {status: 'registered'|'existing', lossId, dueAt}.
CREATE FUNCTION public.ediel_register_brp_loss_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_metering_point_id uuid,
  p_notified_at timestamptz, p_source_reference text, p_source_sha256 text,
  p_due_at timestamptz, p_rule_id text, p_edition_hash text, p_period_mode text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  mp public.metering_points%ROWTYPE;
  loss public.ediel_brp_loss_notices%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR p_metering_point_id IS NULL
     OR p_environment IS NULL OR p_environment NOT IN ('test','production')
     OR p_notified_at IS NULL OR p_due_at IS NULL OR p_due_at <= p_notified_at
     OR p_rule_id IS DISTINCT FROM 'BRP-BORTFALL-FRIST'
     OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$'
     OR p_period_mode IS NULL OR p_period_mode NOT IN ('logg','aktiv','manuell')
     OR coalesce(length(p_source_reference), 0) = 0
     OR p_source_sha256 IS NULL OR p_source_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'brp_loss_invalid_input' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id
       AND m.user_id = p_actor_user_id AND m.status = 'active' AND m.is_active AND m.accepted_at IS NOT NULL)
     OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.write') IS NOT TRUE THEN
    RAISE EXCEPTION 'brp_loss_actor_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO mp FROM public.metering_points WHERE id = p_metering_point_id AND company_id = p_company_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'brp_loss_metering_point_not_in_company' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.ediel_brp_loss_notices (company_id, environment, metering_point_id, notified_at,
    source_reference, source_sha256, restore_due_at, rule_id, edition_hash, period_mode, registered_by)
  VALUES (p_company_id, p_environment, p_metering_point_id, p_notified_at,
    p_source_reference, p_source_sha256, p_due_at, p_rule_id, p_edition_hash, p_period_mode, p_actor_user_id)
  ON CONFLICT (company_id, environment, metering_point_id, notified_at) DO NOTHING
  RETURNING * INTO loss;
  IF loss.id IS NULL THEN
    SELECT * INTO loss FROM public.ediel_brp_loss_notices l WHERE l.company_id = p_company_id
      AND l.environment = p_environment AND l.metering_point_id = p_metering_point_id AND l.notified_at = p_notified_at;
    RETURN jsonb_build_object('status','existing','lossId',loss.id,'dueAt',loss.restore_due_at);
  END IF;

  INSERT INTO public.customer_operation_tasks (company_id, customer_id, site_id, metering_point_id, task_type, status,
    priority, title, description, due_at, metadata, created_by)
  VALUES (p_company_id, mp.customer_id, mp.site_id, mp.id, 'ediel_brp_loss_restore', 'open', 'high',
    'Balansansvaret har upphört: återställ inom fristen',
    format('Nätet har meddelat att balansansvaret upphört för anläggning %s. Återställ balansansvaret (Z09B) senast %s.',
      coalesce(mp.ediel_metering_point_id, mp.id::text), p_due_at),
    p_due_at,
    jsonb_build_object('sourceId', loss.id, 'ruleId', p_rule_id, 'editionHash', p_edition_hash, 'lage', p_period_mode,
      'notifiedAt', p_notified_at, 'dueAt', p_due_at, 'environment', p_environment, 'createdBy', 'ediel_brp_loss_registry'),
    p_actor_user_id);
  RETURN jsonb_build_object('status','registered','lossId',loss.id,'dueAt',loss.restore_due_at);
END $$;

-- Första bevisligen mottagna återställande Z09B för ett bortfall: händelse för
-- samma bolag, miljö och anläggning efter underrättelsen, med ett utgående Z09
-- vars exakta innehåll (payload_hash) fått positiv CONTRL eller APERAK från
-- mottagaren och ingen negativ kvittens. Mottagningstiden är när den tidigaste
-- positiva kvittensen togs emot. Bara för funktionerna nedan (ingen EXECUTE).
CREATE FUNCTION gridex_brp_changes.loss_restoration_receipt_v1(
  p_company_id uuid, p_environment text, p_metering_point_id uuid, p_notified_at timestamptz
) RETURNS TABLE (received_at timestamptz, event_id uuid)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT rc.received_at, o.event_id
  FROM gridex_brp_changes.origins o
  JOIN gridex_brp_changes.events e ON e.id = o.event_id AND e.company_id = p_company_id
  JOIN public.ediel_messages m ON m.id = o.message_id AND m.company_id = p_company_id
    AND m.environment = p_environment AND m.direction = 'outbound'
    AND m.message_family = 'PRODAT' AND m.message_code = 'Z09'
  CROSS JOIN LATERAL (
    SELECT min(a.message_received_at) AS received_at
    FROM gridex_ack_authority.source_correlations c
    JOIN public.ediel_messages a ON a.id = c.ack_message_id AND a.company_id = c.company_id
      AND a.environment = c.environment AND a.direction = 'inbound'
    WHERE c.source_message_id = o.message_id AND c.company_id = p_company_id
      AND c.environment = p_environment AND c.source_payload_hash = o.payload_hash
      AND c.ack_family IN ('CONTRL','APERAK') AND c.ack_outcome = 'positive'
  ) rc
  WHERE o.company_id = p_company_id AND o.message_id IS NOT NULL AND o.payload_hash IS NOT NULL
    AND e.environment = p_environment AND e.metering_point_id = p_metering_point_id
    AND e.effective_at > p_notified_at AND o.reserved_at >= p_notified_at
    AND rc.received_at IS NOT NULL AND rc.received_at >= p_notified_at
    AND NOT EXISTS (SELECT FROM gridex_ack_authority.source_correlations n
      WHERE n.source_message_id = o.message_id AND n.company_id = p_company_id AND n.ack_outcome = 'negative')
  ORDER BY rc.received_at, o.event_id
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION gridex_brp_changes.loss_restoration_receipt_v1(uuid,text,uuid,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- Öppna bortfall för bevakningen, med första mottagna återställande Z09B.
-- restored_at är mottagningstiden, inte reservationen.
CREATE FUNCTION public.gridex_brp_loss_watch_candidates_v1(p_limit integer)
RETURNS TABLE (id uuid, company_id uuid, notified_at timestamptz, restore_due_at timestamptz,
  restored_at timestamptz, restored_event_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION 'brp_loss_candidates_invalid_input' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT l.id, l.company_id, l.notified_at, l.restore_due_at, r.received_at, r.event_id
  FROM public.ediel_brp_loss_notices l
  LEFT JOIN LATERAL gridex_brp_changes.loss_restoration_receipt_v1(
    l.company_id, l.environment, l.metering_point_id, l.notified_at) r ON true
  WHERE l.status = 'open'
  ORDER BY l.restore_due_at, l.id
  LIMIT p_limit;
END $$;

-- Utfallet av bevakningen. 'restored' stänger uppgiften; 'overdue' markerar
-- bortfallet och skapar en överskriden uppgift. Svar: 'updated' eller 'skipped'.
CREATE FUNCTION public.gridex_record_brp_loss_outcome_v1(
  p_company_id uuid, p_loss_id uuid, p_outcome text, p_checked_at timestamptz,
  p_restored_at timestamptz, p_restored_event_id uuid, p_edition_hash text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  loss public.ediel_brp_loss_notices%ROWTYPE;
  mp public.metering_points%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_loss_id IS NULL OR p_checked_at IS NULL
     OR p_outcome IS NULL OR p_outcome NOT IN ('restored','overdue')
     OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$'
     OR (p_outcome = 'restored' AND (p_restored_at IS NULL OR p_restored_event_id IS NULL)) THEN
    RAISE EXCEPTION 'brp_loss_outcome_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO loss FROM public.ediel_brp_loss_notices l
    WHERE l.company_id = p_company_id AND l.id = p_loss_id FOR UPDATE;
  IF NOT FOUND OR loss.status <> 'open' THEN RETURN 'skipped'; END IF;

  IF p_outcome = 'restored' THEN
    IF NOT EXISTS (SELECT FROM gridex_brp_changes.events e WHERE e.id = p_restored_event_id
         AND e.company_id = loss.company_id AND e.environment = loss.environment
         AND e.metering_point_id = loss.metering_point_id) THEN
      RAISE EXCEPTION 'brp_loss_restoration_event_mismatch' USING ERRCODE = '42501';
    END IF;
    -- Återställt bara med bevisad mottagning: samma händelse och samma mottagningstid
    -- som kvittensauktoriteten visar, och mottagen senast vid fristens slut.
    IF NOT EXISTS (SELECT FROM gridex_brp_changes.loss_restoration_receipt_v1(
         loss.company_id, loss.environment, loss.metering_point_id, loss.notified_at) x
       WHERE x.event_id = p_restored_event_id AND x.received_at = p_restored_at) THEN
      RAISE EXCEPTION 'brp_loss_restoration_receipt_required' USING ERRCODE = '42501';
    END IF;
    IF p_restored_at > loss.restore_due_at THEN
      RAISE EXCEPTION 'brp_loss_restoration_received_after_due' USING ERRCODE = '22023';
    END IF;
    UPDATE public.ediel_brp_loss_notices SET status = 'restored', restored_at = p_restored_at,
      restored_event_id = p_restored_event_id,
      restored_effective_from = (p_restored_at AT TIME ZONE 'Europe/Stockholm')::date + 1,
      updated_at = p_checked_at
      WHERE company_id = loss.company_id AND id = loss.id;
    UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = p_checked_at, updated_at = p_checked_at
      WHERE t.company_id = loss.company_id AND t.task_type = 'ediel_brp_loss_restore' AND t.status = 'open'
        AND t.metadata->>'sourceId' = loss.id::text;
    INSERT INTO public.audit_logs (actor_user_id, actor_type, system_actor, company_id, entity_type, entity_id, action,
      previous_status, new_status, metadata)
    VALUES (NULL, 'system', 'ediel_brp_loss_watch', loss.company_id, 'ediel_brp_loss_notice', loss.id::text,
      'ediel_brp_loss_restored', 'open', 'restored',
      jsonb_build_object('ruleId', loss.rule_id, 'editionHash', p_edition_hash, 'checkedAt', p_checked_at,
        'dueAt', loss.restore_due_at, 'restoredEventId', p_restored_event_id, 'receivedAt', p_restored_at,
        'effectiveFrom', (p_restored_at AT TIME ZONE 'Europe/Stockholm')::date + 1));
    RETURN 'updated';
  END IF;

  IF p_checked_at <= loss.restore_due_at THEN RETURN 'skipped'; END IF;
  SELECT * INTO mp FROM public.metering_points WHERE id = loss.metering_point_id AND company_id = loss.company_id;
  UPDATE public.ediel_brp_loss_notices SET status = 'overdue', updated_at = p_checked_at
    WHERE company_id = loss.company_id AND id = loss.id;
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, site_id, metering_point_id, task_type, status,
    priority, title, description, due_at, metadata)
  VALUES (loss.company_id, mp.customer_id, mp.site_id, loss.metering_point_id, 'ediel_brp_loss_overdue', 'open', 'high',
    'Fristen för att återställa balansansvaret har passerat',
    format('Balansansvaret återställdes inte senast %s. Nätet anvisar en annan elleverantör; kontakta balansansvarig och nätet omgående.', loss.restore_due_at),
    loss.restore_due_at,
    jsonb_build_object('sourceId', loss.id, 'ruleId', loss.rule_id, 'editionHash', p_edition_hash, 'checkedAt', p_checked_at,
      'dueAt', loss.restore_due_at, 'createdBy', 'ediel_brp_loss_watch'));
  INSERT INTO public.audit_logs (actor_user_id, actor_type, system_actor, company_id, entity_type, entity_id, action,
    previous_status, new_status, metadata)
  VALUES (NULL, 'system', 'ediel_brp_loss_watch', loss.company_id, 'ediel_brp_loss_notice', loss.id::text,
    'ediel_brp_loss_overdue', 'open', 'overdue',
    jsonb_build_object('ruleId', loss.rule_id, 'editionHash', p_edition_hash, 'checkedAt', p_checked_at,
      'dueAt', loss.restore_due_at, 'restoredEventId', p_restored_event_id));
  RETURN 'updated';
END $$;

REVOKE ALL ON FUNCTION public.ediel_register_brp_loss_v1(uuid,uuid,text,uuid,timestamptz,text,text,timestamptz,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_register_brp_loss_v1(uuid,uuid,text,uuid,timestamptz,text,text,timestamptz,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_brp_loss_watch_candidates_v1(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_brp_loss_watch_candidates_v1(integer) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_record_brp_loss_outcome_v1(uuid,uuid,text,timestamptz,timestamptz,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_brp_loss_outcome_v1(uuid,uuid,text,timestamptz,timestamptz,uuid,text) TO service_role;

-- Månadsspärren med undantagen (kroppen i övrigt oförändrad från 20260930200545).

CREATE OR REPLACE FUNCTION gridex_brp_changes.context_before_supply_physical_scope_v1(c uuid,event uuid,actor uuid,notice boolean DEFAULT true) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE e gridex_brp_changes.events%rowtype;
g gridex_brp_changes.registry_grounds%rowtype;
mp public.metering_points%rowtype;
supply jsonb;

BEGIN
 PERFORM u.id FROM public.user_profiles u WHERE u.id=actor FOR SHARE;
PERFORM m.user_id FROM public.company_memberships m WHERE m.company_id=c
  AND m.user_id=actor FOR SHARE;

 IF c IS NULL
  OR event IS NULL
  OR actor IS NULL
  OR NOT EXISTS(SELECT FROM public.user_profiles u WHERE u.id=actor
  AND u.user_status='active')
  OR NOT EXISTS(SELECT FROM public.company_memberships m WHERE m.company_id=c
  AND m.user_id=actor
  AND m.status='active'
  AND m.is_active
  AND m.accepted_at IS NOT NULL)
  OR public.gridex_actor_has_company_permission(actor,c,'communication.write') IS NOT TRUE THEN RAISE EXCEPTION 'brp_change_actor_forbidden' USING ERRCODE='42501';
END IF;

 SELECT * INTO e FROM gridex_brp_changes.events WHERE id=event
  AND company_id=c FOR SHARE;

 IF NOT FOUND
  OR e.approved_at>now()
  OR EXISTS(SELECT FROM gridex_brp_changes.revocations WHERE target_kind='event'
  AND target_id=e.id) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['authentic_brp_contract_and_market_decision_event']);
END IF;

 -- Shared supply authority owns every normal/regulated relation and its source
 -- lock order. Status/date or a BRP company setting cannot replace this proof.
 supply:=gridex_received_sources.supply_period_source_basis_v1(c,e.supply_period_id,e.effective_at,e.effective_at+interval '1 minute');

 IF supply IS NULL
  OR supply->>'qualified' IS DISTINCT FROM 'true'
  OR supply->>'customerId' IS DISTINCT FROM e.customer_id::text
  OR supply->>'meteringPointId' IS DISTINCT FROM e.metering_point_id::text
  OR supply->>'legalActorId' IS DISTINCT FROM e.legal_actor_id::text
  OR supply->>'sourceMessageId' IS DISTINCT FROM e.supply_source_message_id::text
  OR (supply->>'marketStateVersion')::bigint IS DISTINCT FROM e.supply_state_version
  OR NOT EXISTS(SELECT FROM public.ediel_messages source WHERE source.id=e.supply_source_message_id
  AND source.company_id=c
  AND source.environment=e.environment
  AND source.direction='inbound') THEN RETURN jsonb_build_object('status','held','missing',ARRAY['current_source_approved_supply_relation']);
END IF;

 SELECT * INTO g FROM gridex_brp_changes.registry_grounds WHERE id=e.registry_ground_id
  AND company_id=c
  AND environment=e.environment FOR SHARE;

 IF NOT FOUND
  OR g.approved_at>now()
  OR EXISTS(SELECT FROM gridex_brp_changes.revocations WHERE target_kind='registry'
  AND target_id=g.id)
  OR g.valid_from>e.effective_at
  OR (g.valid_to IS NOT NULL
  AND g.valid_to<=e.effective_at) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['authentic_versioned_dso_brp_registry_ground']);
END IF;

 PERFORM a.id FROM public.platform_market_actors a WHERE a.id IN(g.dso_actor_id,g.brp_actor_id) ORDER BY a.id FOR SHARE;
PERFORM i.id FROM public.platform_actor_identifiers i WHERE i.actor_id IN(g.dso_actor_id,g.brp_actor_id) ORDER BY i.id FOR SHARE;
PERFORM r.id FROM public.platform_actor_roles r WHERE r.actor_id IN(g.dso_actor_id,g.brp_actor_id) ORDER BY r.id FOR SHARE;

 IF g.registry_snapshot IS DISTINCT FROM gridex_brp_changes.registry_snapshot_v1(g.dso_actor_id,g.brp_actor_id)
  OR NOT EXISTS(SELECT FROM public.platform_market_actors a WHERE a.id=g.dso_actor_id
  AND a.status='active'
  AND a.match_status='verified')
  OR NOT EXISTS(SELECT FROM public.platform_market_actors a WHERE a.id=g.brp_actor_id
  AND a.status='active'
  AND a.match_status='verified')
  OR NOT EXISTS(SELECT FROM public.platform_actor_roles r WHERE r.actor_id=g.dso_actor_id
  AND r.actor_role='grid_owner'
  AND r.is_active)
  OR NOT EXISTS(SELECT FROM public.platform_actor_roles r WHERE r.actor_id=g.brp_actor_id
  AND r.actor_role='balance_responsible'
  AND r.is_active) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['current_exact_verified_registry_actors_and_roles']);
END IF;

 IF (SELECT count(DISTINCT i.actor_id) FROM public.platform_actor_identifiers i WHERE lower(i.identifier_type) IN('edielid','ediel_id')
  AND i.identifier_value=g.dso_ediel_id
  AND i.is_verified
  AND (i.valid_from IS NULL
  OR i.valid_from<=current_date)
  AND (i.valid_to IS NULL
  OR i.valid_to>=current_date))<>1
  OR NOT EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=g.dso_actor_id
  AND lower(i.identifier_type) IN('edielid','ediel_id')
  AND i.identifier_value=g.dso_ediel_id
  AND i.is_verified
  AND (i.valid_from IS NULL
  OR i.valid_from<=current_date)
  AND (i.valid_to IS NULL
  OR i.valid_to>=current_date))
  OR (SELECT count(DISTINCT i.actor_id) FROM public.platform_actor_identifiers i WHERE lower(i.identifier_type) IN('edielid','ediel_id')
  AND i.identifier_value=g.brp_ediel_id
  AND i.is_verified
  AND (i.valid_from IS NULL
  OR i.valid_from<=(e.effective_at AT TIME ZONE 'Etc/GMT-1')::date)
  AND (i.valid_to IS NULL
  OR i.valid_to>=(e.effective_at AT TIME ZONE 'Etc/GMT-1')::date))<>1
  OR NOT EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=g.brp_actor_id
  AND lower(i.identifier_type) IN('edielid','ediel_id')
  AND i.identifier_value=g.brp_ediel_id
  AND i.is_verified
  AND (i.valid_from IS NULL
  OR i.valid_from<=(e.effective_at AT TIME ZONE 'Etc/GMT-1')::date)
  AND (i.valid_to IS NULL
  OR i.valid_to>=(e.effective_at AT TIME ZONE 'Etc/GMT-1')::date)) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['unique_current_registry_ediel_identities']);
END IF;

 PERFORM i.id FROM public.tenant_actor_identifiers i WHERE i.company_id=c
  AND i.environment=e.environment ORDER BY i.id FOR SHARE;
PERFORM r.id FROM public.tenant_actor_roles r WHERE r.company_id=c
  AND r.environment=e.environment ORDER BY r.id FOR SHARE;
PERFORM p.id FROM public.tenant_ediel_profiles p WHERE p.company_id=c
  AND p.environment=e.environment ORDER BY p.id FOR SHARE;

 IF (SELECT count(DISTINCT(i.actor_id,i.identifier_value)) FROM public.tenant_actor_identifiers i WHERE i.company_id=c
  AND i.environment=e.environment
  AND i.identifier_type='EdielId'
  AND i.valid_from<=now()
  AND (i.valid_to IS NULL
  OR i.valid_to>now()))<>1
  OR NOT EXISTS(SELECT FROM public.tenant_actor_identifiers i WHERE i.company_id=c
  AND i.environment=e.environment
  AND i.actor_id=e.legal_actor_id
  AND i.identifier_type='EdielId'
  AND i.identifier_value=e.legal_sender_id
  AND i.valid_from<=now()
  AND (i.valid_to IS NULL
  OR i.valid_to>now()))
  OR NOT EXISTS(SELECT FROM public.tenant_actor_roles r WHERE r.company_id=c
  AND r.environment=e.environment
  AND r.actor_id=e.legal_actor_id
  AND r.role_code='electricity_supplier'
  AND r.valid_from<=now()
  AND (r.valid_to IS NULL
  OR r.valid_to>now()))
  OR NOT EXISTS(SELECT FROM public.tenant_ediel_profiles p WHERE p.company_id=c
  AND p.environment=e.environment
  AND p.market='electricity'
  AND p.is_enabled
  AND p.valid_from<=now()
  AND (p.valid_to IS NULL
  OR p.valid_to>now())) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['current_unique_legal_supplier_profile']);
END IF;

 SELECT * INTO mp FROM public.metering_points WHERE id=e.metering_point_id
  AND company_id=c FOR SHARE;

 IF NOT FOUND
  OR mp.customer_id IS DISTINCT FROM e.customer_id
  OR mp.ediel_metering_point_id IS DISTINCT FROM e.point_id
  OR mp.grid_owner_ediel_id IS DISTINCT FROM g.dso_ediel_id
  OR mp.grid_area_code IS DISTINCT FROM g.grid_area_code THEN RETURN jsonb_build_object('status','held','missing',ARRAY['brp_change_owned_point_dso_and_grid']);
END IF;

 IF notice IS TRUE
  AND now()>(e.effective_at AT TIME ZONE 'Etc/GMT-1'-interval '1 month') AT TIME ZONE 'Etc/GMT-1'
  AND gridex_brp_changes.notice_exemption_v1(c,e.environment,e.metering_point_id,e.supply_period_id,e.supply_source_message_id,e.effective_at,now()) IS NULL THEN RETURN jsonb_build_object('status','held','missing',ARRAY['one_calendar_month_notice_boundary']);
END IF;

 RETURN jsonb_build_object('status','authorized','companyId',c,'environment',e.environment,'eventId',e.id,'supplyPeriodId',e.supply_period_id,'supplyStateVersion',e.supply_state_version,'supplySourceMessageId',e.supply_source_message_id,'customerId',e.customer_id,'meteringPointId',e.metering_point_id,'legalActorId',e.legal_actor_id,'legalSenderId',e.legal_sender_id,'legalReceiverId',g.dso_ediel_id,'brpActorId',g.brp_actor_id,'brpEdielId',g.brp_ediel_id,'pointId',e.point_id,'identityAgency',e.identity_agency,'gridArea',g.grid_area_code,'effectiveAt',e.effective_at,'registryGroundId',g.id,'registryVersion',g.registry_version,'registrySha256',g.source_sha256,'sourceReference',e.source_reference,'sourceVersion',e.source_version,'sourceDigest',e.source_sha256);

END$$;

REVOKE ALL ON FUNCTION gridex_brp_changes.context_before_supply_physical_scope_v1(uuid,uuid,uuid,boolean)
  FROM PUBLIC, anon, authenticated, service_role;
