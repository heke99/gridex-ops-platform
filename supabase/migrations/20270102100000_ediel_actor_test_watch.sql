-- Bevakning medan aktörstestet inte är godkänt (NY.68, R5.18).
--
-- 1. Ett meddelande som spärren för nya affärer håller tillbaka ger ett ärende till handläggare samma dag, i
--    meddelandets bolag. Ärendet säger vad som hålls, varför, vilken frist som gäller och vem som bevakar den.
-- 2. En avvisning med kod 110 (okänd eller ogiltig avsändare) ger ett eget ärende.
-- 3. När en vecka återstår av tiden för nytt aktörstest, och när tiden har gått, ges ett ärende per bolag, roll och
--    meddelandetyp. Det gäller även när spärren är av.
-- 4. Varje ärende larmar med e-post genom den vanliga larmkön, en gång per läge.
--
-- Ingenting här sänder, köar om eller ändrar ett meddelande, spärren eller portalens status. Inga triggrar ligger på
-- ediel_messages eller ediel_outbox. En frist räknas bara när den har ett tal i reglerna och datumet går att läsa i
-- filen. Annars säger ärendet det, utan datum.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Uppgiftsslaget
-- ---------------------------------------------------------------------------
-- Ett avbrutet ärende saknar resultat och räknas inte. Då får ett nytt öppnas för samma händelse.
CREATE UNIQUE INDEX customer_operation_tasks_actor_test_watch_uidx ON public.customer_operation_tasks (company_id, (metadata ->> 'eventKey'))
  WHERE task_type = 'ediel_actor_test_watch' AND status <> 'cancelled';
CREATE INDEX customer_operation_tasks_actor_test_cancelled_idx ON public.customer_operation_tasks (company_id, (metadata ->> 'eventKey'))
  WHERE task_type = 'ediel_actor_test_watch' AND status = 'cancelled';

-- Ärendet gäller ett meddelande eller ett bolag och kan sakna kund. Villkoret byggs på det som redan gäller.
DO $check$
DECLARE v_existing text;
BEGIN
  SELECT pg_get_expr(c.conbin, c.conrelid) INTO STRICT v_existing FROM pg_constraint c
    WHERE c.conrelid = 'public.customer_operation_tasks'::regclass AND c.conname = 'customer_operation_tasks_customer_id_state_check';
  IF position('ediel_actor_test_watch' IN v_existing) = 0 THEN
    EXECUTE format($sql$ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check, ADD CONSTRAINT customer_operation_tasks_customer_id_state_check CHECK (%s
      OR (company_id IS NOT NULL AND task_type = 'ediel_actor_test_watch'
        AND (metadata ->> 'source') IS NOT DISTINCT FROM 'ediel_actor_test_watch'
        AND (metadata ->> 'eventKey') IS NOT NULL)) NOT VALID$sql$, v_existing);
    ALTER TABLE public.customer_operation_tasks VALIDATE CONSTRAINT customer_operation_tasks_customer_id_state_check;
  END IF;
END
$check$;

-- Ärendet skapas och avslutas bara av funktionerna här. En klient får ändra status mellan de öppna lägena och ansvarig.
CREATE FUNCTION gridex_ediel_readiness.actor_test_case_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF current_user IN ('anon','authenticated','service_role') AND (TG_OP IN ('INSERT','DELETE')
      OR OLD.task_type IS DISTINCT FROM NEW.task_type
      OR (NEW.status IS DISTINCT FROM OLD.status AND (OLD.status IN ('done','completed','cancelled') OR NEW.status IN ('done','completed','cancelled')))
      OR NEW.metadata IS DISTINCT FROM OLD.metadata OR NEW.due_at IS DISTINCT FROM OLD.due_at OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.title IS DISTINCT FROM OLD.title OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id) THEN
    RAISE EXCEPTION 'actor_test_case_requires_outcome' USING ERRCODE = '55000';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER customer_operation_tasks_actor_test_insert BEFORE INSERT ON public.customer_operation_tasks
  FOR EACH ROW WHEN (NEW.task_type = 'ediel_actor_test_watch') EXECUTE FUNCTION gridex_ediel_readiness.actor_test_case_guard_v1();
CREATE TRIGGER customer_operation_tasks_actor_test_update BEFORE UPDATE ON public.customer_operation_tasks
  FOR EACH ROW WHEN (OLD.task_type = 'ediel_actor_test_watch' OR NEW.task_type = 'ediel_actor_test_watch') EXECUTE FUNCTION gridex_ediel_readiness.actor_test_case_guard_v1();
CREATE TRIGGER customer_operation_tasks_actor_test_delete BEFORE DELETE ON public.customer_operation_tasks
  FOR EACH ROW WHEN (OLD.task_type = 'ediel_actor_test_watch') EXECUTE FUNCTION gridex_ediel_readiness.actor_test_case_guard_v1();

-- När en kund avslutas eller flyttar avbryts kundens öppna uppgifter. Ärendena här gäller ett meddelande som fortfarande är
-- stoppat eller avvisat, så de ligger kvar. Bara det villkoret läggs till i funktionen som finns. Ser den ut på något annat sätt stannar migreringen.
DO $lifecycle$
DECLARE
  v_old constant text := $q$  update public.customer_operation_tasks
  set status = 'cancelled', resolved_at = v_now, updated_by = p_actor_user_id
  where company_id = p_company_id
    and customer_id = p_customer_id
    and status in ('open', 'in_progress', 'blocked');$q$;
  v_new constant text := $q$  update public.customer_operation_tasks
  set status = 'cancelled', resolved_at = v_now, updated_by = p_actor_user_id
  where company_id = p_company_id
    and customer_id = p_customer_id
    and task_type is distinct from 'ediel_actor_test_watch'
    and status in ('open', 'in_progress', 'blocked');$q$;
  v_functions oid[]; v_definition text;
BEGIN
  SELECT array_agg(p.oid) INTO v_functions FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname LIKE 'gridex\_close\_customer\_lifecycle%' AND strpos(p.prosrc, 'customer_operation_tasks') > 0;
  IF cardinality(v_functions) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'actor_test_watch_lifecycle_function_unknown'; END IF;
  v_definition := pg_get_functiondef(v_functions[1]);
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old)
    OR (SELECT count(*) FROM regexp_matches(v_definition, 'update\s+(only\s+)?(public\.)?customer_operation_tasks', 'gi')) <> 1 THEN
    RAISE EXCEPTION 'actor_test_watch_lifecycle_body_unknown';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$lifecycle$;

-- ---------------------------------------------------------------------------
-- 2. Frister
-- ---------------------------------------------------------------------------
-- Slutet av dagen i Sverige, även vid byte till och från sommartid.
CREATE FUNCTION gridex_ediel_readiness.stockholm_day_end_v1(p_day date) RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT ((p_day + 1)::timestamp AT TIME ZONE 'Europe/Stockholm') - interval '1 microsecond'
$$;

