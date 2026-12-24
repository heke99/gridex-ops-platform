-- 1.16e. En enda väg till drift.
--
-- * Bara en superadmin kan sätta ett bolag i drift eller godkänna den första sändningen. Det prövas här i databasen.
-- * Paus kräver samma behörighet som förut och kan alltid göras.
-- * Meddelanden som sändlåset har stoppat köas bara om exakt de raderna är bekräftade i samma transaktion som låset släpps.
--   Det gäller varje väg som släpper låset för ett bolag i drift.
-- * Övergången, godkännandet av den första sändningen och revisionsspåret sparas tillsammans eller inte alls.
-- * Ett bolag med godkänt aktörstest bara som energitjänsteföretag behöver profilen för den rollen, inte en elhandlarprofil.
SET lock_timeout = '5s';

-- En databas som byggs från grunden har en extra tom rad i övergångsfunktionen. Produktion och staging har den inte.
-- Den tomma raden tas bort här, så att alla databaser har samma form. Inget annat i funktionen ändras.
DO $blank_line$
DECLARE target oid := to_regprocedure('public.canonical_transition_ediel_production(uuid,text,bigint,uuid,uuid,uuid,text,uuid,text)');
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = target) = '5635d1e249c0ad538c632094fe6b1553' THEN
    EXECUTE regexp_replace(pg_catalog.pg_get_functiondef(target), E'\n{3,}', E'\n\n', 'g');
  END IF;
END $blank_line$;

-- Funktionerna som ändras måste ha känd form. Annars stannar migreringen.
DO $migration$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.canonical_transition_ediel_production(uuid,text,bigint,uuid,uuid,uuid,text,uuid,text)', '42c51eb969a6445eb37197e4689b695a'),
    ('public.canonical_approve_first_live_send(uuid,uuid,uuid,text)', 'bedf74f0ea60f334c04c13cefb4159cd'),
    ('public.canonical_company_readiness(uuid,uuid,uuid,uuid,text)', '6f07b76849167109ca249a242f30e261'),
    ('private.ediel_requeue_outbox_after_send_lock_release_trigger()', 'f4b9a5ce66b28997937c1b8d1fac3bd0')) x(routine, known) LOOP
    IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(r.routine)) IS DISTINCT FROM r.known THEN
      RAISE EXCEPTION 'production_activation_predecessor_required:%', r.routine USING ERRCODE = '55000';
    END IF;
  END LOOP;
END $migration$;

