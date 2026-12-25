-- NY.32. Gallra avstämningens arbetskopior. Original och kvitton har egna bevarandebeslut.
BEGIN;
CREATE FUNCTION public.gridex_ai_retention_v1(p_company uuid,p_preview boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 today date:=(statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
 item public.ai_list_imports%rowtype;
 eligible integer:=0;
 purged integer:=0;
 held integer:=0;
BEGIN
 IF p_company IS NULL OR p_preview IS NULL THEN RAISE EXCEPTION 'ai_retention_scope_required'; END IF;
 FOR item IN SELECT i.* FROM public.ai_list_imports i
  WHERE i.company_id=p_company AND i.list_type='AI' AND i.raw_payload IS NOT NULL AND i.retention_until<=today
  ORDER BY i.retention_until,i.id FOR UPDATE OF i SKIP LOCKED LOOP
  -- Importens datum får inte tidigareläggas genom en ändring i arbetskopian.
  IF item.status NOT IN ('matched','review_required') OR NOT EXISTS(
    SELECT FROM gridex_ai_processing.reconciliation_receipts r
    JOIN gridex_ai_purpose_sources.origins o ON o.company_id=r.company_id AND o.decision_id=r.processing_decision_id
    JOIN gridex_ai_purpose_sources.artifacts a ON a.company_id=o.company_id AND a.id=o.artifact_id
    WHERE r.company_id=p_company AND r.import_id=item.id AND r.source_message_id=item.source_ediel_message_id
      AND r.processing_decision_id=item.processing_decision_id AND r.result->>'rowCount'=item.row_count::text
      AND r.source_payload_hash=encode(sha256(convert_to(item.raw_payload,'UTF8')),'hex')
      AND a.claims->>'listType'='AI' AND a.claims->>'purpose'='ediel_list_reconciliation'
      AND a.claims->>'retentionUntil'=to_char(item.retention_until,'YYYY-MM-DD')
  ) THEN held:=held+1; CONTINUE; END IF;
  PERFORM FROM public.ai_list_import_rows WHERE company_id=p_company AND import_id=item.id ORDER BY id FOR UPDATE;
  PERFORM FROM public.ai_list_discrepancies WHERE company_id=p_company AND import_id=item.id ORDER BY id FOR UPDATE;
  PERFORM FROM public.customers c JOIN public.ai_list_import_rows r ON r.matched_customer_id=c.id AND r.company_id=c.company_id
    WHERE r.company_id=p_company AND r.import_id=item.id ORDER BY c.id FOR SHARE OF c;
  IF (SELECT count(*) FROM public.ai_list_import_rows WHERE company_id=p_company AND import_id=item.id)<>item.row_count
   OR EXISTS(SELECT FROM public.ai_list_discrepancies d WHERE d.company_id=p_company AND d.import_id=item.id
     AND (d.status NOT IN ('rejected','resolved') OR d.resolved_at IS NULL OR d.resolved_by IS NULL
       OR d.resolution IS NULL OR (d.resolution<>'rejected' AND d.applied_at IS NULL)))
   OR EXISTS(SELECT FROM public.ai_list_import_rows r LEFT JOIN public.customers c
     ON c.company_id=r.company_id AND c.id=r.matched_customer_id
     WHERE r.company_id=p_company AND r.import_id=item.id AND r.matched_customer_id IS NOT NULL
       AND (c.legal_hold IS NOT FALSE OR EXISTS(SELECT FROM public.customer_legal_records l
         WHERE l.company_id=p_company AND l.customer_id=c.id AND l.legal_hold)))
  THEN held:=held+1; CONTINUE; END IF;
  eligible:=eligible+1;
  IF p_preview THEN CONTINUE; END IF;
  UPDATE public.ai_list_discrepancies SET current_values='{}',imported_values='{}',proposed_values='{}',resolution_note=NULL
   WHERE company_id=p_company AND import_id=item.id;
  UPDATE public.ai_list_import_rows SET raw_columns='{}',metering_point_external_id=NULL,matched_metering_point_id=NULL,
    matched_customer_id=NULL,matched_customer_site_id=NULL WHERE company_id=p_company AND import_id=item.id;
  UPDATE public.ai_list_imports SET raw_payload=NULL,filename=NULL,updated_at=now(),
    metadata=jsonb_build_object('purgedAt',now(),'retentionUntil',item.retention_until,'reconciliationOnly',true)
    WHERE company_id=p_company AND id=item.id;
  purged:=purged+1;
 END LOOP;
 RETURN jsonb_build_object('eligible',eligible,'purged',purged,'held',held);
END $$;
REVOKE ALL ON FUNCTION public.gridex_ai_retention_v1(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ai_retention_v1(uuid,boolean) TO service_role;
COMMIT;