-- Den sista arbetsdagen före en dag, enligt den gemensamma kalendern. Den används bara för påminnelsen. Fristen flyttas inte.
CREATE FUNCTION gridex_ediel_readiness.workday_before_v1(p_day date) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT max(d)::date FROM generate_series(1, 14) n CROSS JOIN LATERAL (SELECT p_day - n AS d) x
   WHERE (public.gridex_withdrawal_business_day_end_v1(d::timestamp AT TIME ZONE 'Europe/Stockholm') AT TIME ZONE 'Europe/Stockholm')::date = d
$$;

-- Dagen i Sverige för ett datum i filen (alltid UTC+1). Flera anläggningar: den tidigaste. NULL om något datum är oläsligt eller saknas.
CREATE FUNCTION gridex_ediel_readiness.wire_day_v1(p_tokens jsonb, p_qualifier text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
DECLARE v text; v_day date; v_first date;
BEGIN
  FOR v IN SELECT CASE WHEN t #>> '{elements,1,2}' = '203' THEN t #>> '{elements,1,1}' ELSE '' END
      FROM jsonb_array_elements(p_tokens) t WHERE t ->> 'tag' = 'DTM' AND t #>> '{elements,1,0}' = p_qualifier LOOP
    IF v !~ '^[0-9]{12}$' THEN RETURN NULL; END IF;
    v_day := (make_timestamp(substr(v,1,4)::int, substr(v,5,2)::int, substr(v,7,2)::int, substr(v,9,2)::int, substr(v,11,2)::int, 0)
      AT TIME ZONE 'Etc/GMT-1' AT TIME ZONE 'Europe/Stockholm')::date;
    v_first := least(v_first, v_day);
  END LOOP;
  RETURN v_first;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END;
$$;

-- Antal kalenderdagar före startdagen enligt regelregistret. NULL när regeln inte går att läsa.
CREATE FUNCTION gridex_ediel_readiness.days_before_start_v1(p_rule_id text) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v jsonb := gridex_ediel_rules.param(p_rule_id, 'fran', now());
BEGIN
  RETURN CASE WHEN v ->> 'enhet' = 'kalenderdagar' THEN (v ->> 'antal')::integer END;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$$;

-- Vilken frist som gäller för ett hållet meddelande. rules: reglerna, day: sista dagen när den går att räkna, text: för handläggaren.
CREATE FUNCTION gridex_ediel_readiness.held_message_deadline_v1(p_company_id uuid, p_message_id uuid, p_code text, p_variant text, p_handler boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  m public.ediel_messages%ROWTYPE;
  v_tokens jsonb; v_start date; v_change date; v_day date; v_days integer; v_originals text[]; v_rules text[] := '{}'; v_text text;
BEGIN
  SELECT x.* INTO STRICT m FROM public.ediel_messages x WHERE x.id = p_message_id AND x.company_id = p_company_id;
  v_tokens := coalesce(gridex_utilts_binding.wire_tokens_v1(m.raw_payload), '[]'::jsonb);
  v_start := gridex_ediel_readiness.wire_day_v1(v_tokens, '92');
  v_change := gridex_ediel_readiness.wire_day_v1(v_tokens, '157');
  CASE p_code || ':' || coalesce(p_variant, '')
  WHEN 'Z03:L' THEN
    v_rules := '{T01}'; v_days := gridex_ediel_readiness.days_before_start_v1('Z03L-SANDFONSTER'); v_day := v_start - v_days;
    v_text := 'T01: senast ' || coalesce(v_days::text, 'ett visst antal') || ' dagar före leveransstart.';
  WHEN 'Z03:LK' THEN
    v_rules := '{T02}'; v_day := v_start - gridex_ediel_readiness.days_before_start_v1('Z03LK-SANDFONSTER');
    v_text := 'T02: senast samma dag som leveransstart.';
  WHEN 'Z03:C' THEN
    -- Fristen beror på vad som återkallas. Originalet läses bara i samma bolag.
    SELECT array_agg(DISTINCT coalesce(w.variant, CASE split_part(o.rule_profile_key, ':', 3) WHEN 'L' THEN 'L' WHEN 'LK' THEN 'LK' END, '?')) INTO v_originals
      FROM public.ediel_messages o
      CROSS JOIN LATERAL (SELECT CASE WHEN count(DISTINCT t #>> '{elements,1,0}') = 1 THEN CASE min(t #>> '{elements,1,0}') WHEN 'Z22' THEN 'L' WHEN 'Z23' THEN 'LK' WHEN 'Z24' THEN 'C' ELSE '?' END END AS variant
        FROM jsonb_array_elements(coalesce(gridex_utilts_binding.wire_tokens_v1(o.raw_payload), '[]'::jsonb)) t WHERE t ->> 'tag' = 'CAV' AND t #>> '{elements,1,0}' ~ '^Z2[0-9]$') w
     WHERE o.company_id = p_company_id AND o.environment = m.environment AND o.direction = 'outbound' AND o.message_family = 'PRODAT' AND o.message_code = 'Z03'
       AND o.id <> m.id AND (o.id::text = m.original_message_id OR (m.switch_request_id IS NOT NULL AND o.switch_request_id = m.switch_request_id))
       AND w.variant IS DISTINCT FROM 'C';
    v_days := gridex_ediel_readiness.days_before_start_v1('Z03C-SANDFONSTER-L');
    IF v_originals = '{L}' THEN
      v_rules := '{T03}'; v_day := v_start - v_days; v_text := 'T03: Z03L ska återkallas senast ' || coalesce(v_days::text, 'ett visst antal') || ' dagar före leveransstart.';
    ELSIF v_originals = '{LK}' THEN
      v_rules := '{T04}'; v_day := v_start - gridex_ediel_readiness.days_before_start_v1('Z03C-SANDFONSTER-LK'); v_text := 'T04: Z03LK ska återkallas senast samma dag som leveransstart.';
    ELSE
      v_rules := '{T03,T04}'; v_text := 'T03: ett Z03L ska återkallas senast ' || coalesce(v_days::text, 'ett visst antal') || ' dagar före leveransstart. T04: ett Z03LK ska återkallas senast samma dag som leveransstart. Systemet hittar inte originalet, så du måste avgöra vilken frist som gäller.';
    END IF;
  WHEN 'Z08:H' THEN v_rules := '{T17}'; v_text := 'T17: samma dag som avtalet hävs.';
  WHEN 'Z09:B' THEN
    -- Bytet sker alltid den första i en månad. Hela kalendermånaden före ska ligga emellan.
    v_day := CASE WHEN extract(day FROM v_change) = 1 THEN (v_change - interval '1 month')::date - 1 END;
    IF p_handler THEN
      v_rules := '{T28,T18}'; v_text := 'T28: omedelbart, om meddelandet följer på en mottagen Z04D. Annars gäller T18: framme hos nätföretaget en månad före bytet.';
    ELSE
      v_rules := '{T18}'; v_text := 'T18: framme hos nätföretaget en månad före bytet, som alltid sker den första i en månad.';
    END IF;
  WHEN 'Z09:D' THEN v_rules := '{T19}'; v_text := 'T19: omedelbart. Regeln har inget antal dagar.';
  WHEN 'Z09:E' THEN v_rules := '{T22}'; v_text := 'T22: så snart ändringen är känd. Regeln har inget antal dagar.';
  WHEN 'Z09:F', 'Z09:G' THEN
    v_rules := '{T20}'; v_day := v_change - gridex_ediel_readiness.days_before_start_v1('Z09FG-SANDFONSTER'); v_text := 'T20: senast samma dag som ändringen ska gälla.';
  WHEN 'Z18:V' THEN v_rules := '{D08}'; v_text := 'D08: så snart kundens avtal upphör. Regeln har inget antal dagar.';
  ELSE v_text := 'Ingen frist är registrerad för meddelandet. Avgör själv om något brådskar.';
  END CASE;
  IF v_rules && '{T01,T02,T03,T04,T18,T20}'::text[] THEN
    v_text := v_text || CASE WHEN v_day IS NOT NULL THEN ' Sista dag: ' || to_char(v_day, 'YYYY-MM-DD') || '.' ELSE ' Sista dagen kunde inte räknas ut från meddelandet. Räkna ut den själv.' END;
  END IF;
  RETURN jsonb_build_object('rules', to_jsonb(v_rules), 'day', v_day, 'text', v_text);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Meddelanden som spärren håller
-- ---------------------------------------------------------------------------
-- Den som bevakar: bolagets driftkontakt, när personen får sköta Ediel-ärenden i just det bolaget.
CREATE FUNCTION gridex_ediel_readiness.actor_test_responsible_v1(p_company_id uuid, p_customer_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT u.id FROM (SELECT public.gridex_company_operations_contact_user_v1(p_company_id, 'production') AS id) u
   WHERE public.gridex_company_handler_eligible_v1(u.id, p_company_id, 'communication.write', p_customer_id)
$$;

-- Innehållet i ärendet just nu. NULL när spärren inte har med meddelandet att göra.
CREATE FUNCTION gridex_ediel_readiness.held_message_case_v1(p_company_id uuid, p_message_id uuid, p_refusal text, p_known boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  m public.ediel_messages%ROWTYPE; d jsonb; v_refusal text := p_refusal; v_enforced boolean := gridex_ediel_readiness.new_business_gate_enabled_v1();
  v_held boolean; v_handler boolean; v_name text; v_reason text; v_deadline jsonb; v_until timestamptz;
BEGIN
  SELECT x.* INTO m FROM public.ediel_messages x WHERE x.id = p_message_id AND x.company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'actor_test_message_unknown' USING ERRCODE = 'P0002'; END IF;
  d := public.ediel_new_business_message_decision_v1(p_company_id, p_message_id);
  IF d ->> 'reasonCode' = 'not_new_business' THEN RETURN NULL; END IF;
  -- Vissa skäl syns först vid sändningen, till exempel fel avsändaradress i mejlet. Då finns orsaken på raden i utkorgen.
  IF v_refusal IS NULL THEN
    SELECT o.last_error INTO v_refusal FROM public.ediel_outbox o WHERE o.ediel_message_id = p_message_id AND o.company_id = p_company_id
      AND o.status = 'blocked' AND o.last_error LIKE 'ediel\_new\_business\_%' ORDER BY o.updated_at DESC LIMIT 1;
  END IF;
  v_held := v_enforced AND (d -> 'proceed' = 'false'::jsonb OR v_refusal IS NOT NULL);
  IF NOT v_held AND NOT p_known THEN RETURN NULL; END IF;
  v_handler := d ->> 'outcome' = 'handlägg' OR coalesce(v_refusal LIKE 'ediel\_new\_business\_handler\_required%', false);
  v_name := (d ->> 'messageCode') || coalesce(d ->> 'variant', '');
  v_reason := CASE WHEN d ->> 'outcome' = 'tillåt' THEN regexp_replace(v_refusal, '^ediel_new_business_[a-z_]+: *', '') ELSE d ->> 'message' END;
  v_until := (d ->> 'deadlineAt')::timestamptz;
  v_deadline := gridex_ediel_readiness.held_message_deadline_v1(p_company_id, p_message_id, d ->> 'messageCode', d ->> 'variant', v_handler);
  RETURN jsonb_build_object('held', v_held, 'handler', v_handler, 'name', v_name, 'code', d -> 'messageCode', 'variant', d -> 'variant', 'reasonCode', d -> 'reasonCode', 'customerId', m.customer_id,
    'rules', v_deadline -> 'rules', 'legalDay', v_deadline -> 'day', 'retestUntil', v_until,
    'text', 'Vad: ' || v_name || coalesce(' till ' || m.receiver_ediel_id, '') || ' är inte sänt.' || E'\n'
      || 'Varför: ' || coalesce(v_reason, 'Aktörstestet är inte godkänt.') || E'\n'
      || 'Frist: ' || (v_deadline ->> 'text') || E'\n'
      || CASE WHEN v_until IS NOT NULL THEN 'Nytt aktörstest ska vara godkänt senast ' || to_char(v_until AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD') || '.' || E'\n' ELSE '' END
      || CASE WHEN NOT v_enforced OR (d -> 'proceed' = 'true'::jsonb AND v_refusal IS NULL) THEN 'Gör så här: Spärren stoppar inte längre meddelandet. Är det stoppat i utkorgen sänds det inte av sig självt. Kontrollera att fristen inte har gått ut och köa om det, eller registrera varför det inte behövs.'
         WHEN v_handler THEN 'Gör så här: Meddelandet sänds inte automatiskt. Den ansvariga avgör i dag vad som ska göras. Anmäl saken skriftligt till nätföretaget och registrera det här, eller vänta om fristen tillåter det.'
         ELSE 'Gör så här: Affären väntar tills aktörstestet är godkänt. Hinner det inte före fristen avgör den ansvariga vad som ska göras. Registrera resultatet här.' END);
END;
$$;

-- Skapar ärendet en gång per meddelande. Ett ärende med resultat öppnas aldrig igen.
CREATE FUNCTION gridex_ediel_readiness.open_held_message_case_v1(p_company_id uuid, p_message_id uuid, p_refusal text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE c jsonb; v_customer uuid; v_responsible uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'ediel_actor_test_watch' AND t.status <> 'cancelled' AND t.metadata ->> 'eventKey' = 'held:' || p_message_id) THEN RETURN 'exists'; END IF;
  c := gridex_ediel_readiness.held_message_case_v1(p_company_id, p_message_id, p_refusal, false);
  IF c IS NULL THEN RETURN 'not_held'; END IF;
  SELECT x.id INTO v_customer FROM public.customers x WHERE x.id = (c ->> 'customerId')::uuid AND x.company_id = p_company_id;
  v_responsible := gridex_ediel_readiness.actor_test_responsible_v1(p_company_id, v_customer);
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, assigned_to, due_at, metadata)
  VALUES (p_company_id, v_customer, 'ediel_actor_test_watch', 'open', CASE WHEN (c ->> 'handler')::boolean THEN 'critical' ELSE 'high' END,
    (c ->> 'name') || ' hålls tillbaka: aktörstestet är inte godkänt', gridex_ediel_readiness.actor_test_text_v1(c ->> 'text', v_responsible), v_responsible,
    CASE WHEN (c ->> 'handler')::boolean THEN gridex_ediel_readiness.stockholm_day_end_v1((now() AT TIME ZONE 'Europe/Stockholm')::date)
      ELSE gridex_ediel_readiness.stockholm_day_end_v1((c ->> 'legalDay')::date) END,
    (c - ARRAY['text','customerId','name','held']) || jsonb_build_object('source', 'ediel_actor_test_watch', 'kind', 'held_message', 'eventKey', 'held:' || p_message_id, 'edielMessageId', p_message_id,
      'environment', 'production', 'released', false, 'directRefusal', p_refusal, 'responsible', CASE WHEN v_responsible IS NULL THEN 'not_registered' ELSE 'operations_contact' END))
  ON CONFLICT (company_id, (metadata ->> 'eventKey')) WHERE task_type = 'ediel_actor_test_watch' AND status <> 'cancelled' DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'opened' ELSE 'exists' END;
END;
$$;

-- Texten säger alltid vem som bevakar.
CREATE FUNCTION gridex_ediel_readiness.actor_test_text_v1(p_text text, p_responsible uuid) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT p_text || E'\n' || CASE WHEN p_responsible IS NULL
    THEN 'Bevakas av: Ingen ansvarig är registrerad i bolaget. Larmet går till driftens adress. Utse en driftkontakt med behörighet för Ediel.'
    ELSE 'Bevakas av bolagets driftkontakt.' END
$$;

-- Uppdaterar eller avslutar ett öppet ärende. Ger true när ärendet avslutades.
-- Raden läses om och låses här. Har handläggaren hunnit avsluta ärendet rörs det inte. Håller någon raden just nu väntar vi till nästa svep.
CREATE FUNCTION gridex_ediel_readiness.refresh_held_message_case_v1(p_company_id uuid, p_task_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE t public.customer_operation_tasks%ROWTYPE; v_message uuid; m record; c jsonb; v_closed text; v_responsible uuid; v_text text; v_metadata jsonb;
BEGIN
  SELECT x.* INTO t FROM public.customer_operation_tasks x WHERE x.id = p_task_id AND x.company_id = p_company_id AND x.task_type = 'ediel_actor_test_watch'
    AND x.metadata ->> 'kind' = 'held_message' AND x.status NOT IN ('done','completed','cancelled') FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN false; END IF;
  v_message := (t.metadata ->> 'edielMessageId')::uuid;
  SELECT x.id, x.message_sent_at, x.status INTO m FROM public.ediel_messages x WHERE x.id = v_message AND x.company_id = t.company_id;
  v_closed := CASE WHEN m.id IS NULL THEN 'message_removed' WHEN m.message_sent_at IS NOT NULL THEN 'sent' WHEN m.status = 'cancelled' THEN 'cancelled'
    WHEN (SELECT bool_and(o.status IN ('sent','superseded')) FROM public.ediel_outbox o WHERE o.ediel_message_id = v_message AND o.company_id = t.company_id) THEN 'superseded' END;
  IF v_closed IS NOT NULL THEN
    UPDATE public.customer_operation_tasks SET status = 'done', resolved_at = now(), updated_at = now(), metadata = metadata || jsonb_build_object('closedBecause', v_closed) WHERE id = t.id;
    RETURN true;
  END IF;
  -- Skälet från en direktsändning finns inte på någon rad i utkorgen. Därför bär ärendet det tills meddelandet är sänt, spärren är av eller ärendet avslutas.
  c := gridex_ediel_readiness.held_message_case_v1(t.company_id, v_message, t.metadata ->> 'directRefusal', true);
  IF c IS NULL THEN RETURN false; END IF;
  v_responsible := coalesce(t.assigned_to, gridex_ediel_readiness.actor_test_responsible_v1(t.company_id, t.customer_id));
  v_text := gridex_ediel_readiness.actor_test_text_v1(c ->> 'text', v_responsible);
  -- Slaget och fristen sätts när ärendet öppnas. Bara orsaken, läget och den ansvariga följer med efteråt.
  v_metadata := t.metadata || jsonb_build_object('released', NOT (c ->> 'held')::boolean, 'reasonCode', c -> 'reasonCode', 'retestUntil', c -> 'retestUntil',
    'responsible', CASE WHEN v_responsible IS NULL THEN 'not_registered' WHEN t.assigned_to IS NULL THEN 'operations_contact' ELSE t.metadata ->> 'responsible' END);
  UPDATE public.customer_operation_tasks SET description = v_text, metadata = v_metadata, assigned_to = v_responsible, updated_at = now()
   WHERE id = t.id AND (description, metadata, assigned_to) IS DISTINCT FROM (v_text, v_metadata, v_responsible);
  RETURN false;
END;
$$;

-- En sändning utanför utkorgen som spärren nekade. Servern anropar den direkt efter databasens nej.
CREATE FUNCTION public.ediel_record_held_message_v1(p_company_id uuid, p_message_id uuid, p_refusal text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF p_refusal IS NULL OR p_refusal NOT LIKE 'ediel\_new\_business\_%' THEN RAISE EXCEPTION 'actor_test_case_input_invalid' USING ERRCODE = '22023'; END IF;
  RETURN gridex_ediel_readiness.open_held_message_case_v1(p_company_id, p_message_id, left(p_refusal, 500));
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Avvisning med kod 110
-- ---------------------------------------------------------------------------
-- Sant när en APERAK har koden 110 i en felgrupp. Koden finns bara i listan över bearbetningsfel, så felgruppens egen kod prövas inte.
CREATE FUNCTION gridex_ediel_readiness.aperak_rejects_sender_v1(p_raw text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  -- Filen tolkas bara när talet finns i den.
  SELECT CASE WHEN strpos(p_raw, '110') = 0 THEN false ELSE (SELECT coalesce(bool_or(x.erc IS NOT NULL AND x.tag = 'FTX' AND x.code = '110'), false) FROM (
    SELECT t ->> 'tag' AS tag, btrim(t #>> '{elements,3,0}') AS code,
      (SELECT btrim(e #>> '{elements,1,0}') FROM jsonb_array_elements(w.tokens) e WHERE e ->> 'tag' = 'ERC' AND (e ->> 'index')::int < (t ->> 'index')::int ORDER BY (e ->> 'index')::int DESC LIMIT 1) AS erc
      FROM (SELECT coalesce(gridex_utilts_binding.wire_tokens_v1(p_raw), '[]'::jsonb) AS tokens) w, jsonb_array_elements(w.tokens) t WHERE t ->> 'tag' = 'FTX') x) END
$$;

CREATE FUNCTION gridex_ediel_readiness.open_sender_rejected_case_v1(p_company_id uuid, p_aperak_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE a public.ediel_messages%ROWTYPE; o record; v_customer uuid; v_responsible uuid;
BEGIN
  SELECT x.* INTO STRICT a FROM public.ediel_messages x WHERE x.id = p_aperak_id AND x.company_id = p_company_id;
  IF NOT gridex_ediel_readiness.aperak_rejects_sender_v1(a.raw_payload) THEN RETURN false; END IF;
  -- Originalet används bara när det är vårt eget utgående meddelande i samma bolag.
  SELECT x.id, x.message_family, x.message_code, x.customer_id INTO o FROM public.ediel_messages x
   WHERE x.id = a.related_message_id AND x.company_id = p_company_id AND x.direction = 'outbound' AND x.environment = 'production';
  IF o.message_family <> 'PRODAT' THEN RETURN false; END IF;
  SELECT x.id INTO v_customer FROM public.customers x WHERE x.id = o.customer_id AND x.company_id = p_company_id;
  v_responsible := gridex_ediel_readiness.actor_test_responsible_v1(p_company_id, v_customer);
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, assigned_to, metadata)
  VALUES (p_company_id, v_customer, 'ediel_actor_test_watch', 'open', 'critical', 'Motparten känner inte igen oss som avsändare (kod 110)',
    gridex_ediel_readiness.actor_test_text_v1('Vad: ' || coalesce(o.message_code, 'Ett meddelande') || ' har avvisats' || coalesce(' av ' || a.sender_ediel_id, '') || ' med kod 110, okänd eller ogiltig avsändare.' || E'\n'
      || 'Varför: Bolaget kan sakna godkänd status i Edielportalen, sända med fel Ediel-id eller adress, eller sakna ett avtal som motparten kräver.' || E'\n'
      || 'Frist: Ingen särskild frist är registrerad för avvisningen. Fristen för den avvisade affären gäller fortfarande.' || E'\n'
      || 'Gör så här: Sänd inte om meddelandet förrän orsaken är rättad. Kontrollera bolagets status, Ediel-id, ombud och adress i Edielportalen mot uppgifterna i systemet. Visar portalen Under test eller Ej godkänd ska det registreras på sidan Aktörsberedskap. Kontakta annars motparten.'
      || CASE WHEN o.id IS NULL THEN ' Avvisningen är inte kopplad till något av bolagets meddelanden.' ELSE '' END, v_responsible), v_responsible,
    jsonb_build_object('source', 'ediel_actor_test_watch', 'kind', 'sender_rejected', 'eventKey', 'sender_rejected:' || a.id, 'aperakMessageId', a.id, 'edielMessageId', o.id, 'code', o.message_code,
      'environment', 'production', 'responsible', CASE WHEN v_responsible IS NULL THEN 'not_registered' ELSE 'operations_contact' END))
  ON CONFLICT (company_id, (metadata ->> 'eventKey')) WHERE task_type = 'ediel_actor_test_watch' AND status <> 'cancelled' DO NOTHING;
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Två veckor för nytt aktörstest
-- ---------------------------------------------------------------------------
-- Öppnar ärendet när en vecka återstår och avslutar det när testet är godkänt. Ger 'opened', 'closed' eller 'none'.
CREATE FUNCTION gridex_ediel_readiness.watch_retest_deadline_v1(p_company_id uuid, p_actor_role text, p_message_family text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  d jsonb := gridex_ediel_readiness.new_business_status_v1(p_company_id, p_actor_role, p_message_family);
  v_scope text := 'retest:' || p_actor_role || ':' || p_message_family || ':'; v_until timestamptz := (d ->> 'deadlineAt')::timestamptz;
  v_key text := v_scope || extract(epoch FROM (d ->> 'lapsedAt')::timestamptz)::bigint; v_responsible uuid; v_closed integer;
BEGIN
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = now(), updated_at = now(),
      metadata = t.metadata || jsonb_build_object('closedBecause', CASE WHEN d ->> 'status' = 'approved' THEN 'approved' ELSE 'replaced' END)
   WHERE t.company_id = p_company_id AND t.task_type = 'ediel_actor_test_watch' AND t.status NOT IN ('done','completed','cancelled')
     AND starts_with(t.metadata ->> 'eventKey', v_scope) AND (v_until IS NULL OR t.metadata ->> 'eventKey' <> v_key);
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  IF v_until IS NULL OR now() < v_until - interval '7 days' THEN RETURN CASE WHEN v_closed > 0 THEN 'closed' ELSE 'none' END; END IF;
  v_responsible := gridex_ediel_readiness.actor_test_responsible_v1(p_company_id, NULL);
  INSERT INTO public.customer_operation_tasks (company_id, task_type, status, priority, title, description, assigned_to, due_at, metadata)
  VALUES (p_company_id, 'ediel_actor_test_watch', 'open', 'critical', 'Nytt aktörstest för ' || p_message_family || ' ska vara godkänt senast ' || to_char(v_until AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD'),
    gridex_ediel_readiness.actor_test_text_v1('Vad: Aktörstestet för ' || p_message_family || CASE p_actor_role WHEN 'esco' THEN ' som energitjänsteföretag' ELSE ' som elhandlare' END || ' är inte godkänt.' || E'\n'
      || 'Varför: ' || (d ->> 'message') || E'\n'
      || 'Frist: två veckor från ändringen, senast ' || to_char(v_until AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD') || '.' || E'\n'
      || 'Gör så här: Kör aktörstestet i Edielportalen och registrera beviset på sidan Aktörsberedskap. Blir det inte godkänt i tid ska nya affärer fortsätta att vänta. Kontakta då Svenska kraftnät.', v_responsible), v_responsible, v_until,
    jsonb_build_object('source', 'ediel_actor_test_watch', 'kind', 'retest_deadline', 'eventKey', v_key, 'actorRole', p_actor_role, 'messageFamily', p_message_family, 'environment', 'production',
      'responsible', CASE WHEN v_responsible IS NULL THEN 'not_registered' ELSE 'operations_contact' END))
  ON CONFLICT (company_id, (metadata ->> 'eventKey')) WHERE task_type = 'ediel_actor_test_watch' AND status <> 'cancelled' DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'opened' WHEN v_closed > 0 THEN 'closed' ELSE 'none' END;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Svepet, som körs varje minut
-- ---------------------------------------------------------------------------
-- Vad svepet har prövat och när. En APERAK ändras aldrig och prövas en gång (done). Övriga prövas om, den som väntat längst först.
CREATE TABLE gridex_ediel_readiness.actor_test_watch_checks (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  part text NOT NULL CHECK (part IN ('held','aperak','cancelled','retest','case')),
  subject_id uuid NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  done boolean NOT NULL DEFAULT false,
  PRIMARY KEY (company_id, part, subject_id)
);
ALTER TABLE gridex_ediel_readiness.actor_test_watch_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_ediel_readiness.actor_test_watch_checks FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_ediel_readiness.actor_test_checked_v1(p_company_id uuid, p_part text, p_subject_id uuid, p_done boolean DEFAULT false) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  INSERT INTO gridex_ediel_readiness.actor_test_watch_checks AS k (company_id, part, subject_id, checked_at, done) VALUES (p_company_id, p_part, p_subject_id, clock_timestamp(), p_done)
  ON CONFLICT (company_id, part, subject_id) DO UPDATE SET checked_at = clock_timestamp(), done = k.done OR EXCLUDED.done
$$;

-- Ett ärende som avbröts utan resultat öppnas på nytt när meddelandet fortfarande är stoppat eller avvisat.
CREATE FUNCTION gridex_ediel_readiness.reopen_cancelled_case_v1(p_company_id uuid, p_task_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE t public.customer_operation_tasks%ROWTYPE; v_message uuid;
BEGIN
  SELECT x.* INTO STRICT t FROM public.customer_operation_tasks x WHERE x.id = p_task_id AND x.company_id = p_company_id AND x.task_type = 'ediel_actor_test_watch' AND x.status = 'cancelled';
  IF t.metadata ->> 'kind' = 'sender_rejected' THEN RETURN gridex_ediel_readiness.open_sender_rejected_case_v1(p_company_id, (t.metadata ->> 'aperakMessageId')::uuid); END IF;
  v_message := (t.metadata ->> 'edielMessageId')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.ediel_messages m WHERE m.id = v_message AND m.company_id = p_company_id AND m.message_sent_at IS NULL AND m.status <> 'cancelled')
    OR (SELECT bool_and(o.status IN ('sent','superseded')) FROM public.ediel_outbox o WHERE o.ediel_message_id = v_message AND o.company_id = p_company_id) THEN RETURN false; END IF;
  RETURN gridex_ediel_readiness.open_held_message_case_v1(p_company_id, v_message, t.metadata ->> 'directRefusal') = 'opened';
END;
$$;

-- Fem delar. Varje del prövar högst p_limit rader, hållna meddelanden högst p_limit nya och lika många gamla, och slutar efter en sekund. Resten tas nästa minut.
-- Nya rader tas i tur och ordning mellan bolagen. Gamla rader tas med den som väntat längst först. En rad som ger fel räknas i failed och ställs
-- sist i kön, så att den varken stoppar eller tränger undan de andra. Öppna ärenden låses, och därför kommer den delen sist.
CREATE FUNCTION public.ediel_actor_test_watch_sweep_v1(p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  s public.ediel_new_business_gate_settings%ROWTYPE; r record; f record; v_result text; v_ok boolean; v_stop timestamptz;
  v_opened integer := 0; v_closed integer := 0; v_failed integer := 0; v_error text; v_limit constant integer := least(greatest(coalesce(p_limit, 100), 1), 500);
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('ediel_actor_test_watch', 0)) THEN RETURN jsonb_build_object('running', true, 'opened', 0, 'closed', 0, 'failed', 0); END IF;
  -- En rad som inte prövats på 31 dagar är borta eller utanför fönstret på 30 dagar.
  DELETE FROM gridex_ediel_readiness.actor_test_watch_checks k WHERE k.checked_at < now() - interval '31 days';

  SELECT x.* INTO STRICT s FROM public.ediel_new_business_gate_settings x;
  IF s.enforcement_enabled THEN
    v_stop := clock_timestamp() + interval '1 second';
    -- Rader som stannade före påslaget väntar inte på aktörstestet och tas inte med.
    FOR r IN WITH candidate AS MATERIALIZED (
        SELECT o.company_id, o.ediel_message_id AS id, min(m.created_at) AS created_at, min(k.checked_at) AS checked_at
          FROM public.ediel_outbox o JOIN public.ediel_messages m ON m.id = o.ediel_message_id AND m.company_id = o.company_id
          LEFT JOIN gridex_ediel_readiness.actor_test_watch_checks k ON k.company_id = o.company_id AND k.part = 'held' AND k.subject_id = o.ediel_message_id
         WHERE (o.status IN ('queued','prepared','sending') OR (o.status IN ('blocked','failed','blocked_tenant_state') AND o.updated_at >= s.enforcement_changed_at))
           AND m.environment = 'production' AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_sent_at IS NULL AND m.status <> 'cancelled'
           AND NOT EXISTS (SELECT 1 FROM public.customer_operation_tasks x WHERE x.company_id = o.company_id AND x.task_type = 'ediel_actor_test_watch' AND x.status <> 'cancelled' AND x.metadata ->> 'eventKey' = 'held:' || o.ediel_message_id)
         GROUP BY 1, 2),
      fresh AS (SELECT x.*, row_number() OVER (PARTITION BY x.company_id ORDER BY x.created_at, x.id) AS turn FROM candidate x WHERE x.checked_at IS NULL),
      queue AS (SELECT x.company_id, x.id, 1 AS slot, row_number() OVER (ORDER BY x.turn, x.created_at, x.id) AS place FROM fresh x
        UNION ALL SELECT x.company_id, x.id, 2, row_number() OVER (ORDER BY x.checked_at, x.id) FROM candidate x WHERE x.checked_at IS NOT NULL)
      SELECT q.company_id, q.id FROM queue q WHERE q.place <= v_limit ORDER BY q.place, q.slot LOOP
      BEGIN
        IF gridex_ediel_readiness.open_held_message_case_v1(r.company_id, r.id) = 'opened' THEN v_opened := v_opened + 1; END IF;
      EXCEPTION WHEN OTHERS THEN v_failed := v_failed + 1; v_error := coalesce(v_error, SQLERRM); END;
      PERFORM gridex_ediel_readiness.actor_test_checked_v1(r.company_id, 'held', r.id);
      EXIT WHEN clock_timestamp() >= v_stop;
    END LOOP;
  END IF;

  -- Mottagna APERAK från de senaste 30 dagarna som inte är färdigprövade. Frågan ställs per bolag, så att befintliga index räcker.
  -- Varannan ny och varannan som gav fel förut, så att inget av slagen tränger undan det andra.
  v_stop := clock_timestamp() + interval '1 second';
  FOR r IN WITH candidate AS MATERIALIZED (
      SELECT c.id AS company_id, w.* FROM public.companies c CROSS JOIN LATERAL (
        SELECT m.id, m.created_at, k.checked_at FROM public.ediel_messages m
          LEFT JOIN gridex_ediel_readiness.actor_test_watch_checks k ON k.company_id = m.company_id AND k.part = 'aperak' AND k.subject_id = m.id
         WHERE m.company_id = c.id AND m.environment = 'production' AND m.direction = 'inbound' AND m.message_family = 'APERAK' AND m.created_at > now() - interval '30 days'
           AND m.raw_payload IS NOT NULL AND k.done IS NOT TRUE) w)
      SELECT n.company_id, n.id FROM (SELECT x.*, row_number() OVER (PARTITION BY x.company_id, x.checked_at IS NULL ORDER BY x.checked_at, x.created_at, x.id) AS turn FROM candidate x) n
       ORDER BY n.turn, n.checked_at NULLS FIRST, n.created_at, n.id LIMIT v_limit LOOP
    v_ok := false;
    BEGIN
      IF gridex_ediel_readiness.open_sender_rejected_case_v1(r.company_id, r.id) THEN v_opened := v_opened + 1; END IF;
      v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_failed := v_failed + 1; v_error := coalesce(v_error, SQLERRM); END;
    PERFORM gridex_ediel_readiness.actor_test_checked_v1(r.company_id, 'aperak', r.id, v_ok);
    EXIT WHEN clock_timestamp() >= v_stop;
  END LOOP;

  v_stop := clock_timestamp() + interval '1 second';
  FOR r IN SELECT x.company_id, x.id FROM public.customer_operation_tasks x LEFT JOIN gridex_ediel_readiness.actor_test_watch_checks k ON k.company_id = x.company_id AND k.part = 'cancelled' AND k.subject_id = x.id
     WHERE x.task_type = 'ediel_actor_test_watch' AND x.status = 'cancelled' AND x.metadata ->> 'kind' IN ('held_message','sender_rejected')
       AND NOT EXISTS (SELECT 1 FROM public.customer_operation_tasks y WHERE y.company_id = x.company_id AND y.task_type = 'ediel_actor_test_watch' AND y.status <> 'cancelled' AND y.metadata ->> 'eventKey' = x.metadata ->> 'eventKey')
     ORDER BY k.checked_at NULLS FIRST, x.id LIMIT v_limit LOOP
    BEGIN
      IF gridex_ediel_readiness.reopen_cancelled_case_v1(r.company_id, r.id) THEN v_opened := v_opened + 1; END IF;
    EXCEPTION WHEN OTHERS THEN v_failed := v_failed + 1; v_error := coalesce(v_error, SQLERRM); END;
    PERFORM gridex_ediel_readiness.actor_test_checked_v1(r.company_id, 'cancelled', r.id);
    EXIT WHEN clock_timestamp() >= v_stop;
  END LOOP;

  v_stop := clock_timestamp() + interval '1 second';
  FOR r IN SELECT c.id FROM public.companies c LEFT JOIN gridex_ediel_readiness.actor_test_watch_checks k ON k.company_id = c.id AND k.part = 'retest' AND k.subject_id = c.id
     WHERE c.status = 'active' AND coalesce(c.is_active, true) AND c.archived_at IS NULL AND EXISTS (SELECT 1 FROM public.ediel_agt_readiness a WHERE a.company_id = c.id)
     ORDER BY k.checked_at NULLS FIRST, c.id LIMIT v_limit LOOP
    FOR f IN SELECT DISTINCT gridex_ediel_readiness.new_business_role_v1(a.actor_role) AS actor_role, a.message_family FROM public.ediel_agt_readiness a
       WHERE a.company_id = r.id AND a.message_family IN ('PRODAT','UTILTS') AND gridex_ediel_readiness.new_business_role_v1(a.actor_role) IS NOT NULL ORDER BY 1, 2 LOOP
      BEGIN
        v_result := gridex_ediel_readiness.watch_retest_deadline_v1(r.id, f.actor_role, f.message_family);
        IF v_result = 'opened' THEN v_opened := v_opened + 1; ELSIF v_result = 'closed' THEN v_closed := v_closed + 1; END IF;
      EXCEPTION WHEN OTHERS THEN v_failed := v_failed + 1; v_error := coalesce(v_error, SQLERRM); END;
    END LOOP;
    PERFORM gridex_ediel_readiness.actor_test_checked_v1(r.id, 'retest', r.id);
    EXIT WHEN clock_timestamp() >= v_stop;
  END LOOP;

  v_stop := clock_timestamp() + interval '1 second';
  FOR r IN SELECT x.company_id, x.id FROM public.customer_operation_tasks x LEFT JOIN gridex_ediel_readiness.actor_test_watch_checks k ON k.company_id = x.company_id AND k.part = 'case' AND k.subject_id = x.id
     WHERE x.task_type = 'ediel_actor_test_watch' AND x.metadata ->> 'kind' = 'held_message' AND x.status NOT IN ('done','completed','cancelled')
     ORDER BY coalesce(k.checked_at, x.created_at), x.id LIMIT v_limit LOOP
    BEGIN
      IF gridex_ediel_readiness.refresh_held_message_case_v1(r.company_id, r.id) THEN v_closed := v_closed + 1; END IF;
    EXCEPTION WHEN OTHERS THEN v_failed := v_failed + 1; v_error := coalesce(v_error, SQLERRM); END;
    PERFORM gridex_ediel_readiness.actor_test_checked_v1(r.company_id, 'case', r.id);
    EXIT WHEN clock_timestamp() >= v_stop;
  END LOOP;
  RETURN jsonb_build_object('opened', v_opened, 'closed', v_closed, 'failed', v_failed, 'error', v_error);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Handläggaren avslutar
-- ---------------------------------------------------------------------------
-- p_outcome: {"outcome":"notified_in_writing","notifiedOn":"2027-01-15","note":"diarienummer"}, {"outcome":"not_needed","note":"varför"}
-- eller, för en avvisning, {"outcome":"handled","note":"vad som gjordes"}. Inget sänds.
CREATE FUNCTION public.ediel_close_actor_test_case_v1(p_company_id uuid, p_actor_user_id uuid, p_task_id uuid, p_outcome jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE t public.customer_operation_tasks; v_kind text; v_outcome text := p_outcome ->> 'outcome'; v_note text := nullif(btrim(p_outcome ->> 'note'), ''); v_day date; v_result jsonb;
BEGIN
  IF p_company_id IS NULL OR NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id) OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.write'), false) THEN
    RAISE EXCEPTION 'actor_test_case_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT x.* INTO t FROM public.customer_operation_tasks x WHERE x.id = p_task_id AND x.company_id = p_company_id AND x.task_type = 'ediel_actor_test_watch'
    AND x.status NOT IN ('done','completed','cancelled') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'actor_test_case_not_open' USING ERRCODE = 'P0002'; END IF;
  IF gridex_protected_customers.is_protected_v1(p_company_id, t.customer_id) AND public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.protected_identity.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'actor_test_case_forbidden' USING ERRCODE = '42501';
  END IF;
  v_kind := t.metadata ->> 'kind';
  IF v_kind = 'retest_deadline' THEN RAISE EXCEPTION 'actor_test_case_closes_by_itself' USING ERRCODE = '55000'; END IF;
  BEGIN v_day := (p_outcome ->> 'notifiedOn')::date; EXCEPTION WHEN data_exception THEN v_day := NULL; END;
  IF v_note IS NULL OR length(v_note) < 3 OR length(v_note) > 500 OR v_outcome IS NULL
    OR NOT ((v_kind = 'sender_rejected' AND v_outcome = 'handled') OR (v_kind = 'held_message' AND v_outcome IN ('notified_in_writing','not_needed')))
    OR (v_outcome = 'notified_in_writing' AND (v_day IS NULL OR v_day > (now() AT TIME ZONE 'Europe/Stockholm')::date)) THEN
    RAISE EXCEPTION 'actor_test_case_input_invalid' USING ERRCODE = '22023';
  END IF;
  -- Ett meddelande i kö kan fortfarande sändas. Då skulle motparten få både anmälan och meddelandet.
  IF v_kind = 'held_message' AND EXISTS (SELECT 1 FROM public.ediel_outbox o WHERE o.company_id = p_company_id AND o.ediel_message_id::text = t.metadata ->> 'edielMessageId'
      AND o.status IN ('queued','prepared','sending','delivery_uncertain')) THEN
    RAISE EXCEPTION 'actor_test_case_still_queued' USING ERRCODE = '55000';
  END IF;
  v_result := jsonb_strip_nulls(jsonb_build_object('outcome', v_outcome, 'note', v_note, 'notifiedOn', CASE WHEN v_outcome = 'notified_in_writing' THEN v_day END, 'by', p_actor_user_id, 'at', now()));
  UPDATE public.customer_operation_tasks SET status = 'done', resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id, metadata = metadata || jsonb_build_object('closedBecause', 'handler', 'result', v_result)
   WHERE id = t.id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_operation_task', t.id::text, 'ediel_actor_test_case_closed', jsonb_build_object('status', t.status), jsonb_build_object('status', 'done', 'result', v_result),
    jsonb_build_object('rule', 'NY.68', 'kind', v_kind, 'edielMessageId', t.metadata -> 'edielMessageId'));
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Larm och påminnelser
-- ---------------------------------------------------------------------------
-- Ett larm per ärende och läge. En påminnelse ges bara när läget börjar efter att ärendet öppnades, så att ett ärende nära
-- fristen inte larmar flera gånger på en gång. En vecka och sista arbetsdagen är påminnelser, inga marknadsregler.
CREATE FUNCTION public.gridex_actor_test_alarms_v1(p_at timestamptz DEFAULT now()) RETURNS TABLE(event_key text, kind text, company_id uuid, environment text,
  occurred_at timestamptz, due_at timestamptz, link_path text, responsible uuid, critical boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT 'task:' || t.id || ':' || s.state, 'actor_test_' || s.state, t.company_id, 'production', t.created_at,
      CASE WHEN s.state LIKE 'deadline%' THEN l.ends ELSE t.due_at END,
      CASE t.metadata ->> 'kind' WHEN 'retest_deadline' THEN '/admin/ediel/readiness' ELSE '/admin/operations/tasks?q=ediel_actor_test_watch' END, t.assigned_to, s.critical
    FROM public.customer_operation_tasks t
    CROSS JOIN LATERAL (SELECT (t.metadata ->> 'legalDay')::date AS day, gridex_ediel_readiness.stockholm_day_end_v1((t.metadata ->> 'legalDay')::date) AS ends) l
    CROSS JOIN LATERAL (SELECT (l.day - 7)::timestamp AT TIME ZONE 'Europe/Stockholm' AS week,
      gridex_ediel_readiness.workday_before_v1(l.day)::timestamp AT TIME ZONE 'Europe/Stockholm' AS workday) b
    CROSS JOIN LATERAL (
      SELECT CASE WHEN (t.metadata ->> 'handler')::boolean THEN 'held_handler' ELSE 'held_waiting' END AS state, (t.metadata ->> 'handler')::boolean AS critical
        WHERE t.metadata ->> 'kind' = 'held_message' AND NOT coalesce((t.metadata ->> 'released')::boolean, false)
      UNION ALL SELECT 'released', false WHERE t.metadata ->> 'kind' = 'held_message' AND (t.metadata ->> 'released')::boolean
      UNION ALL SELECT 'not_handled_today', true WHERE t.metadata ->> 'kind' = 'held_message' AND (t.metadata ->> 'handler')::boolean AND p_at > t.due_at
      UNION ALL SELECT CASE WHEN p_at > l.ends THEN 'deadline_passed' WHEN p_at >= b.workday THEN 'deadline_last_workday' ELSE 'deadline_week' END, p_at >= b.workday
        WHERE t.metadata ->> 'kind' = 'held_message' AND ((p_at > l.ends AND t.created_at <= l.ends) OR (p_at BETWEEN b.workday AND l.ends AND t.created_at < b.workday) OR (p_at >= b.week AND p_at < b.workday AND t.created_at < b.week))
      UNION ALL SELECT 'sender_rejected', true WHERE t.metadata ->> 'kind' = 'sender_rejected'
      UNION ALL SELECT CASE WHEN p_at > t.due_at THEN 'retest_passed' ELSE 'retest_week' END, p_at > t.due_at WHERE t.metadata ->> 'kind' = 'retest_deadline'
    ) s
   WHERE t.task_type = 'ediel_actor_test_watch' AND t.status NOT IN ('done','completed','cancelled') AND t.company_id IS NOT NULL
$$;

-- Kön som den är behålls oförändrad under eget namn. Larmen här läggs till.
ALTER FUNCTION public.gridex_ops_alarm_mail_queue_v1() RENAME TO gridex_ops_alarm_mail_queue_before_actor_test_v1;
CREATE FUNCTION public.gridex_ops_alarm_mail_queue_v1() RETURNS TABLE(event_key text, kind text, company_id uuid, company_name text,
  environment text, occurred_at timestamptz, due_at timestamptz, link_path text, outbox_company_id uuid, recipient_email text, urgent boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT * FROM public.gridex_ops_alarm_mail_queue_before_actor_test_v1()
  UNION ALL
  -- Mottagaren väljs som för övriga larm: den ansvariga, bolagets driftkontakt, driftens adress.
  SELECT a.event_key, a.kind, a.company_id, c.name, a.environment, a.occurred_at, a.due_at, a.link_path, a.company_id,
    coalesce(public.gridex_ops_alarm_staff_email_v1(a.responsible, a.company_id),
      public.gridex_ops_alarm_staff_email_v1(public.gridex_company_operations_contact_user_v1(a.company_id, a.environment), a.company_id), s.recipient_email),
    coalesce(a.critical, false)
    FROM public.gridex_actor_test_alarms_v1() a
    JOIN public.companies c ON c.id = a.company_id
    LEFT JOIN public.ops_alarm_mail_settings s ON s.id
   WHERE NOT EXISTS (SELECT 1 FROM public.ops_alarm_mails m WHERE m.event_key = a.event_key)
$$;

DO $$
DECLARE f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['gridex_ediel_readiness.actor_test_case_guard_v1()','gridex_ediel_readiness.stockholm_day_end_v1(date)','gridex_ediel_readiness.workday_before_v1(date)','gridex_ediel_readiness.wire_day_v1(jsonb,text)',
    'gridex_ediel_readiness.days_before_start_v1(text)','gridex_ediel_readiness.held_message_deadline_v1(uuid,uuid,text,text,boolean)','gridex_ediel_readiness.actor_test_responsible_v1(uuid,uuid)','gridex_ediel_readiness.held_message_case_v1(uuid,uuid,text,boolean)',
    'gridex_ediel_readiness.open_held_message_case_v1(uuid,uuid,text)','gridex_ediel_readiness.actor_test_text_v1(text,uuid)','gridex_ediel_readiness.refresh_held_message_case_v1(uuid,uuid)','gridex_ediel_readiness.actor_test_checked_v1(uuid,text,uuid,boolean)','gridex_ediel_readiness.reopen_cancelled_case_v1(uuid,uuid)','gridex_ediel_readiness.aperak_rejects_sender_v1(text)',
    'gridex_ediel_readiness.open_sender_rejected_case_v1(uuid,uuid)','gridex_ediel_readiness.watch_retest_deadline_v1(uuid,text,text)','public.gridex_actor_test_alarms_v1(timestamptz)','public.gridex_ops_alarm_mail_queue_before_actor_test_v1()']::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.ediel_actor_test_watch_sweep_v1(integer)','public.ediel_record_held_message_v1(uuid,uuid,text)','public.ediel_close_actor_test_case_v1(uuid,uuid,uuid,jsonb)','public.gridex_ops_alarm_mail_queue_v1()']::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

RESET lock_timeout;
RESET statement_timeout;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
