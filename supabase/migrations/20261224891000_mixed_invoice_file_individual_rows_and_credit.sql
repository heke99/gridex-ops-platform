-- FK-10 / rad 4v: enskilda fakturor i den blandade månadsfilen får fullständiga rader och avdrag.
--
-- Filen med både samlingsfakturor och enskilda fakturor bar för en enskild faktura bara nummer, belopp och
-- period. Kund, rader, moms per rad och förfallodag saknades, och en öppen kreditnota drogs inte av: kunden
-- blev krävd på hela beloppet. Servern bygger redan den fullständiga raden (samma som i den vanliga
-- fakturafilen) men kastade den. v2 tar emot raden, kontrollerar den mot den godkända fakturan och lägger den i
-- filen. Raden bär invoice_export_item_id och credit_deductions, så den befintliga avräkningen
-- (allocate_invoice_file_credit_v2) kontrollerar avdraget mot databasens egen beräkning och sparar det en gång.
-- En rad utan avdrag stoppas om kunden har en öppen kreditnota på avtalet och ingen annan rad i filen bär den.
--
-- v2 är v1:s text (sha256 08e97903) med dessa tillägg. v1 är registrerad med sin
-- exakta text i audit19-kontraktet och ändras därför inte, men får inte längre köras: den krävde kunden på för
-- mycket. Revisionsraden skrivs av den redan registrerade gridex_invoice_export_hold_audit_v1.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $prerequisites$
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p
      WHERE p.oid=to_regprocedure('public.gridex_prepare_mixed_invoice_month_file_v1(uuid,text,text,uuid,uuid,jsonb)'))
      IS DISTINCT FROM '08e97903b1af877e1f5d081697b54226db0d164a1550db14963c1bb51c463050'
    OR to_regprocedure('gridex_invoice_groups.allocate_invoice_file_credit_v2()') IS NULL
    OR to_regprocedure('gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)') IS NULL
    OR to_regprocedure('public.gridex_invoice_export_hold_audit_v1(uuid,uuid,text,uuid,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'mixed_invoice_file_rows_prerequisite_missing' USING ERRCODE='55000';
  END IF;
END
$prerequisites$;

CREATE FUNCTION public.gridex_prepare_mixed_invoice_month_file_v2(p_company_id uuid, p_billing_month text, p_environment text,
  p_actor_user_id uuid, p_intent_id uuid, p_selection jsonb, p_rows jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $fn$
DECLARE chosen jsonb;
DECLARE selected jsonb;
DECLARE draft gridex_invoice_groups.drafts%ROWTYPE;
DECLARE group_copy gridex_invoice_groups.customer_documents%ROWTYPE;
DECLARE item record;
DECLARE rows_out jsonb:='[]'::jsonb;
DECLARE total numeric:=0;
DECLARE new_file_id uuid;
DECLARE clock_text text;
DECLARE file_rows_hash text;
DECLARE file_body bytea;
DECLARE file_hash text;
DECLARE artifact jsonb;
DECLARE scope jsonb;
DECLARE company public.companies%ROWTYPE;
DECLARE row_position integer:=0;
DECLARE source_ids uuid[]:='{}';
DECLARE file_row jsonb;
DECLARE individual_ids uuid[];
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR
    public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
   RAISE EXCEPTION 'invoice_file_prepare_forbidden' USING ERRCODE='42501';
 END IF;
 IF p_intent_id IS NULL OR coalesce(p_billing_month,'') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    OR coalesce(p_environment,'') NOT IN ('test','production')
    OR jsonb_typeof(p_selection) IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'invoice_file_selection_invalid' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_selection)=0 THEN RAISE EXCEPTION 'invoice_file_empty' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_selection)>1000 OR NOT jsonb_path_exists(p_selection,'$[*] ? (@.kind == "group")') OR EXISTS (
    SELECT FROM jsonb_array_elements(p_selection) s
    WHERE coalesce(s->>'reviewHash','') !~ '^[0-9a-f]{64}$'
      OR CASE s->>'kind'
        WHEN 'group' THEN (s-ARRAY['kind','invoiceId','reviewHash'])<>'{}'::jsonb
          OR coalesce(s->>'invoiceId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        WHEN 'individual' THEN (s-ARRAY['kind','itemId','reviewHash','approvedAt','approvedBy'])<>'{}'::jsonb
          OR coalesce(s->>'itemId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
          OR coalesce(s->>'approvedAt','')='' OR coalesce(s->>'approvedBy','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        ELSE true END) THEN
   RAISE EXCEPTION 'invoice_file_selection_invalid' USING ERRCODE='22023';
 END IF;
 SELECT jsonb_agg(s ORDER BY coalesce(s->>'itemId',s->>'invoiceId')) INTO selected FROM jsonb_array_elements(p_selection) s;
 IF (SELECT count(DISTINCT coalesce(s->>'itemId',s->>'invoiceId')) FROM jsonb_array_elements(selected) s)
       <>jsonb_array_length(selected) THEN
   RAISE EXCEPTION 'invoice_file_selection_invalid' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||'/'||p_actor_user_id::text||'/'||p_intent_id::text,0));
 scope:=public.gridex_read_invoice_file_intent_v2(p_company_id,p_actor_user_id,p_billing_month,p_intent_id,'file_export',p_environment,selected);
 IF scope IS NOT NULL THEN RETURN scope; END IF;

 -- One prepared row per selected individual invoice, no more and no fewer.
 SELECT coalesce(array_agg((s->>'itemId')::uuid ORDER BY s->>'itemId'),'{}') INTO individual_ids
 FROM jsonb_array_elements(selected) s WHERE s->>'kind'='individual';
 IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR EXISTS (SELECT FROM jsonb_array_elements(p_rows) x
      WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x ?| ARRAY['kind','invoice'])
    OR (SELECT coalesce(array_agg(x->>'invoice_export_item_id' ORDER BY x->>'invoice_export_item_id'),'{}') FROM jsonb_array_elements(p_rows) x)
      IS DISTINCT FROM individual_ids::text[] THEN
   RAISE EXCEPTION 'invoice_file_rows_invalid' USING ERRCODE='22023';
 END IF;

 -- Retention takes SHARE on the ordinary finance relations before row locks.
 LOCK TABLE public.customer_invoices,public.invoice_export_items IN ROW EXCLUSIVE MODE NOWAIT;
 BEGIN
   -- Existing grouping takes the draft lock before reading company scope.
   PERFORM d.invoice_id FROM gridex_invoice_groups.drafts d
   JOIN jsonb_array_elements(selected) s ON s->>'kind'='group' AND (s->>'invoiceId')::uuid=d.invoice_id
   WHERE d.company_id=p_company_id ORDER BY d.invoice_id FOR UPDATE OF d NOWAIT;
 EXCEPTION WHEN lock_not_available THEN
   RAISE EXCEPTION 'invoice_file_finance_lock_busy' USING ERRCODE='55P03';
 END;
 SELECT * INTO company FROM public.companies WHERE id=p_company_id FOR UPDATE;
 IF NOT FOUND OR company.invoice_export_target_system IS DISTINCT FROM 'file_export'
    OR company.billing_provider_environment IS DISTINCT FROM p_environment OR company.invoice_export_enabled IS NOT TRUE THEN
   RAISE EXCEPTION 'invoice_file_provider_not_active' USING ERRCODE='55000';
 END IF;

 FOR chosen IN SELECT value FROM jsonb_array_elements(selected) LOOP
   IF chosen->>'kind'='group' THEN
     SELECT * INTO draft FROM gridex_invoice_groups.drafts WHERE company_id=p_company_id AND invoice_id=(chosen->>'invoiceId')::uuid;
     IF NOT FOUND OR draft.billing_month IS DISTINCT FROM p_billing_month OR draft.environment IS DISTINCT FROM p_environment
       OR draft.provider IS DISTINCT FROM 'file_export' OR EXISTS (SELECT FROM gridex_invoice_file_archive.mixed_members
           WHERE company_id=p_company_id AND group_invoice_id=draft.invoice_id) THEN
       RAISE EXCEPTION 'invoice_file_group_selection_changed' USING ERRCODE='40001';
     END IF;
     PERFORM gridex_case_confirmation.require_group_invoice_open_v1(p_company_id,draft.invoice_id);
     group_copy:=gridex_invoice_groups.verified_neutral_file_source(p_company_id,draft.invoice_id,chosen->>'reviewHash');
     source_ids:=source_ids||ARRAY(SELECT s.billing_underlay_id FROM gridex_invoice_groups.sources s
       WHERE s.company_id=p_company_id AND s.invoice_id=draft.invoice_id);
     rows_out:=rows_out||jsonb_build_array(jsonb_build_object('kind','group','invoice',convert_from(group_copy.body,'UTF8')::jsonb));
     total:=total+(convert_from(group_copy.body,'UTF8')::jsonb->>'amountIncVat')::numeric;
   ELSE
     SELECT i.id,i.billing_underlay_id,m.id AS invoice_id,m.invoice_reference,m.invoice_number,m.amount_inc_vat,
       m.currency,m.period_start,m.period_end,m.total_kwh,m.customer_id,m.amount_ex_vat,m.vat_amount,
       coalesce(m.customer_contract_id,m.contract_id) AS contract_id,m.metadata#>'{approval,customer_identity}' AS customer_identity INTO item
     FROM public.invoice_export_items i
     JOIN public.invoice_export_runs r ON r.company_id=i.company_id AND r.id=i.export_run_id
     JOIN public.customer_invoices m ON m.company_id=i.company_id AND m.invoice_export_item_id=i.id
     WHERE i.company_id=p_company_id AND i.id=(chosen->>'itemId')::uuid AND i.status='pending' AND i.export_file_id IS NULL
       AND i.provider='file_export' AND i.environment=p_environment
       AND r.provider='file_export' AND r.environment=p_environment AND r.billing_month=p_billing_month
       AND i.metadata#>>'{approval,status}'='approved'
       AND i.metadata#>>'{approval,review_hash}'=chosen->>'reviewHash'
       AND i.metadata#>>'{approval,approved_at}'=chosen->>'approvedAt'
       AND i.metadata#>>'{approval,approved_by}'=chosen->>'approvedBy'
       AND m.status='draft' AND m.metadata->'approval'=i.metadata->'approval'
       AND m.calculation_snapshot_sha256=i.metadata#>>'{approval,calculation_snapshot_sha256}'
       AND m.calculation_snapshot_sha256 ~ '^[0-9a-f]{64}$' AND m.amount_inc_vat IS NOT NULL AND m.currency='SEK'
       AND i.billing_underlay_id IS NOT NULL
     FOR UPDATE OF i,m;
     IF NOT FOUND THEN RAISE EXCEPTION 'invoice_file_selection_changed' USING ERRCODE='40001'; END IF;
     PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company_id,item.billing_underlay_id);
     PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company_id,item.billing_underlay_id,item.invoice_id);
     source_ids:=array_append(source_ids,item.billing_underlay_id);
     SELECT x INTO file_row FROM jsonb_array_elements(p_rows) x WHERE x->>'invoice_export_item_id'=item.id::text;
     -- The row is the invoice that was approved: same reference, number, customer, amounts and lines.
     IF nullif(btrim(item.invoice_reference),'') IS NULL
       OR file_row->>'invoice_reference' IS DISTINCT FROM btrim(item.invoice_reference)
       OR file_row->>'invoice_number' IS DISTINCT FROM nullif(btrim(item.invoice_number),'')
       OR nullif(file_row->>'customer_name','') IS NULL
       OR (item.customer_identity IS NOT NULL AND (file_row->'customer_name' IS DISTINCT FROM item.customer_identity->'name'
         OR file_row->'customer_number' IS DISTINCT FROM item.customer_identity->'number'))
       OR jsonb_typeof(file_row->'amount_ex_vat') IS DISTINCT FROM 'number' OR jsonb_typeof(file_row->'vat_amount') IS DISTINCT FROM 'number'
       OR jsonb_typeof(file_row->'amount_inc_vat') IS DISTINCT FROM 'number'
       OR (file_row->>'amount_ex_vat')::numeric IS DISTINCT FROM round(item.amount_ex_vat,2)
       OR (file_row->>'vat_amount')::numeric IS DISTINCT FROM round(item.vat_amount,2)
       OR (file_row->>'amount_inc_vat')::numeric IS DISTINCT FROM round(item.amount_inc_vat,2)
       OR file_row->>'currency' IS DISTINCT FROM item.currency
       OR coalesce(file_row->>'due_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       OR jsonb_typeof(file_row->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(file_row->'lines')=0 THEN
       RAISE EXCEPTION 'invoice_file_selection_changed' USING ERRCODE='40001';
     END IF;
     -- A customer with an open credit note is never asked for the full amount: either this row or an earlier
     -- one for the same customer and contract carries the deduction. The allocation trigger checks its amounts.
     IF NOT file_row ? 'credit_deductions'
       AND jsonb_array_length(gridex_invoice_groups.provider_credit_deductions_v1(p_company_id,item.invoice_id,'file_export'))>0
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_rows) other
         JOIN public.customer_invoices carrier ON carrier.company_id=p_company_id
           AND carrier.invoice_export_item_id=(other->>'invoice_export_item_id')::uuid
         WHERE other ? 'credit_deductions' AND carrier.id<>item.invoice_id AND carrier.customer_id=item.customer_id
           AND coalesce(carrier.customer_contract_id,carrier.contract_id)=item.contract_id) THEN
       RAISE EXCEPTION 'invoice_file_credit_deduction_changed' USING ERRCODE='40001';
     END IF;
     rows_out:=rows_out||jsonb_build_array(file_row||jsonb_build_object('kind','individual','invoice',
       jsonb_build_object('invoiceReference',item.invoice_reference,'invoiceNumber',item.invoice_number,
        'amountIncVat',item.amount_inc_vat::text,'periodStart',item.period_start,'periodEnd',item.period_end,
        'quantityKwh',item.total_kwh::text,'currency',item.currency)));
     total:=total+item.amount_inc_vat;
   END IF;
 END LOOP;

 PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company_id,source_ids);

 new_file_id:=gen_random_uuid();
 clock_text:=to_char(clock_timestamp(),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 file_rows_hash:=encode(sha256(convert_to(rows_out::text,'UTF8')),'hex');
 file_body:=convert_to(jsonb_build_object('format','gridex_mixed_neutral_invoice_file_v2',
    'fileId',new_file_id,'billingMonth',p_billing_month,'createdAt',clock_text,'rowsSha256',file_rows_hash,'invoices',rows_out)::text,'UTF8');
 file_hash:=encode(sha256(file_body),'hex');
 artifact:=jsonb_build_object('format','json','fileName','fakturor-'||p_billing_month||'-'||left(new_file_id::text,8)||'.json',
   'contentType','application/json; charset=utf-8','rendererVersion','gridex_mixed_neutral_invoice_file_v2',
   'byteLength',octet_length(file_body),'sha256',file_hash);

 INSERT INTO public.invoice_export_files(id,company_id,billing_month,environment,provider,row_count,total_inc_vat,
    rows,rows_sha256,created_by,created_at,artifact_archive_version,preparation_kind,handoff_phase)
 VALUES(new_file_id,p_company_id,p_billing_month,p_environment,'file_export',jsonb_array_length(rows_out),total,rows_out,
    file_rows_hash,p_actor_user_id,clock_text::timestamptz,2,'mixed_neutral_v1','created');
 INSERT INTO gridex_invoice_file_archive.receipts(company_id,actor_user_id,intent_id,file_id,created_at_wire,selection,manifest)
 VALUES(p_company_id,p_actor_user_id,p_intent_id,new_file_id,clock_text,selected,jsonb_build_array(artifact));
 INSERT INTO gridex_invoice_file_archive.artifacts(company_id,file_id,format,file_name,content_type,renderer_version,byte_length,sha256,body)
 VALUES(p_company_id,new_file_id,'json',artifact->>'fileName',artifact->>'contentType',artifact->>'rendererVersion',octet_length(file_body),file_hash,file_body);
 FOR chosen IN SELECT value FROM jsonb_array_elements(selected) LOOP
   row_position:=row_position+1;
   INSERT INTO gridex_invoice_file_archive.mixed_members(company_id,file_id,position,item_id,group_invoice_id)
   VALUES(p_company_id,new_file_id,row_position,(chosen->>'itemId')::uuid,(chosen->>'invoiceId')::uuid);
   IF chosen->>'kind'='individual' THEN
     UPDATE public.invoice_export_items SET export_file_id=new_file_id,provider_status='file_created',updated_at=now()
     WHERE company_id=p_company_id AND id=(chosen->>'itemId')::uuid;
     UPDATE public.customer_invoices SET due_date=(SELECT (x->>'due_date')::date FROM jsonb_array_elements(p_rows) x
         WHERE x->>'invoice_export_item_id'=chosen->>'itemId'),updated_at=now()
     WHERE company_id=p_company_id AND invoice_export_item_id=(chosen->>'itemId')::uuid AND status='draft';
     IF NOT FOUND THEN RAISE EXCEPTION 'invoice_file_invoice_mirror_missing' USING ERRCODE='40001'; END IF;
   END IF;
 END LOOP;
 PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id,p_actor_user_id,'invoice_export_file',new_file_id,'invoice_file_created',
   jsonb_build_object('kind','mixed_neutral_v1','rowsSha256',file_rows_hash,'artifactSha256',file_hash));
 RETURN public.gridex_read_invoice_file_intent_v2(p_company_id,p_actor_user_id,p_billing_month,p_intent_id,'file_export',p_environment,selected)
   || '{"replayed":false}'::jsonb;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_prepare_mixed_invoice_month_file_v2(uuid,text,text,uuid,uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_prepare_mixed_invoice_month_file_v2(uuid,text,text,uuid,uuid,jsonb,jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION public.gridex_prepare_mixed_invoice_month_file_v1(uuid,text,text,uuid,uuid,jsonb) FROM service_role;

COMMIT;