-- Rollerna och meddelandetyperna som har ett gällande aktörstest, godkänt av en superadmin.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.approved_actor_tests_v1(p_company_id uuid) RETURNS TABLE(actor_role text, message_family text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT x.role,x.family FROM (SELECT DISTINCT gridex_ediel_readiness.new_business_role_v1(a.actor_role) AS role,a.message_family AS family FROM public.ediel_agt_readiness a
  WHERE a.company_id=p_company_id AND a.portal_status='approved' AND a.evidence_approved_at IS NOT NULL AND a.message_family IN ('PRODAT','UTILTS')) x
 WHERE x.role IS NOT NULL AND gridex_ediel_readiness.new_business_status_v1(p_company_id,x.role,x.family)->>'status'='approved'
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.approved_actor_tests_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Byter exakt en förekomst av en text i en funktion.
CREATE FUNCTION pg_temp.replace_once(p_routine text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text := pg_catalog.pg_get_functiondef(p_routine::regprocedure);
BEGIN
  IF (length(definition) - length(replace(definition, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION 'production_activation_predecessor_required:%', p_routine USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, p_old, p_new);
END $$;

DO $migration$
DECLARE
  transition CONSTANT text := 'public.canonical_transition_ediel_production(uuid,text,bigint,uuid,uuid,uuid,text,uuid,text)';
  readiness CONSTANT text := 'public.canonical_company_readiness(uuid,uuid,uuid,uuid,text)';
BEGIN
  PERFORM pg_temp.replace_once(transition, $old$  if nullif(btrim(p_idempotency_key), '') is null then raise exception 'idempotency_key_required'; end if;
$old$, $new$  if p_target_state = 'live' and not gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) then
    raise exception 'actor_not_authorized_for_ediel_production_transition' using errcode = '42501';
  end if;
  if nullif(btrim(p_idempotency_key), '') is null then raise exception 'idempotency_key_required'; end if;
$new$);
  -- Bara förberett och drift binder läget till en kontroll. En paus eller spärr får inte se ut som ett godkännande av nya uppgifter.
  PERFORM pg_temp.replace_once(transition, $old$  v_result := public.canonical_transition_ediel_production_v1_unchecked(
    p_company_id,
    p_target_state,
    p_expected_state_version,
    p_configuration_snapshot_id,
    p_readiness_check_id,
    p_dry_run_id,
$old$, $new$  if p_target_state = 'live' then
    if coalesce((public.canonical_ediel_production_evidence_readiness(p_company_id)->>'ready')::boolean, false) is not true then
      raise exception 'ediel_production_evidence_not_ready:%', public.canonical_ediel_production_evidence_readiness(p_company_id)->'missing';
    end if;
    perform set_config('gridex.ediel_production_going_live', p_company_id::text, true);
  end if;
  v_result := public.canonical_transition_ediel_production_v1_unchecked(
    p_company_id,
    p_target_state,
    p_expected_state_version,
    p_configuration_snapshot_id,
    case when p_target_state in ('prepared', 'live') then p_readiness_check_id end,
    case when p_target_state in ('prepared', 'live') then p_dry_run_id end,
$new$);
  PERFORM pg_temp.replace_once(transition, $old$  -- checked_live_untouched_capability_projection_v1
$old$, $new$  perform set_config('gridex.ediel_production_going_live', '', true);

  -- checked_live_untouched_capability_projection_v1
$new$);
  PERFORM pg_temp.replace_once('public.canonical_approve_first_live_send(uuid,uuid,uuid,text)', $old$  if not public.canonical_actor_is_authorized(p_company_id, p_actor_user_id, 'ediel.send', false) then
$old$, $new$  if not public.canonical_actor_is_authorized(p_company_id, p_actor_user_id, 'ediel.send', false)
    or not gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) then
$new$);
  -- Alla andra bolag kräver elhandlarprofilen som förut.
  PERFORM pg_temp.replace_once(readiness, $old$  v_blockers jsonb := '[]'::jsonb;
begin
$old$, $new$  v_blockers jsonb := '[]'::jsonb;
  v_profile_roles text[] := array['supplier', 'electricity_supplier'];
begin
  if (select bool_and(t.actor_role = 'esco') from gridex_ediel_readiness.approved_actor_tests_v1(p_company_id) t) then
    v_profile_roles := array['esco', 'energy_service_company'];
  end if;
$new$);
  PERFORM pg_temp.replace_once(readiness, $old$    and lower(coalesce(role, actor_role)) in ('supplier', 'electricity_supplier');
$old$, $new$    and lower(coalesce(role, actor_role)) = any(v_profile_roles);
$new$);
  PERFORM pg_temp.replace_once(readiness, $old$      and i.actor_role in ('supplier', 'electricity_supplier')
$old$, $new$      and i.actor_role = any(v_profile_roles)
$new$);
END $migration$;
DROP FUNCTION pg_temp.replace_once(text,text,text);

-- Ett bolag kan bara gå in i drift genom funktionen ovan, som har prövat superadmin, kontrollen, provkörningen och bevisen.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.only_way_live_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF current_setting('gridex.ediel_production_going_live',true) IS DISTINCT FROM new.company_id::text THEN
  RAISE EXCEPTION 'ediel_production_live_requires_approval' USING ERRCODE='42501';
 END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.only_way_live_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS ediel_production_only_way_live ON public.ediel_production_state;
DROP TRIGGER IF EXISTS ediel_production_only_way_live_insert ON public.ediel_production_state;
CREATE TRIGGER ediel_production_only_way_live BEFORE UPDATE OF state ON public.ediel_production_state
FOR EACH ROW WHEN (new.state='live' AND old.state IS DISTINCT FROM 'live') EXECUTE FUNCTION gridex_ediel_readiness.only_way_live_v1();
CREATE TRIGGER ediel_production_only_way_live_insert BEFORE INSERT ON public.ediel_production_state
FOR EACH ROW WHEN (new.state='live') EXECUTE FUNCTION gridex_ediel_readiness.only_way_live_v1();

-- Den gamla återställningen satte bolaget i drift direkt. Ingen del av systemet använder den.
REVOKE ALL ON FUNCTION public.canonical_restore_pre_engine_live_ediel_approval(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;

-- När låset släpps för ett bolag i drift köas de stoppade meddelandena. I produktion bara om just de raderna är bekräftade i
-- samma transaktion. Raderna låses först, så att ett meddelande som stoppas under tiden varken köas eller döljs.
CREATE OR REPLACE FUNCTION private.ediel_requeue_outbox_after_send_lock_release_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private, pg_temp AS $$
declare
  v_ids uuid[];
begin
  if coalesce(new.locked, true) = false
     and coalesce(new.status, 'released') <> 'active'
     and exists (select 1 from public.ediel_production_state p where p.company_id = new.company_id and p.state = 'live') then
    select array_agg(x.id) into v_ids from (
      select o.id from public.ediel_outbox o
      where o.company_id = new.company_id
        and coalesce(o.environment, 'production') = coalesce(new.environment, 'production')
        and o.status = 'blocked'
        and o.last_error = 'active_ediel_send_lock'
        and o.sent_at is null
      order by o.id for update) x;
    if v_ids is null then return null; end if;
    if coalesce(new.environment, 'production') = 'production'
       and current_setting('gridex.ediel_held_messages_confirmed', true) is distinct from new.company_id::text || ':' || gridex_ediel_readiness.held_digest_v1(v_ids) then
      raise exception 'ediel_production_held_messages_unconfirmed' using errcode = '55000';
    end if;
    update public.ediel_outbox o
    set status = 'queued', last_error = null, blocked_reason = null, blocked_at = null, locked_at = null, locked_by = null,
        current_send_attempt_id = null, updated_at = now()
    where o.id = any(v_ids);
  end if;
  return null;
end;
$$;
REVOKE ALL ON FUNCTION private.ediel_requeue_outbox_after_send_lock_release_trigger() FROM PUBLIC, anon, authenticated;

-- Knappen Godkänn (approve) och Återuppta (resume). Allt sker i en transaktion: förberett, drift, sändlåset, de bekräftade
-- meddelandena och godkännandet av den första sändningen. Går något fel ändras ingenting.
CREATE OR REPLACE FUNCTION public.ediel_activate_company_production_v1(p_mode text, p_actor_user_id uuid, p_company_id uuid, p_expected_state_version bigint,
  p_configuration_snapshot_id uuid, p_readiness_check_id uuid, p_dry_run_id uuid, p_held_digest text, p_capability_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 s public.ediel_production_state%rowtype; options jsonb; chosen jsonb; item jsonb; included text; version bigint; reason text; step text; result jsonb;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('approve','resume') THEN RAISE EXCEPTION 'ediel_production_activation_mode_invalid' USING ERRCODE='22023'; END IF;
 IF NOT coalesce(gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_production_activation_forbidden' USING ERRCODE='42501'; END IF;
 -- Samma ordning som godkännandet av den första sändningen, så att två samtidiga knappar väntar på varandra.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':ediel.production.first_live_send.approve',0));
 PERFORM FROM public.companies c WHERE c.id=p_company_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found' USING ERRCODE='22023'; END IF;
 SELECT x.* INTO s FROM public.ediel_production_state x WHERE x.company_id=p_company_id FOR UPDATE;
 IF s.state_version IS DISTINCT FROM p_expected_state_version THEN RAISE EXCEPTION 'ediel_production_state_version_conflict'; END IF;
 IF (s.state IS NOT DISTINCT FROM 'paused') IS DISTINCT FROM (p_mode='resume') THEN RAISE EXCEPTION 'ediel_production_activation_state_invalid:%',coalesce(s.state,'none'); END IF;

 -- De stoppade meddelandena låses, så att antalet och fingeravtrycket nedan är det som köas.
 PERFORM FROM public.ediel_outbox o WHERE o.company_id=p_company_id AND o.status='blocked' AND o.last_error='active_ediel_send_lock' ORDER BY o.id FOR UPDATE;

 -- Rollen, koden och rutten som provkördes prövas en sista gång, mot samma uppgifter som aktiveras.
 options:=public.ediel_production_activation_options_v1(p_actor_user_id,p_company_id,p_capability_fingerprint);
 SELECT e.metadata#>'{previewMetadata,selection}' INTO chosen FROM public.ediel_go_live_events e WHERE e.id=p_dry_run_id AND e.company_id=p_company_id AND e.event_type='production_dry_run';
 SELECT c.value INTO item FROM jsonb_array_elements(options->'capabilities') c WHERE c.value->>'actorRole'=chosen->>'actorRole' AND c.value->>'messageFamily'=chosen->>'messageFamily';
 IF (item->'ready'='true' AND item->'codes' ? (chosen->>'messageCode') AND EXISTS(SELECT FROM jsonb_array_elements(item->'routes') r WHERE r.value->>'id'=chosen->>'routeProfileId')) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_production_selection_not_approved' USING ERRCODE='55000';
 END IF;
 IF options->>'heldDigest' IS DISTINCT FROM nullif(p_held_digest,'') THEN RAISE EXCEPTION 'ediel_production_held_messages_unconfirmed' USING ERRCODE='55000'; END IF;
 SELECT string_agg(CASE c.value->>'actorRole' WHEN 'supplier' THEN 'Elhandlare' ELSE 'Energitjänsteföretag' END||', '||(c.value->>'messageFamily'),'; ' ORDER BY c.ordinality) INTO included
  FROM jsonb_array_elements(options->'capabilities') WITH ORDINALITY c WHERE c.value->'ready'='true';
 reason:=CASE p_mode WHEN 'approve' THEN 'Godkänt' ELSE 'Återupptaget' END||' efter aktuell kontroll och provkörning. Omfattar: '||included||'.';

 PERFORM set_config('gridex.ediel_held_messages_confirmed',p_company_id::text||':'||coalesce(options->>'heldDigest',''),true);
 version:=s.state_version;
 -- Ett nytt bolag går först till förberett, med samma kontroll.
 FOREACH step IN ARRAY CASE WHEN coalesce(s.state,'disabled') IN ('disabled','configuring') THEN ARRAY['prepared','live'] ELSE ARRAY['live'] END LOOP
  result:=public.canonical_transition_ediel_production(p_company_id,step,version,p_configuration_snapshot_id,p_readiness_check_id,p_dry_run_id,reason,p_actor_user_id,
   'production-'||p_mode||':'||step||':'||p_dry_run_id::text||':'||coalesce(version,0)::text);
  version:=(result->>'state_version')::bigint;
 END LOOP;
 PERFORM set_config('gridex.ediel_held_messages_confirmed','',true);
 -- Knappen Godkänn är också superadmins godkännande av den första sändningen. Återuppta ändrar inte det.
 IF p_mode='approve' AND s.first_live_send_approved_at IS NULL THEN
  PERFORM public.canonical_approve_first_live_send(p_company_id,p_readiness_check_id,p_actor_user_id,'production-first-send:'||p_dry_run_id::text||':'||version::text);
 END IF;
 RETURN jsonb_build_object('companyId',p_company_id,'state','live','stateVersion',version,'included',included,'requeuedMessages',(options->>'heldMessages')::integer);
END $$;
REVOKE ALL ON FUNCTION public.ediel_activate_company_production_v1(text,uuid,uuid,bigint,uuid,uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_activate_company_production_v1(text,uuid,uuid,bigint,uuid,uuid,uuid,text,text) TO service_role;
