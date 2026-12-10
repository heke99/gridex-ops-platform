-- Rättningsplanen 2026-12-07 steg 4 spår A: rättning av omköningen (20261208801000)
-- efter förgranskning av PR #1357.
--
-- 1. Alla egna trådreferenser förnyas. gridex_ediel_wire_namespace.reserve
--    (20260930171116) reserverar UNB/0020, UNH/0062, BGM/1004, IDE och RFF+DM
--    per avsändare. En omsändning är en ny överföring och ett nytt dokument hos
--    mottagaren: UNB/0020 ska vara unikt (T 24.A r7 s. 13, 24), och eftersom
--    originalet kan ha nått mottagaren (delivery_uncertain) får BGM/IDE inte
--    återanvändas – annars kan omsändningen avvisas som dubblett. Funktionen
--    kräver därför att VARJE reserverad referens i kopian är ny och att
--    innehållet i övrigt är byte för byte originalets. Kolumner som speglar en
--    egen referens (interchange_reference, message_reference, bgm_reference,
--    external_reference, transaction_reference …) får motsvarande nya värde.
--    Namnrymdstriggern körs som vanligt och reserverar de nya referenserna.
-- 2. related_message_id behålls (för APERAK/CONTRL/UTILTS-ERR är det det
--    kvitterade inkommande meddelandet). Ersättningslänken lagras i den nya
--    kolumnen requeue_of_message_id, i journalen och i outbox-postens payload.
-- 3. ux_ediel_outbound_source, ux_ediel_ack_related och
--    ediel_ack_business_legacy_scope_excl gäller en affärskälla eller kvittens
--    en gång. En ersättare är samma källa skickad på nytt; den undantas med
--    requeue_of_message_id IS NULL i predikatet. Att varje original ersätts högst
--    en gång säkras av UNIQUE(company_id, original_message_id) i
--    ediel_outbound_requeues.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE public.ediel_messages ADD COLUMN IF NOT EXISTS requeue_of_message_id uuid;
DO $do$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'ediel_messages_requeue_of_message_fk') THEN
    ALTER TABLE public.ediel_messages ADD CONSTRAINT ediel_messages_requeue_of_message_fk
      FOREIGN KEY (requeue_of_message_id) REFERENCES public.ediel_messages(id) ON DELETE RESTRICT NOT VALID;
  END IF;
END
$do$;
CREATE INDEX IF NOT EXISTS ediel_messages_requeue_of_message_idx ON public.ediel_messages (requeue_of_message_id) WHERE requeue_of_message_id IS NOT NULL;

-- Predikaten byggs om ur sina nuvarande definitioner; bara villkoret läggs till.
DO $do$
DECLARE idx text; def text; con record;
BEGIN
  FOREACH idx IN ARRAY ARRAY['ux_ediel_outbound_source', 'ux_ediel_ack_related'] LOOP
    IF to_regclass('public.' || idx) IS NOT NULL THEN
      def := pg_get_indexdef(('public.' || idx)::regclass);
      IF strpos(def, 'requeue_of_message_id') = 0 THEN
        IF def !~ ' WHERE \(.*\)$' THEN RAISE EXCEPTION 'ediel_requeue_index_shape_unknown:%', idx; END IF;
        EXECUTE format('DROP INDEX public.%I', idx);
        EXECUTE left(def, length(def) - 1) || ' AND (requeue_of_message_id IS NULL))';
      END IF;
    END IF;
  END LOOP;
  SELECT c.oid, c.conname, pg_get_constraintdef(c.oid) AS def INTO con FROM pg_constraint c
   WHERE c.conrelid = 'public.ediel_messages'::regclass AND c.conname = 'ediel_ack_business_legacy_scope_excl';
  IF FOUND AND strpos(con.def, 'requeue_of_message_id') = 0 THEN
    IF con.def !~ ' WHERE \(.*\)$' THEN RAISE EXCEPTION 'ediel_requeue_constraint_shape_unknown'; END IF;
    EXECUTE 'ALTER TABLE public.ediel_messages DROP CONSTRAINT ediel_ack_business_legacy_scope_excl';
    EXECUTE 'ALTER TABLE public.ediel_messages ADD CONSTRAINT ediel_ack_business_legacy_scope_excl '
      || left(con.def, length(con.def) - 1) || ' AND (requeue_of_message_id IS NULL))';
  END IF;
END
$do$;

