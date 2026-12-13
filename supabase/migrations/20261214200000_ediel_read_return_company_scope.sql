-- EDI-07/EDI-13 defense in depth (quality/assurance/two-tenant-matrix.md): the read functions
-- return the company scope of the row they read, so the TypeScript callers can compare it with the
-- session company and fail closed, as EDI-03/10/12 already do. Signatures, SECURITY DEFINER,
-- search_path, bodies and grants are unchanged; only keys are added to the returned object:
-- ediel_read_beneficiary_export_v1 adds beneficiaryCompanyId and actorUserId,
-- ediel_read_requested_customer_change_v1 adds companyId.
BEGIN;

CREATE OR REPLACE FUNCTION public.ediel_read_beneficiary_export_v1(p_beneficiary_company_id uuid,p_actor_user_id uuid,p_job_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j gridex_ediel_exports.jobs%rowtype; current_page jsonb; retained jsonb;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 SELECT * INTO j FROM gridex_ediel_exports.jobs WHERE id=p_job_id AND beneficiary_company_id=p_beneficiary_company_id AND actor_user_id=p_actor_user_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_export_not_found' USING ERRCODE='42501'; END IF;
 -- Complete current authority and immutable source proof again; no earlier
 -- job completion, receipt or payload authorizes this read.
 current_page:=public.ediel_beneficiary_series_page_v1(j.beneficiary_company_id,j.actor_user_id,j.grant_id,j.expected_grant_version,j.purpose,j.series_id,j.fields,j.start_at,j.end_at,j.page_limit,j.after_at,j.after_id);
 IF j.status='completed' THEN
  IF j.result_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'ediel_export_expired'; END IF;
  SELECT page INTO STRICT retained FROM gridex_ediel_exports.results WHERE job_id=j.id AND beneficiary_company_id=j.beneficiary_company_id AND actor_user_id=j.actor_user_id AND expires_at>clock_timestamp() FOR SHARE;
  IF retained IS DISTINCT FROM current_page THEN RAISE EXCEPTION 'ediel_export_result_basis_changed'; END IF;
 END IF;
 RETURN jsonb_build_object('jobId',j.id,'status',j.status,'page',retained,'beneficiaryCompanyId',j.beneficiary_company_id,'actorUserId',j.actor_user_id);
END $$;

CREATE OR REPLACE FUNCTION public.ediel_read_requested_customer_change_v1(p_company_id uuid,p_actor_user_id uuid,p_artifact_id uuid,p_include_bytes boolean DEFAULT false)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a gridex_requested_customer_changes.artifacts%rowtype;r gridex_requested_customer_changes.reviews%rowtype;o gridex_requested_customer_changes.origins%rowtype;current_source jsonb;status text;missing jsonb;result jsonb;BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'requested_customer_change_service_required' USING ERRCODE='42501';END IF;
 IF gridex_requested_customer_changes.actor_v1(p_company_id,p_actor_user_id,'read','method_contract') IS NOT TRUE THEN RAISE EXCEPTION 'requested_customer_change_read_actor_forbidden' USING ERRCODE='42501';END IF;
 current_source:=gridex_requested_customer_changes.current_v1(p_artifact_id,p_company_id);
 SELECT * INTO STRICT a FROM gridex_requested_customer_changes.artifacts WHERE id=p_artifact_id AND company_id=p_company_id FOR SHARE;SELECT * INTO r FROM gridex_requested_customer_changes.reviews WHERE artifact_id=a.id ORDER BY reviewed_at DESC,id DESC LIMIT 1 FOR SHARE;SELECT * INTO o FROM gridex_requested_customer_changes.origins WHERE artifact_id=a.id;
 IF current_source IS NOT NULL THEN status:='authorized';missing:='[]';ELSIF r.decision='rejected' THEN status:='rejected';missing:=r.missing;ELSIF r.id IS NOT NULL THEN status:='held';missing:=CASE WHEN r.decision='approved' THEN '["current_outgoing_customer_mandate_unavailable"]'::jsonb ELSE r.missing END;ELSE status:='archived';missing:='["separate_requested_customer_change_review_required"]';END IF;
 IF o.artifact_id IS NULL AND status='archived' THEN
  IF a.claims->>'supplyQualified' IS DISTINCT FROM 'true' THEN missing:=missing||'["current_owned_supply_source_required"]'::jsonb;
  ELSIF gridex_requested_customer_changes.receipt_current_v1(a) IS NULL THEN missing:=missing||'["authentic_current_outgoing_customer_mandate"]'::jsonb;END IF;
 END IF;
 result:=jsonb_build_object('artifactId',a.id,'companyId',a.company_id,'agreementId',a.agreement_id,'supplyPeriodId',a.supply_period_id,'contractId',a.contract_id,'eventId',o.event_id,'sourceReference',a.source_reference,'sourceVersion',a.source_version,'sourceHash',a.source_hash,'claimsHash',a.claims_hash,'mimeType','application/pdf','byteLength',octet_length(a.source_bytes),'status',status,'missing',missing);
 IF gridex_requested_customer_changes.actor_v1(p_company_id,p_actor_user_id,'read','method_contract') IS NOT TRUE THEN RAISE EXCEPTION 'requested_customer_change_post_wait_reader_forbidden' USING ERRCODE='42501';END IF;
 IF p_include_bytes THEN result:=result||jsonb_build_object('bytesBase64',replace(encode(a.source_bytes,'base64'),E'\n',''));END IF;RETURN result;END$$;

COMMIT;
