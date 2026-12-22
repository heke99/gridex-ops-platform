-- S-lägets lagring följer befintliga gallringsregler (säkerhetsgranskning av delivery2).
--
-- 1. Energidelningsärenden: gridex_purge_energy_sharing_cases_v1 (20261208700000) gallrar avslutade
--    och avvisade ärenden efter retain_until (36 månader efter avslut) utan legal_hold. S-posterna
--    (ediel_energy_sharing_s_requests) har ON DELETE RESTRICT mot ärendet, så ett gallringsbart ärende
--    med en S-post fick hela gallringen att fallera. Nu tas de gallrade ärendenas S-händelser,
--    S-relationer och S-poster bort först, i samma transaktion, med samma urval (samma ärenden, samma
--    retain_until och legal_hold) och samma revisionsspår (audit_logs, samma retention-metadata).
--    Ärenden som fortfarande ska bevaras behåller sina S-rader.
-- 2. Mottagna S-transaktioner (ediel_energy_sharing_s_inbound, 20261222100500) är en kopia av ett
--    mottaget meddelandes innehåll. Repot gallrar mottaget innehåll genom ett granskat
--    lagringsbeslut (gridex_ediel_retention, klass received_ediel_message_content), som skriver en
--    gravsten (blob_tombstones) och tömmer meddelandets innehåll. Kopian följer samma beslut: när
--    gravstenen skrivs tas meddelandets S-rader bort och S-händelsernas fältkopia för samma källa
--    töms, i samma transaktion och med revisionsspår. Ingen egen tidsgräns uppfinns.
-- 20261222100000–20261222100500 är tillämpade och skrivs aldrig om; filen är idempotent.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_purge_energy_sharing_cases_v1(p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_ids uuid[];
  v_requests uuid[];
  v_relations uuid[];
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL OR (NOT p_dry_run AND p_actor_user_id IS NULL) THEN
    RAISE EXCEPTION 'energy_sharing_retention_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO v_ids FROM public.energy_sharing_cases c
  WHERE c.company_id = p_company_id AND c.status IN ('avvisad', 'avslutad')
    AND c.retain_until < now() AND NOT c.legal_hold;
  IF p_dry_run OR cardinality(v_ids) = 0 THEN
    RETURN jsonb_build_object('mode', CASE WHEN p_dry_run THEN 'dry_run' ELSE 'execute' END, 'due', cardinality(v_ids), 'deleted', 0);
  END IF;
  -- Ärendena låses först (samma ordning som S-lägets kommandon: ärende → poster).
  PERFORM 1 FROM public.energy_sharing_cases c WHERE c.company_id = p_company_id AND c.id = ANY (v_ids) ORDER BY c.id FOR UPDATE;
  SELECT coalesce(array_agg(r.id ORDER BY r.id), '{}') INTO v_requests FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.case_id = ANY (v_ids);
  SELECT coalesce(array_agg(x.id ORDER BY x.id), '{}') INTO v_relations FROM public.ediel_energy_sharing_s_relations x
    WHERE x.company_id = p_company_id AND x.request_id = ANY (v_requests);
  DELETE FROM public.ediel_energy_sharing_s_events e
    WHERE e.company_id = p_company_id AND (e.request_id = ANY (v_requests) OR e.relation_id = ANY (v_relations));
  DELETE FROM public.ediel_energy_sharing_s_relations x WHERE x.company_id = p_company_id AND x.id = ANY (v_relations);
  DELETE FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.id = ANY (v_requests);
  DELETE FROM public.energy_sharing_cases WHERE company_id = p_company_id AND id = ANY (v_ids);
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  SELECT p_company_id, p_actor_user_id, 'energy_sharing_case', id::text, 'energy_sharing.purged', NULL,
    jsonb_build_object('finding', 'V2-ED-DDQ', 'retention', '36_months_after_close')
  FROM unnest(v_ids) AS id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  SELECT p_company_id, p_actor_user_id, 'ediel_energy_sharing_s_request', id::text, 'energy_sharing.purged', NULL,
    jsonb_build_object('finding', 'V2-ED-DDQ', 'retention', '36_months_after_close', 'with', 'energy_sharing_case')
  FROM unnest(v_requests) AS id;
  RETURN jsonb_build_object('mode', 'execute', 'due', cardinality(v_ids), 'deleted', cardinality(v_ids),
    'sRequests', cardinality(v_requests), 'sRelations', cardinality(v_relations));
END
$$;
REVOKE ALL ON FUNCTION public.gridex_purge_energy_sharing_cases_v1(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_energy_sharing_cases_v1(uuid, uuid, boolean) TO service_role;

-- Mottaget innehåll gallras genom lagringsbeslutet; S-kopian följer i samma transaktion.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_inbound_purge_on_tombstone_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_ids uuid[];
BEGIN
  IF NEW.retention_class IS DISTINCT FROM 'received_ediel_message_content' THEN RETURN NEW; END IF;
  SELECT coalesce(array_agg(i.id ORDER BY i.id), '{}') INTO v_ids FROM public.ediel_energy_sharing_s_inbound i
    WHERE i.company_id = NEW.company_id AND i.ediel_message_id = NEW.message_id;
  UPDATE public.ediel_energy_sharing_s_events e SET fields = NULL
    WHERE e.company_id = NEW.company_id AND e.fields IS NOT NULL
      AND pg_catalog.split_part(e.source_reference, ':', 1) = 'inbound'
      AND pg_catalog.split_part(e.source_reference, ':', 2) = NEW.message_id::text;
  IF cardinality(v_ids) = 0 THEN RETURN NEW; END IF;
  DELETE FROM public.ediel_energy_sharing_s_inbound i WHERE i.company_id = NEW.company_id AND i.id = ANY (v_ids);
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  SELECT NEW.company_id, NEW.actor_user_id, 'ediel_energy_sharing_s_inbound', id::text, 'energy_sharing.s_inbound.purged', NULL,
    jsonb_build_object('retentionClass', NEW.retention_class, 'decisionId', NEW.decision_id, 'messageId', NEW.message_id)
  FROM pg_catalog.unnest(v_ids) AS id;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_inbound_purge_on_tombstone_v1() FROM PUBLIC, anon, authenticated;

-- Tabellen ägs av retentionsrollen, så triggern skapas som den (samma väg som
-- 20261124015100). Rollen har rätten att köra funktionen bara medan triggern skapas.
DO $tombstone_trigger$
DECLARE
  migration_role constant name := current_user;
BEGIN
  GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_inbound_purge_on_tombstone_v1() TO gridex_ediel_retention_owner;
  SET LOCAL ROLE gridex_ediel_retention_owner;
  DROP TRIGGER IF EXISTS ediel_smode_inbound_purge_on_tombstone_v1 ON gridex_ediel_retention.blob_tombstones;
  CREATE TRIGGER ediel_smode_inbound_purge_on_tombstone_v1 AFTER INSERT ON gridex_ediel_retention.blob_tombstones
    FOR EACH ROW EXECUTE FUNCTION public.gridex_ediel_smode_inbound_purge_on_tombstone_v1();
  EXECUTE format('SET LOCAL ROLE %I', migration_role);
  REVOKE EXECUTE ON FUNCTION public.gridex_ediel_smode_inbound_purge_on_tombstone_v1() FROM gridex_ediel_retention_owner;
END
$tombstone_trigger$;
