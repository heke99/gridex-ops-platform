-- Replaying a retained ACK and committing it both pass through this function.
-- Bind the original certificate scope in the immutable attachment at first recovery.
-- Existing attachments have no such marker. Resolve those from the locked certificate.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $migration$
DECLARE
  target constant regprocedure := 'gridex_unattributed_intake.store_retained_smime_projection_v1(public.inbound_email_messages,uuid,uuid,text,text)'::regprocedure;
  definition text := pg_get_functiondef(target);
  on_read constant text := $anchor$  RETURN jsonb_build_object(
    'status','recovered',$anchor$;
  on_write constant text := $anchor$jsonb_build_object('retainedSmimeRecovery', true)$anchor$;
  checks constant text := $body$  IF v_replayed THEN
    SELECT c.company_id IS NULL INTO v_shared
    FROM public.ediel_certificates c
    WHERE c.id = v_link.certificate_id AND c.environment = v_link.environment
      AND c.usage = 'inbound_private' AND (c.company_id IS NULL OR c.company_id = v_link.company_id)
    FOR SHARE;
    IF NOT FOUND OR (v_attachment.metadata->'retainedSmimeRecovery') IS DISTINCT FROM 'true'::jsonb
       OR (v_attachment.metadata ? 'retainedSharedCertificate'
           AND v_attachment.metadata->'retainedSharedCertificate' IS DISTINCT FROM to_jsonb(v_shared)) THEN
      RAISE EXCEPTION 'retained_smime_current_certificate_required' USING ERRCODE = '23514';
    END IF;
    IF v_shared THEN
      PERFORM gridex_unattributed_intake.require_shared_smime_ack_v1(
        v_link.company_id, v_link.environment, v_link.received_at, v_link.certificate_id, v_attachment.raw_text
      );
    END IF;
  END IF;
$body$;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
       IS DISTINCT FROM '166a89b502eae0cba39f43e538c7058bebdf5cd0147d55aa038d90482ac7723e'
     OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=
         'gridex_unattributed_intake.require_shared_smime_ack_v1(uuid,text,timestamptz,uuid,text)'::regprocedure)
       IS DISTINCT FROM '6060d91d235c3f98ccc45fb2c769638a0ab42f4a3c88f98df08642f910e36099'
     OR cardinality(string_to_array(definition,on_read)) <> 2
     OR cardinality(string_to_array(definition,on_write)) <> 2
  THEN
    RAISE EXCEPTION 'retained_smime_recheck_prerequisite_changed' USING ERRCODE='55000';
  END IF;
  definition := replace(definition,'  v_replayed boolean;',E'  v_replayed boolean;\n  v_shared boolean := false;');
  definition := replace(definition,'      PERFORM gridex_unattributed_intake.require_shared_smime_ack_v1(',
    E'      v_shared := true;\n      PERFORM gridex_unattributed_intake.require_shared_smime_ack_v1(');
  definition := replace(definition,on_write,
    $replacement$jsonb_build_object('retainedSmimeRecovery', true, 'retainedSharedCertificate', v_shared)$replacement$);
  EXECUTE replace(definition,on_read,checks || on_read);
END $migration$;

COMMIT;
