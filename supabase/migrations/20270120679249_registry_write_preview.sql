-- Privat underlag mellan förhandsvisning och beslut. En äldre filbekräftelse
-- räknas aldrig som ett godkännande av ändringarna. Endast en intern anropare
-- som har beräknat följdändringarna under registerlåsen får använda funktionen.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_registry_import.write_previews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 preview_id uuid NOT NULL REFERENCES gridex_registry_import.xml_previews(id),
 records_sha256 text NOT NULL CHECK(records_sha256 ~ '^[0-9a-f]{64}$'),
 effects jsonb NOT NULL CHECK(jsonb_typeof(effects)='array' AND effects<>'[]'::jsonb),
 binding_sha256 text NOT NULL UNIQUE CHECK(binding_sha256 ~ '^[0-9a-f]{64}$'),
 shown_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE gridex_registry_import.write_decisions (
 decision_id uuid PRIMARY KEY REFERENCES gridex_registry_import.xml_file_decisions(id),
 proposal_id uuid NOT NULL UNIQUE REFERENCES gridex_registry_import.write_previews(id),
 actor_user_id uuid NOT NULL,
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gridex_registry_import.write_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.write_previews FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.write_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.write_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_registry_import.write_previews,gridex_registry_import.write_decisions
 FROM PUBLIC,anon,authenticated,service_role;
DO $guard$
BEGIN
 IF EXISTS(SELECT FROM pg_publication_tables WHERE schemaname='gridex_registry_import'
    AND tablename IN('write_previews','write_decisions')) THEN
  RAISE EXCEPTION 'ediel_registry_preview_private_storage_required';
 END IF;
END $guard$;
CREATE TRIGGER write_previews_immutable BEFORE UPDATE OR DELETE ON gridex_registry_import.write_previews
 FOR EACH ROW EXECUTE FUNCTION gridex_registry_import.immutable_v1();
CREATE TRIGGER write_previews_no_truncate BEFORE TRUNCATE ON gridex_registry_import.write_previews
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_registry_import.immutable_v1();
CREATE TRIGGER write_decisions_immutable BEFORE UPDATE OR DELETE ON gridex_registry_import.write_decisions
 FOR EACH ROW EXECUTE FUNCTION gridex_registry_import.immutable_v1();
CREATE TRIGGER write_decisions_no_truncate BEFORE TRUNCATE ON gridex_registry_import.write_decisions
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_registry_import.immutable_v1();

-- preview lagrar enbart förslaget. confirm kräver just den visade summan
-- och ett uttryckligt klick. require används av publiceringen i en senare
-- transaktion och kan aldrig skapa ett beslut. Ingen av dem ändrar registret.
CREATE FUNCTION gridex_registry_import.write_preview_v1(
 p_actor uuid,p_preview uuid,p_recomputed_plan jsonb,p_records jsonb,p_effects jsonb,p_mode text,p_binding text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 v gridex_registry_import.xml_previews%ROWTYPE;
 w gridex_registry_import.write_previews%ROWTYPE;
 current_sha text; records_sha text; binding text; decision uuid;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF current_setting('transaction_isolation')<>'read committed' OR p_mode IS NULL
    OR p_mode NOT IN('preview','confirm','require')
    OR (p_mode='preview') IS DISTINCT FROM (p_binding IS NULL)
    OR jsonb_typeof(p_effects) IS DISTINCT FROM 'array' OR p_effects='[]'::jsonb
 THEN RAISE EXCEPTION 'ediel_registry_write_request_invalid'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(p_effects) ef WHERE jsonb_typeof(ef)<>'object' OR ef='{}'::jsonb)
 THEN RAISE EXCEPTION 'ediel_registry_write_effects_required'; END IF;
 current_sha:=public.ediel_registry_review_snapshot_v1(p_actor)->>'snapshotHash';
 SELECT * INTO v FROM gridex_registry_import.xml_previews WHERE id=p_preview AND actor_user_id=p_actor;
 IF NOT FOUND OR p_recomputed_plan IS DISTINCT FROM v.review_plan OR current_sha IS DISTINCT FROM v.snapshot_sha256 OR v.received_at>clock_timestamp()
    OR v.generated_at<timestamptz '2026-12-27 15:52:55+00'
    OR v.plan_sha256 IS DISTINCT FROM encode(sha256(convert_to(v.review_plan::text,'UTF8')),'hex')
    OR v.source_sha256 IS DISTINCT FROM encode(sha256(v.source_bytes),'hex')
    OR EXISTS(SELECT FROM gridex_registry_import.xml_previews n
       WHERE n.generated_at>v.generated_at OR (n.generated_at=v.generated_at AND n.source_sha256<>v.source_sha256)
          OR (n.source_sha256=v.source_sha256 AND n.received_at>=v.received_at
             AND (n.snapshot_sha256<>v.snapshot_sha256 OR n.plan_sha256<>v.plan_sha256)))
    OR EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.created_at>=v.received_at OR b.source_sha256=v.source_sha256)
 THEN RAISE EXCEPTION 'ediel_registry_write_preview_changed'; END IF;

 records_sha:=encode(sha256(convert_to(p_records::text,'UTF8')),'hex');
 binding:=encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',p_actor,v.id,
    v.source_sha256,v.snapshot_sha256,v.plan_sha256,records_sha,p_effects)::text,'UTF8')),'hex');
 IF p_mode='preview' THEN
  PERFORM gridex_registry_import.require_write_binding_v1(v.source_bytes,v.review_plan->'publication',p_records,records_sha);
  INSERT INTO gridex_registry_import.write_previews(preview_id,records_sha256,effects,binding_sha256)
    VALUES(p_preview,records_sha,p_effects,binding) ON CONFLICT(binding_sha256) DO NOTHING;
 ELSIF p_binding IS DISTINCT FROM binding THEN
  RAISE EXCEPTION 'ediel_registry_write_binding_changed';
 END IF;
 SELECT * INTO w FROM gridex_registry_import.write_previews
  WHERE preview_id=v.id AND binding_sha256=binding AND records_sha256=records_sha AND effects=p_effects;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_write_preview_required'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF p_mode<>'preview' THEN
  PERFORM gridex_registry_import.require_write_binding_v1(v.source_bytes,v.review_plan->'publication',p_records,w.records_sha256);
  IF w.shown_at>transaction_timestamp() OR EXISTS(
    SELECT FROM gridex_registry_import.write_previews z
     WHERE z.id=w.id AND z.xmin=pg_current_xact_id()::xid)
  THEN RAISE EXCEPTION 'ediel_registry_committed_preview_required'; END IF;
  IF p_mode='confirm' THEN
   -- Samma knapptryckning kan även registrera filbeslutet. Befintligt
   -- filbeslut kan bara återanvändas av samma användare för samma arkiv.
   decision:=(public.ediel_approve_registry_preview_v1(p_actor,v.id,v.source_sha256,
      v.snapshot_sha256,v.plan_sha256,p_recomputed_plan)->>'decisionId')::uuid;
   INSERT INTO gridex_registry_import.write_decisions(decision_id,proposal_id,actor_user_id)
     VALUES(decision,w.id,p_actor) ON CONFLICT(decision_id) DO NOTHING;
  END IF;
  SELECT d.id INTO decision FROM gridex_registry_import.write_decisions a
   JOIN gridex_registry_import.xml_file_decisions d ON d.id=a.decision_id
   WHERE a.proposal_id=w.id AND d.preview_id=v.id AND d.actor_user_id=p_actor AND a.actor_user_id=p_actor
    AND d.source_sha256=v.source_sha256 AND d.plan_sha256=v.plan_sha256 AND d.snapshot_sha256=v.snapshot_sha256
    AND d.generated_at=v.generated_at AND d.approved_at>=v.received_at
    AND a.confirmed_at>=greatest(w.shown_at,d.approved_at)
    AND (p_mode='confirm' OR (a.confirmed_at<=transaction_timestamp() AND a.xmin<>pg_current_xact_id()::xid));
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_write_confirmation_required'; END IF;
 END IF;
 RETURN jsonb_build_object('bindingSha256',binding,'recordsSha256',w.records_sha256,
    'decisionId',decision,'previewId',v.id,'published',false);
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.write_preview_v1(uuid,uuid,jsonb,jsonb,jsonb,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
