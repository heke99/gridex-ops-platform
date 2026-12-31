-- ID-03, AT-12, D7: ett ombud står i UNB och den juridiska avsändaren i NAD+FR. Relationen ska vara
-- en uttrycklig, giltig registerpost. Utan den ger ett mottaget PRODAT ingen effekt.
-- Underlaget är aktörsregistrets verifierade PRODAT-väg: party_id är den juridiska parten och
-- interchange_party_id är den som sänder i UNB. En väg för en annan familj eller miljö räknas inte.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_received_sources.prodat_sender_transport_v1(p_environment text, p_raw text, p_received_at timestamptz) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE wire jsonb:=gridex_ack_authority.wire_v1(p_raw);transport text;legal text;own_day date:=(p_received_at AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
 transport:=nullif(btrim(wire#>>'{sender,0}'),'');legal:=nullif(btrim(wire->>'legalSender'),'');
 IF wire->>'family' IS DISTINCT FROM 'PRODAT' OR transport IS NULL OR legal IS NULL OR own_day IS NULL THEN RETURN 'unreadable';END IF;
 IF transport=legal THEN RETURN 'own';END IF;
 IF EXISTS(SELECT FROM public.platform_actor_routes r WHERE upper(r.message_family)='PRODAT' AND r.environment=p_environment
   AND r.party_id=legal AND r.interchange_party_id=transport AND r.is_verified AND r.status='active'
   AND (r.registry_market IS NULL OR r.registry_market='EL')
   AND (nullif(btrim(r.application_reference),'') IS NULL OR r.application_reference=wire->>'app')
   AND (r.valid_from IS NULL OR r.valid_from<=own_day) AND (r.valid_to IS NULL OR r.valid_to>=own_day)) THEN RETURN 'registered';END IF;
 RETURN 'missing';
END $$;
REVOKE ALL ON FUNCTION gridex_received_sources.prodat_sender_transport_v1(text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Svaret bedöms i lib/ediel/prodat/receivedSenderTransport.ts mot samma registerpost. Här spärras effekten.
-- Kravet prövas precis före första effekten. En redan bokförd effekt läses som förut.
DO $guard$
DECLARE own regprocedure;body text;anchor text;grants aclitem[];settings text[];
BEGIN
 FOREACH own IN ARRAY ARRAY[
  'gridex_received_sources.normal_switch_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)',
  'gridex_received_sources.normal_switch_scope_effect_read_v1(uuid,uuid,uuid,jsonb,uuid[],uuid,jsonb,integer)',
  'gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)',
  'gridex_received_sources.other_supply_scope_effect_read_v1(uuid,uuid,uuid,jsonb,uuid[],uuid,jsonb,integer)']::regprocedure[] LOOP
  body:=pg_get_functiondef(own);
  SELECT proacl,proconfig INTO grants,settings FROM pg_proc WHERE oid=own;
  anchor:=CASE WHEN own::text LIKE '%normal_switch%' THEN ' basis:=gridex_ediel_inbound_context.require_v1(m.company_id,m.id);'
   ELSE ' -- Only a first Z05/C restoration requires today''s actual sender registry.' END;
  IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'prodat_sender_transport_anchor:%',own;END IF;
  EXECUTE replace(body,anchor,' IF gridex_received_sources.prodat_sender_transport_v1(m.environment,m.raw_payload,coalesce(m.message_received_at,m.created_at)) NOT IN(''own'',''registered'') THEN RETURN jsonb_build_object(''applied'',false,''reason'',''sender_transport_mandate_required'');END IF;
'||anchor);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=own AND p.proacl IS NOT DISTINCT FROM grants AND p.proconfig IS NOT DISTINCT FROM settings AND p.prosecdef) THEN RAISE EXCEPTION 'prodat_sender_transport_rights:%',own;END IF;
 END LOOP;
END $guard$;
COMMIT;
