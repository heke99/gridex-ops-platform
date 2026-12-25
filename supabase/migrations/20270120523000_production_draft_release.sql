-- r4456: 3.13, PM.02. Ett annullerat Z09D som aldrig har lämnat systemet släpper sin reservation i samma transaktion.
-- Ett startutkast tar bort perioden och ett slututkast öppnar den igen. Händelsen kan då få ett nytt utkast.
-- Är meddelandet sänt eller utfallet osäkert ligger reservationen kvar. Inget meddelande skapas eller skickas här.
DO $$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_received_sources.production_contract_origin_guard_v1()'::regprocedure)
  IS DISTINCT FROM '94d381369368abb908c52ad52ac97cb8cf3ae3ad8a18c917d2ec38806a1da2f4'
 THEN RAISE EXCEPTION 'production_contract_release_prerequisite_changed' USING ERRCODE='55000'; END IF;
END $$;

-- Loggen är också beviset för att en reservation får tas bort. Den ändras och raderas aldrig.
CREATE TABLE gridex_received_sources.production_contract_releases (
 message_id uuid PRIMARY KEY REFERENCES public.ediel_messages(id),
 event_id uuid NOT NULL REFERENCES gridex_received_sources.production_contract_events(id),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 environment text NOT NULL,
 intent_id uuid NOT NULL UNIQUE REFERENCES public.ediel_message_intents(id),
 outbound_request_id uuid NOT NULL,
 reserved_by uuid NOT NULL, reserved_at timestamptz NOT NULL, payload_hash text NOT NULL,
 start_event_id uuid NOT NULL, period_start_at timestamptz NOT NULL, period_end_at timestamptz,
 released_by uuid, released_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX production_contract_releases_event ON gridex_received_sources.production_contract_releases(company_id,event_id);
ALTER TABLE gridex_received_sources.production_contract_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_received_sources.production_contract_releases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_received_sources.production_contract_releases FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER production_contract_releases_immutable BEFORE UPDATE OR DELETE ON gridex_received_sources.production_contract_releases
 FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();
CREATE TRIGGER production_contract_releases_no_truncate BEFORE TRUNCATE ON gridex_received_sources.production_contract_releases
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();

-- Reservationen är fortfarande oföränderlig. Bara en rad som redan är loggad som släppt får tas bort.
CREATE OR REPLACE FUNCTION gridex_received_sources.production_contract_origin_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT FROM gridex_received_sources.production_contract_releases r WHERE (r.message_id,r.event_id,r.company_id,r.intent_id,r.payload_hash)
   =(OLD.message_id,OLD.event_id,OLD.company_id,OLD.intent_id,OLD.payload_hash)) THEN RETURN OLD;END IF;
  RAISE EXCEPTION 'production_contract_origin_immutable';
 END IF;
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'production_contract_origin_immutable';END IF;
 IF (to_jsonb(NEW)-ARRAY['message_id','payload_hash']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['message_id','payload_hash'])
 OR OLD.message_id IS NOT NULL OR NEW.message_id IS NULL OR NEW.payload_hash IS NULL THEN RAISE EXCEPTION 'production_contract_origin_immutable';END IF;
 RETURN NEW;
END $$;

-- Ett försök som började före annulleringen får inte reservera om med det kasserade utkastets avsikt.
CREATE FUNCTION gridex_received_sources.production_contract_discarded_intent_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF EXISTS(SELECT FROM gridex_received_sources.production_contract_releases r WHERE r.intent_id=NEW.intent_id)
 THEN RAISE EXCEPTION 'production_contract_draft_discarded' USING ERRCODE='55000';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_received_sources.production_contract_discarded_intent_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER production_contract_discarded_intent BEFORE INSERT ON gridex_received_sources.production_contract_origins
 FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.production_contract_discarded_intent_v1();

CREATE FUNCTION gridex_received_sources.release_cancelled_production_draft_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE o gridex_received_sources.production_contract_origins%rowtype;e gridex_received_sources.production_contract_events%rowtype;
 p gridex_received_sources.production_contract_periods%rowtype;
