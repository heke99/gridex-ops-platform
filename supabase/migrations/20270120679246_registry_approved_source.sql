-- Ett nytt granskat elunderlag ersätter föregående urval i sin helhet.
-- Endast ett ytterligare stopp för affärsflöden. Det ger ingen ny sändrätt,
-- omfattar inte mottagning eller föreskrivna svar och rör inte historiken.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_registry_import.electricity_sources (
  plan_id uuid PRIMARY KEY REFERENCES gridex_registry_import.publication_plans(id),
  file_time timestamptz NOT NULL UNIQUE,
  installed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  installed_by uuid NOT NULL,
  CHECK(isfinite(file_time) AND isfinite(installed_at) AND file_time<=installed_at)
);
ALTER TABLE gridex_registry_import.electricity_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.electricity_sources FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_registry_import.electricity_sources FROM PUBLIC,anon,authenticated,service_role;
DO $guard$
BEGIN
 IF EXISTS(SELECT FROM pg_publication_tables WHERE schemaname='gridex_registry_import'
    AND tablename='electricity_sources') THEN
  RAISE EXCEPTION 'ediel_registry_preview_private_storage_required';
 END IF;
END $guard$;
CREATE TRIGGER electricity_source_immutable BEFORE UPDATE OR DELETE ON gridex_registry_import.electricity_sources
 FOR EACH ROW EXECUTE FUNCTION gridex_registry_import.immutable_v1();
CREATE TRIGGER electricity_source_no_truncate BEFORE TRUNCATE ON gridex_registry_import.electricity_sources
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_registry_import.immutable_v1();

-- Anropas bara internt av tillämpningen i samma transaktion som övriga
-- ändringar. En visad eller godkänd förhandsgranskning aktiverar inget.
CREATE FUNCTION gridex_registry_import.install_electricity_source_v1(
 p_actor uuid,p_decision uuid,p_recomputed jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 pid uuid; stamp timestamptz; prev gridex_registry_import.electricity_sources%ROWTYPE;
BEGIN
 -- Hämta ordinarie import- och registerlås, och kontrollera om behörighet,
 -- källfil, nyare förhandsgranskning, registerbild eller delplan har ändrats.
 pid:=gridex_registry_import.record_publication_plan_v1(p_actor,p_decision,p_recomputed);
 SELECT d.generated_at INTO STRICT stamp
 FROM gridex_registry_import.xml_file_decisions d
 JOIN gridex_registry_import.publication_plans p ON p.decision_id=d.id
 WHERE d.id=p_decision AND d.actor_user_id=p_actor AND p.id=pid;
 LOCK TABLE gridex_registry_import.electricity_sources IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO prev FROM gridex_registry_import.electricity_sources ORDER BY file_time DESC LIMIT 1;
 IF FOUND THEN
   IF prev.plan_id=pid AND prev.installed_by=p_actor AND prev.file_time=stamp THEN RETURN pid; END IF;
   IF prev.file_time>=stamp THEN RAISE EXCEPTION 'ediel_registry_source_not_newer'; END IF;
 END IF;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(p_recomputed->'entries') e
    WHERE e->>'role'='grid_owner' AND e->>'status'='candidate')
   OR NOT EXISTS(SELECT FROM jsonb_array_elements(p_recomputed->'routes') r
    WHERE r->>'family'='PRODAT' AND r->>'status'='candidate')
 THEN RAISE EXCEPTION 'ediel_registry_no_owner_routes'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 INSERT INTO gridex_registry_import.electricity_sources(plan_id,file_time,installed_by)
 VALUES(pid,stamp,p_actor);
 RETURN pid;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.install_electricity_source_v1(uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Sök först fram den senaste HELA versionen. Att söka per mottagare i
-- historiken skulle tyst återuppliva en aktör som försvunnit ur filen.
-- Kontrollsumman räknas av servern från den verkliga, fullständiga vägen.
CREATE FUNCTION gridex_registry_import.electricity_source_hold_v1(
 p_plan uuid,p_receiver text,p_role text,p_family text,p_route_sha256 text
) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_plan uuid; plan jsonb; entry jsonb; route jsonb;
BEGIN
 SELECT s.plan_id INTO current_plan FROM gridex_registry_import.electricity_sources s
 ORDER BY s.file_time DESC LIMIT 1;
 IF current_plan IS NULL THEN RETURN 'source_unavailable'; END IF;
 IF p_plan IS DISTINCT FROM current_plan THEN RETURN 'source_changed'; END IF;
 IF (p_receiver ~ '^[0-9]{5}$' AND p_receiver NOT IN ('91100','91109','91999','65999')
     AND p_role IN ('grid_owner','electricity_supplier','balance_responsible')) IS NOT TRUE
 THEN RETURN 'invalid_party'; END IF;
 SELECT p.publication INTO plan FROM gridex_registry_import.publication_plans p WHERE p.id=current_plan;
 SELECT value INTO entry FROM jsonb_array_elements(plan->'entries')
 WHERE value->>'edielId'=p_receiver AND value->>'role'=p_role;
 IF entry IS NULL THEN RETURN 'entry_missing'; END IF;
 IF entry->>'status' IS DISTINCT FROM 'candidate' THEN RETURN coalesce(entry->'reasons'->>0,'entry_held'); END IF;
 IF p_role<>'grid_owner' THEN
   IF p_family IS NOT NULL OR p_route_sha256 IS NOT NULL THEN RETURN 'unexpected_route'; END IF;
   RETURN NULL;
 END IF;
 IF (p_family IN ('PRODAT','UTILTS') AND p_route_sha256 ~ '^[a-f0-9]{64}$') IS NOT TRUE THEN RETURN 'route_required'; END IF;
 SELECT value INTO route FROM jsonb_array_elements(plan->'routes')
 WHERE value->>'edielId'=p_receiver AND value->>'family'=p_family;
 IF route IS NULL THEN RETURN 'missing_route'; END IF;
 IF route->>'status' IS DISTINCT FROM 'candidate' THEN RETURN coalesce(route->>'reason','route_held'); END IF;
 IF route->>'routeSha256' IS DISTINCT FROM p_route_sha256 THEN RETURN 'route_changed'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.electricity_source_hold_v1(uuid,text,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
