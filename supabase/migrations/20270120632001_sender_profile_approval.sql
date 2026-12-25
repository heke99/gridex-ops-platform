-- 24.2a. Ett profilgodkännande hör till samma beslut som den första sändningen.
-- Ingen äldre rad ändras här. För dem krävs en ny prövning med Slutför godkännandet.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Äldre godkännande saknar koppling till bolagets beslut. Behåll funktionen
-- för ägaren men låt alla anrop från tjänsten gå via den ordinarie prövningen.
REVOKE EXECUTE ON FUNCTION public.gridex_approve_first_production_send(uuid,uuid,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;
DO $acl$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl
    WHERE p.oid='public.gridex_approve_first_production_send(uuid,uuid,uuid,text)'::regprocedure
      AND acl.privilege_type='EXECUTE' AND acl.grantee<>p.proowner
  ) THEN
    RAISE EXCEPTION 'legacy_send_approval_unexpected_grant' USING ERRCODE='55000';
  END IF;
END $acl$;

DO $check$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.canonical_approve_first_live_send(uuid,uuid,uuid,text)', '7efbddcd6da5e63de98342b6023485f6'),
    ('public.canonical_approve_first_live_send_v1_unchecked(uuid,uuid,uuid,text)', 'a274bf891c808fce8cde28637fe654ed'),
    ('public.ediel_production_activation_options_v1(uuid,uuid,text)', 'bb9f862fc7b4b2d8b6a97a320438c2dd'),
    ('public.ediel_activate_company_production_v1(text,uuid,uuid,bigint,uuid,uuid,uuid,text,text)', '4ce0c5d6fafc8b7098c63c9c2ef16a4e')
  ) AS known(routine,body) LOOP
    IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid=to_regprocedure(r.routine)) IS DISTINCT FROM r.body THEN
      RAISE EXCEPTION 'sender_profile_approval_predecessor_required:%',r.routine USING ERRCODE='55000';
    END IF;
  END LOOP;
END $check$;