-- 4. Eget ägarvittne. Triggern ediel_consume_outbound_owner_witness kräver för
--    varje nytt utgående PRODAT, UTILTS, APERAK och UTILTS_ERR ett eget,
--    oförbrukat ägarvittne bundet till payloadens hash. Ersättaren är ett nytt
--    utgående meddelande och får därför ett eget vittne, förberett av anroparen
--    genom ediel_prepare_outbound_owner_witness_v1 (samma väg som en vanlig
--    utgående sändning) för exakt den nya payloaden. Originalets förbrukade
--    vittne följer aldrig med. Triggern prövar vittnet mot det nya meddelandet.
DROP FUNCTION IF EXISTS public.ediel_requeue_outbound_new_interchange_v1(uuid, uuid, uuid, text, text, text);
CREATE OR REPLACE FUNCTION public.ediel_requeue_outbound_new_interchange_v1(
  p_company_id uuid, p_outbox_id uuid, p_actor_user_id uuid, p_new_raw_payload text, p_new_interchange_reference text, p_reason text,
  p_owner_witness_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE o public.ediel_outbox%rowtype; m public.ediel_messages%rowtype; rec jsonb; cols text; k text;
  old_keys jsonb; new_keys jsonb; value_map jsonb := '{}'; restored text; i integer;
  new_message_id uuid := gen_random_uuid(); new_outbox_id uuid := gen_random_uuid(); journal_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_outbox_id IS NULL OR p_actor_user_id IS NULL OR p_new_raw_payload IS NULL
     OR coalesce(p_new_interchange_reference, '') !~ '^[A-Za-z0-9]{1,14}$' OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'ediel_requeue_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.user_profiles u WHERE u.id = p_actor_user_id AND u.user_status = 'active')
     OR NOT EXISTS (SELECT FROM public.company_memberships cm WHERE cm.company_id = p_company_id AND cm.user_id = p_actor_user_id AND cm.status = 'active' AND cm.is_active)
     OR NOT (coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.send'), false)
          OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'ediel.send'), false)) THEN
    RAISE EXCEPTION 'ediel_requeue_actor_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_requeue_outbox_not_found' USING ERRCODE = '22023'; END IF;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND OR m.direction <> 'outbound' OR m.raw_payload IS NULL THEN
    RAISE EXCEPTION 'ediel_requeue_message_not_found' USING ERRCODE = '22023';
  END IF;
  IF NOT (o.status IN ('blocked', 'failed', 'delivery_uncertain') OR m.status = 'delivery_uncertain') THEN
    RAISE EXCEPTION 'ediel_requeue_status_not_requeueable' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT FROM public.ediel_outbound_requeues q WHERE q.company_id = p_company_id AND q.original_message_id = m.id) THEN
    RAISE EXCEPTION 'ediel_requeue_already_superseded' USING ERRCODE = '23505';
  END IF;

  -- Samma affärsinnehåll, men varje egen reserverad referens är ny.
  old_keys := gridex_ediel_wire_namespace.keys(m.raw_payload);
  new_keys := gridex_ediel_wire_namespace.keys(p_new_raw_payload);
  IF jsonb_array_length(old_keys) <> jsonb_array_length(new_keys) OR new_keys->0->>'kind' <> 'UNB'
     OR new_keys->0->>'value' IS DISTINCT FROM p_new_interchange_reference THEN
    RAISE EXCEPTION 'ediel_requeue_wire_references_not_new' USING ERRCODE = '22023';
  END IF;
  restored := p_new_raw_payload;
  FOR i IN 0 .. jsonb_array_length(old_keys) - 1 LOOP
    IF old_keys->i->>'kind' IS DISTINCT FROM new_keys->i->>'kind'
       OR (old_keys->i->>'kind' <> 'UNH' AND old_keys->i->>'application' IS DISTINCT FROM new_keys->i->>'application')
       OR old_keys->i->>'sender' IS DISTINCT FROM new_keys->i->>'sender'
       OR strpos(m.raw_payload, new_keys->i->>'value') > 0 THEN
      RAISE EXCEPTION 'ediel_requeue_wire_references_not_new' USING ERRCODE = '22023';
    END IF;
    restored := replace(restored, new_keys->i->>'value', old_keys->i->>'value');
    value_map := value_map || jsonb_build_object(old_keys->i->>'value', new_keys->i->>'value');
  END LOOP;
  IF restored IS DISTINCT FROM m.raw_payload THEN
    RAISE EXCEPTION 'ediel_requeue_business_content_changed' USING ERRCODE = '22023';
  END IF;

  -- Nytt meddelande: kopia utan identitet, tider, kvittens och sändresultat.
  -- related_message_id behålls; ersättningen markeras i requeue_of_message_id.
  rec := to_jsonb(m) - ARRAY['id', 'created_at', 'updated_at', 'sent_at', 'received_at', 'ack_status', 'processing_status',
      'mailbox_message_id', 'immutable_payload_hash', 'immutable_rendered_at', 'validation_report', 'last_error', 'requeue_of_message_id'];
  FOR k IN SELECT key FROM jsonb_each(rec) WHERE jsonb_typeof(value) = 'string' AND value_map ? (value #>> '{}') LOOP
    rec := jsonb_set(rec, ARRAY[k], to_jsonb(value_map->>(rec->>k)));
  END LOOP;
  rec := rec || jsonb_build_object('id', new_message_id, 'raw_payload', p_new_raw_payload, 'status', 'queued', 'requeue_of_message_id', m.id);
  -- Ersättaren bär sitt eget ägarvittne, aldrig originalets.
  IF m.message_family IN ('PRODAT', 'UTILTS', 'APERAK', 'UTILTS_ERR') THEN
    IF p_owner_witness_id IS NULL THEN RAISE EXCEPTION 'ediel_requeue_owner_witness_required' USING ERRCODE = '22023'; END IF;
    rec := jsonb_set(rec, '{execution_context_snapshot}',
      (CASE WHEN jsonb_typeof(rec->'execution_context_snapshot') = 'object' THEN rec->'execution_context_snapshot' ELSE '{}'::jsonb END)
        || jsonb_build_object('outboundOwnerWitnessId', p_owner_witness_id));
  ELSIF p_owner_witness_id IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_requeue_owner_witness_not_applicable' USING ERRCODE = '22023';
  END IF;
  SELECT string_agg(quote_ident(key), ',') INTO cols FROM jsonb_object_keys(rec) key;
  EXECUTE format('INSERT INTO public.ediel_messages(%s) SELECT %s FROM jsonb_populate_record(NULL::public.ediel_messages, $1)', cols, cols) USING rec;

  rec := (to_jsonb(o) - ARRAY['id', 'created_at', 'updated_at', 'sent_at', 'last_error', 'attempts', 'locked_at', 'locked_by'])
    || jsonb_build_object('id', new_outbox_id, 'ediel_message_id', new_message_id, 'status', 'queued', 'queued_at', now(),
      'lock_key', 'requeue:' || new_message_id::text, 'created_by', p_actor_user_id, 'updated_by', p_actor_user_id,
      'payload', coalesce(o.payload, '{}'::jsonb) || jsonb_build_object('requeueOfMessageId', m.id, 'requeueOfOutboxId', o.id));
  SELECT string_agg(quote_ident(key), ',') INTO cols FROM jsonb_object_keys(rec) key;
  EXECUTE format('INSERT INTO public.ediel_outbox(%s) SELECT %s FROM jsonb_populate_record(NULL::public.ediel_outbox, $1)', cols, cols) USING rec;

  INSERT INTO public.ediel_outbound_requeues (company_id, original_message_id, original_outbox_id, original_status, original_interchange_reference,
    new_message_id, new_outbox_id, new_interchange_reference, actor_user_id, reason)
  VALUES (p_company_id, m.id, o.id, CASE WHEN m.status = 'delivery_uncertain' THEN 'delivery_uncertain' ELSE o.status END, old_keys->0->>'value',
    new_message_id, new_outbox_id, p_new_interchange_reference, p_actor_user_id, btrim(p_reason))
  RETURNING id INTO journal_id;
  RETURN jsonb_build_object('requeueId', journal_id, 'messageId', new_message_id, 'outboxId', new_outbox_id,
    'interchangeReference', p_new_interchange_reference, 'renewedReferences', value_map);
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_requeue_outbound_new_interchange_v1(uuid, uuid, uuid, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_requeue_outbound_new_interchange_v1(uuid, uuid, uuid, text, text, text, uuid) TO service_role;

-- This file uses EXECUTE and calls gridex_ediel_wire_namespace.keys(). It does
-- not change a key-deciding definition, but dynamic SQL is not evaluated by
-- scripts/check-wire-namespace-ledger-rebuild.cjs, so the legacy ledger is
-- rebuilt here as that guard requires (S1-C, A-NAMNRYMD-TRIGGER).
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
