DECLARE v_decision_record jsonb; receipt_id uuid;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 IF NOT EXISTS (SELECT FROM gridex_registry_import.xml_previews
                WHERE id=p_preview_id AND actor_user_id=p_actor_user_id) THEN
  RAISE EXCEPTION 'ediel_registry_preview_unavailable' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object('decisionId',id,'previewId',preview_id,'sourceSha256',source_sha256,
  'snapshotSha256',snapshot_sha256,'planSha256',plan_sha256,'generatedAt',generated_at,
  'approvedAt',approved_at,'status','file_approved','published',false)
 INTO v_decision_record FROM gridex_registry_import.xml_file_decisions
 WHERE preview_id=p_preview_id AND actor_user_id=p_actor_user_id;
 IF v_decision_record IS NOT NULL AND EXISTS (
   SELECT FROM gridex_registry_import.write_decisions a
   WHERE a.decision_id=(v_decision_record->>'decisionId')::uuid AND a.actor_user_id=p_actor_user_id
 ) THEN
  -- One private decision, one applied source, one event for that actor and UI run.
  -- No fallback via file hash alone, no other user's audit counts or identities.
  SELECT CASE WHEN count(*)=1 THEN (array_agg(l.id))[1] END INTO receipt_id
  FROM gridex_registry_import.xml_file_decisions d
  JOIN gridex_registry_import.xml_previews x ON x.id=d.preview_id AND x.actor_user_id=d.actor_user_id
    AND x.source_sha256=d.source_sha256 AND x.snapshot_sha256=d.snapshot_sha256
    AND x.plan_sha256=d.plan_sha256 AND x.generated_at=d.generated_at
  JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id AND a.actor_user_id=d.actor_user_id
  JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=x.id
  JOIN gridex_registry_import.publication_plans p ON p.decision_id=d.id AND p.publication=x.review_plan->'publication'
  JOIN gridex_registry_import.electricity_sources s ON s.plan_id=p.id AND s.installed_by=d.actor_user_id AND s.file_time=d.generated_at
  JOIN gridex_registry_import.batches b ON b.source_sha256=x.source_sha256 AND b.actor_user_id=d.actor_user_id AND b.source_kind='companies_xml'
  JOIN LATERAL (
    SELECT j.id,j.metadata,count(*) OVER () AS copies FROM public.audit_logs j
    WHERE j.company_id IS NULL AND j.entity_type='platform_actor_import_run' AND j.entity_id=b.ui_run_id::text
      AND j.action='registry_electricity_source_committed' AND j.actor_user_id=d.actor_user_id
  ) l ON l.copies=1 AND l.metadata @> jsonb_build_object(
    'previewId',x.id,'decisionId',d.id,'planId',p.id,'bindingSha256',w.binding_sha256,
    'sourceSha256',x.source_sha256,'recordsSha256',w.records_sha256,'importRunId',b.import_run_id)
  WHERE x.id=p_preview_id AND x.actor_user_id=p_actor_user_id AND d.id=(v_decision_record->>'decisionId')::uuid
    AND b.normalized_sha256=w.records_sha256 AND b.source_bytes=x.source_bytes AND x.source_sha256=encode(sha256(x.source_bytes),'hex')
    AND b.result @> jsonb_build_object('uiRunId',b.ui_run_id,'importRunId',b.import_run_id,
      'errors',0,'conflicts',0,'reusedExistingRun',false)
    AND x.plan_sha256=encode(sha256(convert_to(x.review_plan::text,'UTF8')),'hex')
    AND a.confirmed_at>=greatest(w.shown_at,d.approved_at) AND a.confirmed_at<b.created_at
    AND b.created_at<=s.installed_at
    AND jsonb_array_length(w.effects)=1 AND w.effects#>'{0,version}'='4'::jsonb
    AND w.binding_sha256=encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',p_actor_user_id,x.id,
      x.source_sha256,x.snapshot_sha256,x.plan_sha256,w.records_sha256,w.effects)::text,'UTF8')),'hex')
    AND NOT EXISTS (SELECT FROM gridex_registry_import.electricity_sources n WHERE n.file_time>s.file_time);
  PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
  v_decision_record:=v_decision_record||jsonb_build_object('registerReadback',jsonb_build_object(
    'previewId',p_preview_id,'decisionId',v_decision_record->>'decisionId','sourceSha256',v_decision_record->>'sourceSha256',
    'receiptId',receipt_id));
 END IF;
 RETURN v_decision_record;
END
