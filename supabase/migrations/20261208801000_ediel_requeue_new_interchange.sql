-- Rättningsplanen 2026-12-07 steg 4 spår A: operatörsåtgärden "köa om" med
-- nytt UNB/0020 (G2-A-OMSANDNING-UNB). En blockerad, misslyckad eller osäker
-- utgående sändning köas om som ett NYTT meddelande och en NY outbox-post med
-- samma affärsinnehåll; bara UNB/0020 och UNZ/0020 byts. Originalets meddelande,
-- outbox-post och journalrader ändras aldrig. Ersättningen journalförs i
-- ediel_outbound_requeues (oföränderlig) med operatör, skäl och båda referenserna.
-- Behörighet prövas per bolag. Funktionen kör bara som service_role.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE IF NOT EXISTS public.ediel_outbound_requeues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  original_message_id uuid NOT NULL,
  original_outbox_id uuid NOT NULL,
  original_status text NOT NULL,
  original_interchange_reference text NOT NULL,
  new_message_id uuid NOT NULL,
  new_outbox_id uuid NOT NULL,
  new_interchange_reference text NOT NULL CHECK (new_interchange_reference ~ '^[A-Za-z0-9]{1,14}$'),
  actor_user_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (new_interchange_reference <> original_interchange_reference),
  -- Ett original ersätts en gång; en ny omköning utgår från ersättaren.
  UNIQUE (company_id, original_message_id),
  UNIQUE (company_id, new_interchange_reference)
);
CREATE INDEX IF NOT EXISTS ediel_outbound_requeues_new_idx ON public.ediel_outbound_requeues (company_id, new_message_id);
ALTER TABLE public.ediel_outbound_requeues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_outbound_requeues FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_outbound_requeues FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ediel_outbound_requeues TO authenticated, service_role;
DROP POLICY IF EXISTS ediel_outbound_requeues_company_read ON public.ediel_outbound_requeues;
CREATE POLICY ediel_outbound_requeues_company_read ON public.ediel_outbound_requeues FOR SELECT TO authenticated
  USING (public.gridex_can_read_company(company_id) AND public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'communication.read'));
DROP POLICY IF EXISTS ediel_outbound_requeues_service_read ON public.ediel_outbound_requeues;
CREATE POLICY ediel_outbound_requeues_service_read ON public.ediel_outbound_requeues FOR SELECT TO service_role USING (true);
-- Restriktivt bolagsskydd för alla kommandon (F-6). Klienter har bara SELECT;
-- omköningen skrivs endast av SECURITY DEFINER-funktionen nedan.
DROP POLICY IF EXISTS ediel_outbound_requeues_company_guard ON public.ediel_outbound_requeues;
CREATE POLICY ediel_outbound_requeues_company_guard ON public.ediel_outbound_requeues AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id))
  WITH CHECK (public.gridex_can_read_company(company_id));
-- Tenant-klassning (F-6): omköningar är per bolag (company_id NOT NULL).
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_outbound_requeues', 'tenant', 'Oföränderlig logg över omköade utgående Ediel-meddelanden med nytt UNB/0020; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261208801000')
ON CONFLICT (table_name) DO NOTHING;
CREATE TRIGGER ediel_outbound_requeues_no_mutation BEFORE UPDATE OR DELETE ON public.ediel_outbound_requeues
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.reject_mutation();

