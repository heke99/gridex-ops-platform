-- Private isolated test. Install with scope.sql, the reviewed reader and guarded writer in ONE transaction only.
CREATE TABLE gridex_ediel_readiness.split_profile_write_v1 (
  operation xid8 NOT NULL,
  profile uuid NOT NULL,
  expected jsonb NOT NULL,
  PRIMARY KEY(operation,profile)
);
ALTER TABLE gridex_ediel_readiness.split_profile_write_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_readiness.split_profile_write_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_ediel_readiness.split_profile_write_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_ediel_readiness.enforce_split_profile_v1() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $guard$
DECLARE
 witness jsonb;
BEGIN
 IF TG_RELID<>'public.ediel_route_profiles'::regclass THEN
  RAISE EXCEPTION 'split_profile_unexpected_table' USING ERRCODE='42501';
 END IF;
 IF TG_OP='INSERT' THEN
  IF NOT NEW.metadata ?| ARRAY['siblingZ01','siblingDGI'] THEN RETURN NULL; END IF;
  DELETE FROM gridex_ediel_readiness.split_profile_write_v1 w
   WHERE w.operation=pg_current_xact_id() AND w.profile=NEW.id RETURNING w.expected INTO witness;
  IF FOUND AND to_jsonb(NEW) @> witness AND NEW.metadata=witness->'metadata' THEN RETURN NULL; END IF;
 ELSE
  IF NOT (OLD.metadata ?| ARRAY['siblingZ01','siblingDGI'] OR NEW.metadata ?| ARRAY['siblingZ01','siblingDGI']) THEN RETURN NULL; END IF;
  -- Spärr, återkallelse, förnyelse och normala driftuppgifter ska fortfarande kunna ändras.
  IF ROW(NEW.id,NEW.company_id,NEW.communication_route_id,NEW.actor_setting_id,NEW.environment,
     NEW.message_family,NEW.message_code,NEW.application_reference,NEW.sender_ediel_id,NEW.receiver_ediel_id,
     NEW.metadata->'siblingZ01',NEW.metadata->'siblingDGI',NEW.metadata->'platform_actor_route_id',
     NEW.metadata->'platform_market_actor_id',NEW.metadata->'sender_settings_id')
   IS NOT DISTINCT FROM
    ROW(OLD.id,OLD.company_id,OLD.communication_route_id,OLD.actor_setting_id,OLD.environment,
     OLD.message_family,OLD.message_code,OLD.application_reference,OLD.sender_ediel_id,OLD.receiver_ediel_id,
     OLD.metadata->'siblingZ01',OLD.metadata->'siblingDGI',OLD.metadata->'platform_actor_route_id',
     OLD.metadata->'platform_market_actor_id',OLD.metadata->'sender_settings_id') THEN RETURN NULL; END IF;
 END IF;
 RAISE EXCEPTION 'split_profile_writer_required' USING ERRCODE='23514',CONSTRAINT='split_profile_writer_required';
END $guard$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.enforce_split_profile_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER gridex_split_profile_writer_required
 AFTER INSERT OR UPDATE ON public.ediel_route_profiles
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.enforce_split_profile_v1();