BEGIN
 SELECT * INTO o FROM gridex_received_sources.production_contract_origins WHERE message_id=NEW.id AND company_id=NEW.company_id;
 IF NOT FOUND THEN RETURN NULL;END IF;
 -- Sändningen låser meddelandet före avtalet, och det gör annulleringen också. En ny reservation låser i ordningen
 -- händelse, mätpunkt, period men läser startens meddelande efter händelsen. Därför väntar annulleringen aldrig här.
 SELECT * INTO e FROM gridex_received_sources.production_contract_events WHERE id=o.event_id AND company_id=NEW.company_id FOR UPDATE NOWAIT;
 IF e.id IS NULL OR e.environment IS DISTINCT FROM NEW.environment THEN RAISE EXCEPTION 'production_contract_release_scope_mismatch';END IF;
 PERFORM mp.id FROM public.metering_points mp WHERE mp.id=e.metering_point_id AND mp.company_id=e.company_id FOR UPDATE NOWAIT;
 IF OLD.status IN ('provider_accepted','sent','delivered','acknowledged','validated','delivery_uncertain','dispatching') OR OLD.message_sent_at IS NOT NULL
  OR gridex_service_permission.message_may_have_left_v1(NEW.company_id,NEW.id)
  OR gridex_ediel_transport.uncertain_delivery_at_v1(NEW.company_id,NEW.id) IS NOT NULL THEN RETURN NULL;END IF;
 SELECT * INTO p FROM gridex_received_sources.production_contract_periods
  WHERE start_event_id=CASE WHEN e.event_kind='signed' THEN e.id ELSE e.start_event_id END AND company_id=e.company_id AND environment=e.environment FOR UPDATE NOWAIT;
 IF p.start_event_id IS NULL OR (e.event_kind='ceased' AND p.end_event_id IS DISTINCT FROM e.id) THEN RAISE EXCEPTION 'production_contract_release_scope_mismatch';END IF;
 IF e.event_kind='signed' AND p.end_event_id IS NOT NULL THEN
  RAISE EXCEPTION 'production_contract_end_depends_on_start' USING ERRCODE='23514';END IF;
 IF e.event_kind='ceased' AND EXISTS(SELECT FROM gridex_received_sources.production_contract_periods later WHERE later.company_id=e.company_id
  AND later.environment=e.environment AND later.metering_point_id=e.metering_point_id AND later.start_at>=p.end_at) THEN
  RAISE EXCEPTION 'production_contract_later_start_depends_on_end' USING ERRCODE='23514';END IF;
 INSERT INTO gridex_received_sources.production_contract_releases(message_id,event_id,company_id,environment,intent_id,outbound_request_id,reserved_by,reserved_at,payload_hash,
  start_event_id,period_start_at,period_end_at,released_by)
 VALUES(NEW.id,e.id,e.company_id,e.environment,o.intent_id,o.outbound_request_id,o.actor_user_id,o.reserved_at,o.payload_hash,p.start_event_id,p.start_at,p.end_at,NEW.updated_by);
 IF e.event_kind='signed' THEN DELETE FROM gridex_received_sources.production_contract_periods WHERE start_event_id=p.start_event_id AND company_id=e.company_id;
 ELSE UPDATE gridex_received_sources.production_contract_periods SET end_at=NULL,end_event_id=NULL WHERE start_event_id=p.start_event_id AND company_id=e.company_id;END IF;
 DELETE FROM gridex_received_sources.production_contract_origins WHERE event_id=e.id AND message_id=NEW.id AND company_id=e.company_id;
 -- Händelsens nyckel blir ledig, så att nästa utkast får en egen avsikt. Den gamla avsikten finns kvar.
 UPDATE public.ediel_message_intents SET idempotency_key=idempotency_key||':discarded:'||NEW.id::text,updated_by=NEW.updated_by
  WHERE id=o.intent_id AND company_id=e.company_id AND environment=e.environment;
 UPDATE public.outbound_requests SET status='cancelled',failure_reason=coalesce(NEW.failure_reason,failure_reason),updated_by=NEW.updated_by,updated_at=clock_timestamp()
  WHERE id=o.outbound_request_id AND company_id=e.company_id AND status IN ('queued','prepared','waiting_attention','failed');
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_received_sources.release_cancelled_production_draft_v1() FROM PUBLIC, anon, authenticated, service_role;
-- Namnet gör att utkorgen stängs före släppet.
CREATE TRIGGER cancel_prodat_release_production AFTER UPDATE OF status ON public.ediel_messages
FOR EACH ROW WHEN (OLD.direction='outbound' AND OLD.message_family='PRODAT' AND OLD.message_code='Z09'
 AND OLD.status IS DISTINCT FROM 'cancelled' AND NEW.status='cancelled')
EXECUTE FUNCTION gridex_received_sources.release_cancelled_production_draft_v1();