CREATE OR REPLACE FUNCTION public.ediel_requeue_outbound_new_interchange_v1(
  p_company_id uuid, p_outbox_id uuid, p_actor_user_id uuid, p_new_raw_payload text, p_new_interchange_reference text, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE o public.ediel_outbox%rowtype; m public.ediel_messages%rowtype; rec jsonb; cols text;
  new_message_id uuid := gen_random_uuid(); new_outbox_id uuid := gen_random_uuid(); journal_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_outbox_id IS NULL OR p_actor_user_id IS NULL OR p_new_raw_payload IS NULL
     OR coalesce(p_new_interchange_reference, '') !~ '^[A-Za-z0-9]{1,14}$' OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'ediel_requeue_invalid' USING ERRCODE = '22023';
  END IF;
  -- Operatören ska vara aktiv, aktiv medlem i just detta bolag och få sända där.
  IF NOT EXISTS (SELECT FROM public.user_profiles u WHERE u.id = p_actor_user_id AND u.user_status = 'active')
     OR NOT EXISTS (SELECT FROM public.company_memberships cm WHERE cm.company_id = p_company_id AND cm.user_id = p_actor_user_id AND cm.status = 'active' AND cm.is_active)
     OR NOT (coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.send'), false)
          OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'ediel.send'), false)) THEN
    RAISE EXCEPTION 'ediel_requeue_actor_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_requeue_outbox_not_found' USING ERRCODE = '22023'; END IF;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND OR m.direction <> 'outbound' OR m.raw_payload IS NULL OR nullif(m.interchange_reference, '') IS NULL THEN
    RAISE EXCEPTION 'ediel_requeue_message_not_found' USING ERRCODE = '22023';
  END IF;
  IF NOT (o.status IN ('blocked', 'failed', 'delivery_uncertain') OR m.status = 'delivery_uncertain') THEN
    RAISE EXCEPTION 'ediel_requeue_status_not_requeueable' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT FROM public.ediel_outbound_requeues q WHERE q.company_id = p_company_id AND q.original_message_id = m.id) THEN
    RAISE EXCEPTION 'ediel_requeue_already_superseded' USING ERRCODE = '23505';
  END IF;
  -- Samma affärsinnehåll: bara referensen skiljer, och den är ny i bolaget.
  IF p_new_interchange_reference = m.interchange_reference
     OR strpos(m.raw_payload, p_new_interchange_reference) > 0
     OR replace(p_new_raw_payload, p_new_interchange_reference, m.interchange_reference) IS DISTINCT FROM m.raw_payload
     OR EXISTS (SELECT FROM public.ediel_messages x WHERE x.company_id = p_company_id AND x.interchange_reference = p_new_interchange_reference) THEN
    RAISE EXCEPTION 'ediel_requeue_interchange_reference_not_new' USING ERRCODE = '22023';
  END IF;

  -- Nytt meddelande: kopia av originalet, utan identitet, tider, kvittens och
  -- sändresultat. Kolumnlistan tas ur raden, så standardvärden gäller för resten.
  rec := (to_jsonb(m) - ARRAY['id', 'created_at', 'updated_at', 'sent_at', 'received_at', 'ack_status', 'processing_status',
      'mailbox_message_id', 'immutable_payload_hash', 'immutable_rendered_at', 'validation_report', 'last_error'])
    || jsonb_build_object('id', new_message_id, 'raw_payload', p_new_raw_payload, 'interchange_reference', p_new_interchange_reference,
      'status', 'queued', 'related_message_id', m.id);
  SELECT string_agg(quote_ident(k), ',') INTO cols FROM jsonb_object_keys(rec) k;
  EXECUTE format('INSERT INTO public.ediel_messages(%s) SELECT %s FROM jsonb_populate_record(NULL::public.ediel_messages, $1)', cols, cols) USING rec;

  rec := (to_jsonb(o) - ARRAY['id', 'created_at', 'updated_at', 'sent_at', 'last_error', 'attempts', 'locked_at', 'locked_by'])
    || jsonb_build_object('id', new_outbox_id, 'ediel_message_id', new_message_id, 'status', 'queued', 'queued_at', now(),
      'lock_key', 'requeue:' || new_message_id::text, 'created_by', p_actor_user_id, 'updated_by', p_actor_user_id,
      'payload', coalesce(o.payload, '{}'::jsonb) || jsonb_build_object('requeueOfMessageId', m.id, 'requeueOfOutboxId', o.id));
  SELECT string_agg(quote_ident(k), ',') INTO cols FROM jsonb_object_keys(rec) k;
  EXECUTE format('INSERT INTO public.ediel_outbox(%s) SELECT %s FROM jsonb_populate_record(NULL::public.ediel_outbox, $1)', cols, cols) USING rec;

  INSERT INTO public.ediel_outbound_requeues (company_id, original_message_id, original_outbox_id, original_status, original_interchange_reference,
    new_message_id, new_outbox_id, new_interchange_reference, actor_user_id, reason)
  VALUES (p_company_id, m.id, o.id, CASE WHEN m.status = 'delivery_uncertain' THEN 'delivery_uncertain' ELSE o.status END, m.interchange_reference,
    new_message_id, new_outbox_id, p_new_interchange_reference, p_actor_user_id, btrim(p_reason))
  RETURNING id INTO journal_id;
  RETURN jsonb_build_object('requeueId', journal_id, 'messageId', new_message_id, 'outboxId', new_outbox_id, 'interchangeReference', p_new_interchange_reference);
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_requeue_outbound_new_interchange_v1(uuid, uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_requeue_outbound_new_interchange_v1(uuid, uuid, uuid, text, text, text) TO service_role;

-- Mandatroller prövas mot bolagets marknadsroller (tenant_actor_roles).
-- Ett ombud får bara ha mandat för roller som bolaget har i miljön, även vid
-- direkt skrivning utanför gridex_set_ediel_transport_agent_agreement_v1.
-- Giltighet i tid prövas i drift av tenantEdielIdentity.ts.
CREATE OR REPLACE FUNCTION public.gridex_enforce_ediel_transport_agent_mandate_roles_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE missing text[];
BEGIN
  IF NEW.relation_type = 'ediel_transport_agent' AND NEW.is_enabled AND cardinality(NEW.mandate_roles) > 0 THEN
    SELECT array_agg(r) INTO missing FROM unnest(NEW.mandate_roles) r
     WHERE NOT EXISTS (SELECT FROM public.tenant_actor_roles t WHERE t.company_id = NEW.company_id AND t.environment = NEW.environment
       AND upper(t.role_code) = upper(r));
    IF missing IS NOT NULL THEN
      RAISE EXCEPTION 'ediel_transport_agent_mandate_role_not_held' USING ERRCODE = '23514', DETAIL = array_to_string(missing, ',');
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_enforce_ediel_transport_agent_mandate_roles_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS tenant_counterparty_relations_transport_agent_mandate_roles ON public.tenant_counterparty_relations;
CREATE TRIGGER tenant_counterparty_relations_transport_agent_mandate_roles
  BEFORE INSERT OR UPDATE OF mandate_roles, is_enabled, relation_type ON public.tenant_counterparty_relations
  FOR EACH ROW EXECUTE FUNCTION public.gridex_enforce_ediel_transport_agent_mandate_roles_v1();
COMMIT;