-- Avsändaren ska vara den juridiska parten. Ombudets id i UNB räcker aldrig.
-- Båda roll- och id-kolumnerna måste stämma om båda finns.
CREATE FUNCTION gridex_ediel_readiness.sender_profiles_v1(p_company_id uuid, p_capabilities jsonb)
RETURNS TABLE(profile_id uuid, ediel_id text, actor_role text, family text, locked boolean, proof jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
  SELECT a.id, c.production_ediel_id, k->>'actorRole', k->>'messageFamily',
    a.production_send_lock_enabled AND NOT a.first_production_send_approved,
    jsonb_build_object('actorRole',k->>'actorRole','messageFamily',k->>'messageFamily',
      'evidenceReference',k->>'evidenceReference','approvedAt',k->>'approvedAt')
  FROM public.companies c
  JOIN public.ediel_actor_settings a ON a.company_id=c.id AND a.environment='production' AND a.is_active
  CROSS JOIN jsonb_array_elements(p_capabilities) k
  WHERE c.id=p_company_id AND c.status='active' AND nullif(btrim(c.production_ediel_id),'') IS NOT NULL
    AND a.actor_ediel_id=c.production_ediel_id AND coalesce(a.ediel_id,a.actor_ediel_id)=c.production_ediel_id
    AND (a.valid_from IS NULL OR a.valid_from<=current_date) AND (a.valid_to IS NULL OR a.valid_to>=current_date)
    AND gridex_ediel_readiness.new_business_role_v1(a.actor_role)=k->>'actorRole'
    AND gridex_ediel_readiness.new_business_role_v1(coalesce(a.role,a.actor_role))=k->>'actorRole'
    AND k->'ready'='true' AND k->'actorTestApproved'='true'
    AND gridex_ediel_readiness.current_portal_identity_v1(c.id,k->>'actorRole',k->>'messageFamily')->>'legalEdielId'=a.actor_ediel_id
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.sender_profiles_v1(uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Behåll företagets gamla kontroll, låsordning, idempotens och händelseskrivare. Enbart
-- den fullständiga aktiveringen nedan kan begära ett nytt beslut för ett godkänt bolag.
CREATE FUNCTION gridex_ediel_readiness.decide_first_send_v2(
  p_company_id uuid, p_readiness_check_id uuid, p_actor_user_id uuid, p_idempotency_key text, p_renew boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  request jsonb := jsonb_build_object('readiness_check_id',p_readiness_check_id);
  previous public.canonical_command_results%ROWTYPE;
  s public.ediel_production_state%ROWTYPE;
  config public.ediel_configuration_snapshots%ROWTYPE;
  result jsonb;
  preview jsonb;
  options jsonb;
  fingerprint text;
  profile record;
  receipt uuid;
  evidence jsonb;
  approved integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':ediel.production.first_live_send.approve',0));
  IF public.canonical_actor_is_authorized(p_company_id,p_actor_user_id,'ediel.send',false) IS NOT TRUE
    OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'actor_not_authorized_for_first_live_send';
  END IF;
  IF nullif(btrim(p_idempotency_key),'') IS NULL THEN RAISE EXCEPTION 'idempotency_key_required'; END IF;
  SELECT * INTO previous FROM public.canonical_command_results
  WHERE company_id=p_company_id AND command_type='ediel.production.first_live_send.approve' AND idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF previous.actor_user_id IS DISTINCT FROM p_actor_user_id THEN RAISE EXCEPTION 'idempotency_actor_mismatch'; END IF;
    IF previous.request_hash IS DISTINCT FROM public.canonical_json_sha256(request) THEN RAISE EXCEPTION 'idempotency_key_payload_mismatch'; END IF;
    RETURN previous.result_payload;
  END IF;

  PERFORM FROM public.companies WHERE id=p_company_id FOR UPDATE;
  SELECT * INTO s FROM public.ediel_production_state WHERE company_id=p_company_id FOR UPDATE;
  IF s.first_live_send_approved_at IS NOT NULL AND NOT p_renew THEN RAISE EXCEPTION 'first_live_send_already_approved'; END IF;
  IF s.state IS DISTINCT FROM 'live' THEN RAISE EXCEPTION 'ediel_production_must_be_live'; END IF;
  PERFORM FROM public.ediel_actor_settings WHERE company_id=p_company_id AND environment='production' ORDER BY id FOR UPDATE;
  PERFORM FROM public.ediel_agt_readiness WHERE company_id=p_company_id ORDER BY id FOR SHARE;

  SELECT * INTO config FROM public.ediel_configuration_snapshots
    WHERE id=s.configuration_snapshot_id AND company_id=p_company_id;
  SELECT d.metadata->'previewMetadata' INTO preview FROM public.ediel_go_live_events d
    JOIN public.ediel_production_readiness_checks r ON r.company_id=d.company_id AND r.id=p_readiness_check_id
      AND r.configuration_snapshot_id=config.id AND r.configuration_hash=config.configuration_hash
    WHERE d.id=s.dry_run_id AND d.company_id=p_company_id AND d.event_type='production_dry_run'
      AND d.to_status IN ('allowed','warning') AND NOT d.is_stale AND d.configuration_snapshot_id=config.id
      AND d.configuration_hash=config.configuration_hash AND coalesce(d.expires_at,d.created_at+interval '24 hours')>now()
    FOR SHARE OF d,r;
  IF preview->>'companyId' IS DISTINCT FROM p_company_id::text OR preview->>'environment' IS DISTINCT FROM 'production'
     OR preview->>'edielId' IS DISTINCT FROM config.production_ediel_id
     OR cardinality(gridex_ediel_readiness.pending_own_changes_v1(p_company_id))>0 THEN
    RAISE EXCEPTION 'valid_current_readiness_check_required';
  END IF;
  SELECT r.capability_fingerprint INTO fingerprint FROM public.platform_release_receipts r
    WHERE r.environment='production' AND r.status='verified' AND r.verified_at IS NOT NULL
      AND nullif(r.ci_run_id,'') IS NOT NULL AND nullif(r.deployment_id,'') IS NOT NULL AND r.capability_fingerprint IS NOT NULL
    ORDER BY r.verified_at DESC,r.recorded_at DESC,r.id LIMIT 1;
  options:=public.ediel_production_activation_options_v1(p_actor_user_id,p_company_id,fingerprint);

  result:=public.canonical_approve_first_live_send_v1_unchecked(p_company_id,p_readiness_check_id,p_actor_user_id,p_idempotency_key);
  UPDATE public.canonical_command_results SET request_payload=request
    WHERE company_id=p_company_id AND command_type='ediel.production.first_live_send.approve' AND idempotency_key=p_idempotency_key;

  -- Det valda testet i provkörningen och det godkända aktörsbeviset måste fortfarande stämma.
  FOR profile IN
    SELECT p.profile_id,p.ediel_id,p.actor_role,p.locked,jsonb_agg(p.proof ORDER BY p.family) AS proofs
    FROM gridex_ediel_readiness.sender_profiles_v1(p_company_id,options->'capabilities') p
    WHERE p.ediel_id=config.production_ediel_id AND preview->'approvedCapabilities' @> jsonb_build_array(p.proof)
    GROUP BY p.profile_id,p.ediel_id,p.actor_role,p.locked
  LOOP
    approved:=approved+1;
    -- Rör inte äldre profiler där spärren redan var avstängd.
    IF NOT profile.locked THEN CONTINUE; END IF;
    evidence:=jsonb_build_object('decisionId',result->>'domain_event_id','configurationHash',config.configuration_hash,
      'snapshotId',config.id,'actorRole',profile.actor_role,'edielId',profile.ediel_id,'capabilities',profile.proofs);
    INSERT INTO public.ediel_production_send_approvals(company_id,actor_setting_id,environment,status,approved_by,reason,metadata)
      VALUES (p_company_id,profile.profile_id,'production','approved',p_actor_user_id,'Godkänd för första sändning.',evidence)
      RETURNING id INTO receipt;
    UPDATE public.ediel_actor_settings SET first_production_send_approved=true,
      metadata=metadata||jsonb_build_object('firstSendApprovalId',receipt), updated_at=now()
      WHERE id=profile.profile_id AND company_id=p_company_id AND environment='production' AND is_active
        AND production_send_lock_enabled AND NOT first_production_send_approved;
    -- En utebliven skrivning är också ett fel. Kontrollera hela länken tillbaka till beslutet.
    IF NOT FOUND OR NOT EXISTS (
      SELECT FROM public.ediel_actor_settings a
      JOIN public.ediel_production_send_approvals r ON r.company_id=a.company_id AND r.actor_setting_id=a.id
        AND r.id=receipt AND r.environment=a.environment AND r.metadata=evidence AND r.status='approved'
        AND r.approved_by=p_actor_user_id AND r.id::text=a.metadata->>'firstSendApprovalId'
      JOIN public.canonical_domain_events e ON e.company_id=r.company_id AND e.id::text=r.metadata->>'decisionId'
        AND e.event_type='EDIEL_FIRST_LIVE_SEND_APPROVED' AND e.created_by=p_actor_user_id
      WHERE a.company_id=p_company_id AND a.id=profile.profile_id AND a.environment='production' AND a.is_active
        AND a.production_send_lock_enabled AND a.first_production_send_approved
    ) THEN RAISE EXCEPTION 'ediel_sender_profile_changed'; END IF;
  END LOOP;
  IF approved=0 THEN RAISE EXCEPTION 'ediel_sender_profile_not_approved'; END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.decide_first_send_v2(uuid,uuid,uuid,text,boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.canonical_approve_first_live_send(
  p_company_id uuid, p_readiness_check_id uuid, p_actor_user_id uuid, p_idempotency_key text
) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog AS $$
  SELECT gridex_ediel_readiness.decide_first_send_v2(p_company_id,p_readiness_check_id,p_actor_user_id,p_idempotency_key,false)
$$;
REVOKE ALL ON FUNCTION public.canonical_approve_first_live_send(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_approve_first_live_send(uuid,uuid,uuid,text) TO service_role;

-- Återanvänd samma väg för roll, kod, rutt, provkörning, bevis, tillståndsversion
-- och bekräftelse av stoppade meddelanden. Ändra bara valet av beslut på slutet.
DO $apply$
DECLARE
  options text := pg_get_functiondef('public.ediel_production_activation_options_v1(uuid,uuid,text)'::regprocedure);
  activate text := pg_get_functiondef('public.ediel_activate_company_production_v1(text,uuid,uuid,bigint,uuid,uuid,uuid,text,text)'::regprocedure);
BEGIN
  options:=replace(options,$old$'capabilities',result,'heldMessages'$old$,
    $new$'capabilities',result,'completionRequired',EXISTS(
      SELECT FROM public.ediel_production_state s
      WHERE s.company_id=p_company_id AND s.state='live' AND s.first_live_send_approved_at IS NOT NULL
        AND EXISTS(SELECT FROM gridex_ediel_readiness.sender_profiles_v1(p_company_id,result) p WHERE p.locked)
    ),'heldMessages'$new$);
  EXECUTE options;
  activate:=replace(activate,$old$p_mode NOT IN ('approve','resume')$old$,$new$p_mode NOT IN ('approve','resume','complete')$new$);
  activate:=replace(activate,$old$'ediel_production_held_messages_unconfirmed' USING ERRCODE='55000'; END IF;$old$,
    $new$'ediel_production_held_messages_unconfirmed' USING ERRCODE='55000'; END IF;
 IF p_mode='complete' AND (options->'completionRequired' IS DISTINCT FROM 'true'::jsonb
    OR s.dry_run_id IS NOT DISTINCT FROM p_dry_run_id OR s.readiness_check_id IS NOT DISTINCT FROM p_readiness_check_id) THEN
   RAISE EXCEPTION 'ediel_production_completion_not_pending' USING ERRCODE='55000';
 END IF;
 IF p_mode='approve' AND s.state='live' AND s.first_live_send_approved_at IS NOT NULL THEN
   RAISE EXCEPTION 'first_live_send_already_approved';
 END IF;$new$);
  activate:=replace(activate,$old$WHEN 'approve' THEN 'Godkänt' ELSE 'Återupptaget'$old$,
    $new$WHEN 'approve' THEN 'Godkänt' WHEN 'complete' THEN 'Godkännandet slutfört' ELSE 'Återupptaget'$new$);
  activate:=replace(activate,$old$ IF p_mode='approve' AND s.first_live_send_approved_at IS NULL THEN$old$,
    $new$ IF p_mode='complete' OR (p_mode='approve' AND s.first_live_send_approved_at IS NOT NULL) THEN
  PERFORM gridex_ediel_readiness.decide_first_send_v2(p_company_id,p_readiness_check_id,p_actor_user_id,
    'production-first-send:'||p_dry_run_id::text||':'||version::text,true);
 ELSIF p_mode='approve' THEN$new$);
  EXECUTE activate;
END $apply$;

-- Återkallelse är enkelriktad. Varken ett gammalt kvitto eller en återställd
-- konfiguration får öppna profilen. Ett nytt godkännande skriver ett nytt kvitto.
CREATE FUNCTION gridex_ediel_readiness.relock_sender_profile_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
  IF tg_op='UPDATE' AND (new.status,new.company_id,new.actor_setting_id,new.environment,new.approved_by,new.approved_at,new.metadata)
    IS NOT DISTINCT FROM (old.status,old.company_id,old.actor_setting_id,old.environment,old.approved_by,old.approved_at,old.metadata)
    THEN RETURN NULL;
  END IF;
  UPDATE public.ediel_actor_settings SET first_production_send_approved=false,
    metadata=metadata-'firstSendApprovalId', updated_at=now()
    WHERE company_id=old.company_id AND id=old.actor_setting_id AND environment='production'
      AND metadata->>'firstSendApprovalId'=old.id::text;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.relock_sender_profile_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER relock_sender_profile AFTER UPDATE OR DELETE ON public.ediel_production_send_approvals
  FOR EACH ROW WHEN (old.status='approved' AND old.metadata ? 'decisionId')
  EXECUTE FUNCTION gridex_ediel_readiness.relock_sender_profile_v1();

CREATE FUNCTION gridex_ediel_readiness.withdraw_sender_approvals_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
  IF tg_op='DELETE' OR new.state NOT IN ('live','paused')
    OR new.first_live_send_approved_at IS DISTINCT FROM old.first_live_send_approved_at
    OR new.first_live_send_approved_by IS DISTINCT FROM old.first_live_send_approved_by
    OR new.approved_at IS NULL OR new.approved_by IS NULL
    -- När ett bolag i drift sparar sin bild är bytet till blocked nästa steg.
    -- Uppdatera inte profilen mitt i den övergången. Vid paus blir det ingen övergång.
    OR (new.state='paused' AND new.configuration_snapshot_id IS DISTINCT FROM old.configuration_snapshot_id
        AND cardinality(gridex_ediel_readiness.pending_own_changes_v1(old.company_id))>0) THEN
    UPDATE public.ediel_production_send_approvals SET status='revoked'
      WHERE company_id=old.company_id AND environment='production' AND status='approved' AND metadata ? 'decisionId';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.withdraw_sender_approvals_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER withdraw_sender_approvals AFTER DELETE OR UPDATE OF state,approved_at,approved_by,first_live_send_approved_at,first_live_send_approved_by,configuration_snapshot_id
  ON public.ediel_production_state FOR EACH ROW WHEN (old.first_live_send_approved_at IS NOT NULL)
  EXECUTE FUNCTION gridex_ediel_readiness.withdraw_sender_approvals_v1();

-- Även de alternativa namn som läses vid sändning ska motsvara det sparade beviset.
-- Varken ett byte av juridisk part eller en flytt till test får bära med sig ett godkännande.
CREATE FUNCTION gridex_ediel_readiness.changed_sender_identity_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
  new.first_production_send_approved:=false;
  new.metadata:=new.metadata-'firstSendApprovalId';
  RETURN new;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.changed_sender_identity_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER changed_sender_identity BEFORE UPDATE ON public.ediel_actor_settings
  FOR EACH ROW WHEN (old.metadata ? 'firstSendApprovalId' AND
    ((old.company_id,old.environment,old.is_active,old.actor_ediel_id,old.ediel_id,old.actor_role,old.role,old.valid_from,old.valid_to)
      IS DISTINCT FROM (new.company_id,new.environment,new.is_active,new.actor_ediel_id,new.ediel_id,new.actor_role,new.role,new.valid_from,new.valid_to)
     OR old.metadata->>'firstSendApprovalId' IS DISTINCT FROM new.metadata->>'firstSendApprovalId'
     OR NOT new.first_production_send_approved))
  EXECUTE FUNCTION gridex_ediel_readiness.changed_sender_identity_v1();

CREATE FUNCTION gridex_ediel_readiness.detach_sender_approval_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
  UPDATE public.ediel_production_send_approvals SET status='revoked'
    WHERE company_id=old.company_id AND actor_setting_id=old.id AND id::text=old.metadata->>'firstSendApprovalId'
      AND status='approved' AND metadata ? 'decisionId';
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.detach_sender_approval_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER detach_sender_approval AFTER UPDATE ON public.ediel_actor_settings
  FOR EACH ROW WHEN (old.metadata ? 'firstSendApprovalId' AND NOT new.metadata ? 'firstSendApprovalId')
  EXECUTE FUNCTION gridex_ediel_readiness.detach_sender_approval_v1();

-- Ett test som faller bort får inte ersättas av ett test som inte ingick i beslutet.
CREATE FUNCTION gridex_ediel_readiness.withdraw_sender_test_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
  UPDATE public.ediel_production_send_approvals a SET status='revoked'
  WHERE a.company_id=old.company_id AND a.environment='production' AND a.status='approved'
    AND a.metadata ? 'decisionId' AND a.metadata->>'actorRole'=gridex_ediel_readiness.new_business_role_v1(old.actor_role)
    AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(a.metadata->'capabilities') k
      CROSS JOIN LATERAL (SELECT gridex_ediel_readiness.new_business_status_v1(a.company_id,k->>'actorRole',k->>'messageFamily') AS test) d
      WHERE d.test->>'status'='approved' AND d.test->>'evidenceReference'=k->>'evidenceReference'
        AND (d.test->>'approvedAt')::timestamptz=(k->>'approvedAt')::timestamptz
    );
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.withdraw_sender_test_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER withdraw_sender_test AFTER UPDATE OR DELETE ON public.ediel_agt_readiness
  FOR EACH ROW WHEN (old.portal_status='approved' AND old.evidence_approved_at IS NOT NULL)
  EXECUTE FUNCTION gridex_ediel_readiness.withdraw_sender_test_v1();

COMMIT;
