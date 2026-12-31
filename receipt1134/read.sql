BEGIN READ ONLY;
SET LOCAL statement_timeout = '4s';
WITH wanted AS (SELECT '__SHA256__'::text AS h),
reviews AS (SELECT x.* FROM gridex_registry_import.xml_previews x JOIN wanted ON x.source_sha256=wanted.h),
decisions AS (SELECT d.* FROM gridex_registry_import.xml_file_decisions d JOIN wanted ON d.source_sha256=wanted.h),
events AS (SELECT l.* FROM public.audit_logs l JOIN wanted ON l.metadata->>'sourceSha256'=wanted.h
 WHERE l.action='registry_electricity_source_committed'),
links AS (
 SELECT l.id FROM decisions d
 JOIN reviews x ON x.id=d.preview_id AND x.actor_user_id=d.actor_user_id AND x.snapshot_sha256=d.snapshot_sha256
   AND x.plan_sha256=d.plan_sha256 AND x.generated_at=d.generated_at
 JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id AND a.actor_user_id=d.actor_user_id
 JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=x.id
 JOIN gridex_registry_import.publication_plans p ON p.decision_id=d.id AND p.publication=x.review_plan->'publication'
 JOIN gridex_registry_import.electricity_sources s ON s.plan_id=p.id AND s.installed_by=d.actor_user_id AND s.file_time=d.generated_at
 JOIN gridex_registry_import.batches b ON b.source_sha256=x.source_sha256 AND b.actor_user_id=d.actor_user_id AND b.source_kind='companies_xml'
 JOIN events l ON l.company_id IS NULL AND l.actor_user_id=d.actor_user_id AND l.entity_type='platform_actor_import_run'
   AND l.entity_id=b.ui_run_id::text AND l.metadata->>'previewId'=x.id::text AND l.metadata->>'decisionId'=d.id::text
   AND l.metadata->>'planId'=p.id::text AND l.metadata->>'bindingSha256'=w.binding_sha256
   AND l.metadata->>'recordsSha256'=w.records_sha256 AND l.metadata->>'importRunId'=b.import_run_id::text
 WHERE b.normalized_sha256=w.records_sha256 AND b.source_bytes=x.source_bytes AND x.source_sha256=encode(sha256(x.source_bytes),'hex')
   AND b.result->>'uiRunId'=b.ui_run_id::text AND b.result->>'importRunId'=b.import_run_id::text
   AND b.result @> '{"errors":0,"conflicts":0,"reusedExistingRun":false}'::jsonb
   AND a.confirmed_at>=greatest(w.shown_at,d.approved_at) AND s.installed_at>=a.confirmed_at
   AND NOT EXISTS (SELECT FROM gridex_registry_import.electricity_sources n WHERE n.file_time>s.file_time)
)
SELECT (SELECT count(*) FROM reviews) AS reviews,(SELECT count(*) FROM decisions) AS file_decisions,
 (SELECT count(*) FROM gridex_registry_import.write_decisions a JOIN decisions d ON d.id=a.decision_id) AS change_decisions,
 (SELECT count(*) FROM gridex_registry_import.batches b JOIN wanted ON b.source_sha256=wanted.h) AS batches,
 (SELECT count(*) FROM events) AS events,(SELECT count(*) FROM links) AS verified_current_receipts;
ROLLBACK;
