-- NY.53, NY.58. Endast en uttrycklig aktivering med superadmin och skäl.
-- Ingen befintlig relation ändras av migreringen.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Statusfunktionen lämnar ett tillstånd för exakt en ändring. Den befintliga
-- triggern förbrukar det innan raden sparas, i samma transaktion. En inställning
-- som klienten själv kan sätta skulle inte skydda mot direkt UPDATE.
CREATE TABLE gridex_ediel_readiness.agent_activation_intents (
  transaction_id xid8 NOT NULL,
  company_id uuid NOT NULL,
  relation_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  PRIMARY KEY (transaction_id,company_id,relation_id)
);
ALTER TABLE gridex_ediel_readiness.agent_activation_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_readiness.agent_activation_intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_ediel_readiness.agent_activation_intents FROM PUBLIC,anon,authenticated,service_role;

-- Samma rollprövning för knappen som för sparandet. En superadmin kan ha
-- sin behörighet i admin_users även om användarens rollista är tom.
CREATE FUNCTION public.gridex_admin_agent_activation_actor_v1(p_actor_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS TRUE
$$;
REVOKE ALL ON FUNCTION public.gridex_admin_agent_activation_actor_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_agent_activation_actor_v1(uuid) TO service_role;

DO $migration$
DECLARE
  guard regprocedure := 'public.gridex_guard_agent_mandate_v1()'::regprocedure;
  change regprocedure := 'public.gridex_admin_set_ediel_transport_agent_status_v1(uuid,uuid,boolean,text,uuid)'::regprocedure;
  body text;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=guard)
       IS DISTINCT FROM '80b10aeedb274f22796a08f7c6accbebb14166a65ae3e01619b1910131f97ba2'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=change)
       IS DISTINCT FROM 'c2651406495cb44fb39202a10b6809b03c9cdc17fb03f86a1e5059cd0a4f047d' THEN
    RAISE EXCEPTION 'agent_activation_unexpected_predecessor';
  END IF;

  -- Bevara områden, aktör, överlapp, varsel, bolagets och ombudets bevis,
  -- rollkontroller och Svk-beslut. Bara det tillfälliga stoppet ersätts.
  body := pg_get_functiondef(guard);
  EXECUTE replace(body,$old$    -- Tas bort först efter samordnad leverans av 2.2.
    RAISE EXCEPTION 'agent_shared_ack_pending';$old$,$new$    DELETE FROM gridex_ediel_readiness.agent_activation_intents
      WHERE transaction_id=pg_current_xact_id() AND company_id=NEW.company_id
        AND relation_id=NEW.id AND actor_user_id=NEW.agreement_updated_by;
    IF NOT FOUND THEN RAISE EXCEPTION 'agent_activation_requires_rpc' USING ERRCODE='42501'; END IF;
    IF NEW.valid_from IS NULL OR NEW.valid_from>clock_timestamp() THEN RAISE EXCEPTION 'agent_mandate_not_started'; END IF;
    IF NEW.valid_to<=clock_timestamp() THEN RAISE EXCEPTION 'agent_mandate_ended'; END IF;
    IF coalesce(NEW.svk_approval_reference,'') !~ '[^[:space:]]' OR NEW.svk_approved_on IS NULL
      OR NEW.edi_agreement_reference !~ '[^[:space:]]' OR NEW.processing_reference !~ '[^[:space:]]'
      OR NEW.mandate_functions !~ '[^[:space:]]' THEN RAISE EXCEPTION 'agent_mandate_incomplete'; END IF;$new$);

  -- Före befintlig statuskontroll och därefter under befintliga lås.
  -- Kravet på ett nytt aktörstest ligger kvar i samma anrop.
  body := pg_get_functiondef(change);
  body := replace(body,'  PERFORM 1 FROM public.companies WHERE id=p_company_id FOR UPDATE;',
    $new$  IF p_enabled AND gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_activation_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_enabled AND p_reason !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'ediel_transport_agent_invalid_input' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.companies WHERE id=p_company_id FOR UPDATE;
  IF p_enabled AND NOT EXISTS (
    SELECT 1 FROM public.companies c WHERE c.id=p_company_id
      AND ((c.status='active' AND c.is_active) OR c.status='onboarding')
      AND c.is_paused IS FALSE AND c.suspended_at IS NULL AND c.archived_at IS NULL AND c.closed_at IS NULL
      AND c.lifecycle_status NOT IN ('suspended','closing','closed')
  ) THEN RAISE EXCEPTION 'agent_activation_company_unavailable' USING ERRCODE='42501'; END IF;$new$);
  EXECUTE replace(body,'  UPDATE public.tenant_counterparty_relations r',
    $new$  IF p_enabled THEN
    IF relation.valid_from>clock_timestamp() THEN RAISE EXCEPTION 'agent_mandate_not_started'; END IF;
    IF relation.valid_to<=clock_timestamp() THEN RAISE EXCEPTION 'agent_mandate_ended'; END IF;
    INSERT INTO gridex_ediel_readiness.agent_activation_intents(transaction_id,company_id,relation_id,actor_user_id)
      VALUES(pg_current_xact_id(),p_company_id,relation.id,p_actor_user_id);
  END IF;
  UPDATE public.tenant_counterparty_relations r$new$);
END
$migration$;
COMMIT;
