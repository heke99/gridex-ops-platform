-- SIM-28 steg 1: mottagning av PRODAT tog validation_assessments före kvittenserna och mätserierna.
-- Sparandet av UTILTS (gridex_utilts_binding.lock_storage_graph_v1) tar dem i motsatt ordning, så stegen kunde låsa varandra.
-- PRODAT tar nu samma tabeller, i samma låsläge som förut, men i UTILTS-stegets ordning och före sina egna skrivlås.
-- Inga lås tas bort och inget annat i funktionerna ändras.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $order$
DECLARE v record; body text;
 old_text constant text:=$old$ PERFORM gridex_received_sources.lock_prodat_execution_actor_graph_v1();
$old$;
 new_text constant text:=$new$ PERFORM gridex_received_sources.lock_prodat_execution_actor_graph_v1();
 -- Samma tabeller och ordning som gridex_utilts_binding.lock_storage_graph_v1. validation_assessments kommer sist,
 -- direkt i skrivläge, så att två PRODAT inte låser varandra genom att höja ett delat lås.
 LOCK TABLE public.user_permission_overrides,public.tenant_actor_identifiers,public.tenant_actor_roles,public.tenant_ediel_profiles,
  public.tenant_counterparty_relations,public.platform_actor_identifiers,public.ediel_service_assignments,public.ediel_service_evidence,
  public.ediel_data_access_grants,public.ediel_assignment_permission_links,public.metering_permissions,public.metering_permission_sites,
  public.ediel_ack_transaction_results,public.meter_reading_series,gridex_utilts_binding.receipts,gridex_utilts_binding.contracts,
  gridex_service_administration.scope_versions,gridex_received_sources.permission_transitions IN SHARE MODE;
$new$;
BEGIN
 FOR v IN SELECT * FROM (VALUES
  ('gridex_received_sources.append_prodat_validation_v5(uuid,text,uuid,text,text,text,text,text,text)','78daac31e6b0e8aa75498108885b408f'),
  ('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)','6a76aac39e0b445aef1ad02ab08bd9d4')
 ) x(own,predecessor) LOOP
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=v.own::regprocedure) IS DISTINCT FROM v.predecessor THEN RAISE EXCEPTION 'prodat_lock_order_predecessor_changed:%',v.own; END IF;
  body:=pg_get_functiondef(v.own::regprocedure);
  IF length(body)-length(replace(body,old_text,''))<>length(old_text) THEN RAISE EXCEPTION 'prodat_lock_order_text_missing:%',v.own; END IF;
  EXECUTE replace(body,old_text,new_text);
 END LOOP;
END $order$;
COMMIT;
