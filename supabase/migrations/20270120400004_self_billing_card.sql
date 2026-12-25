-- NY.65, NY.67. Return the current statements and the complete issued history.
BEGIN;
SET LOCAL check_function_bodies = on;
CREATE FUNCTION public.ediel_self_billing_card_v1(p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.read') IS NOT TRUE
  OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.read') IS NOT TRUE
  OR NOT EXISTS (SELECT FROM public.customers c WHERE c.company_id=p_company_id AND c.id=p_customer_id)
 THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501'; END IF;
 IF (public.gridex_protected_customer_access_v1(p_company_id,p_actor_user_id,p_customer_id,'invoice') IN ('none','allowed')) IS NOT TRUE
 THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501'; END IF;

 RETURN jsonb_build_object(
  'statements',(SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'companyId',s.company_id,'customerId',s.customer_id,'periodMonth',s.period_month,
    'facilityId',coalesce(m.ediel_metering_point_id,m.metering_point_id),'invoiceable',s.invoiceable,
    'totalOre',((s.result->>'amountSekIncVat')::numeric*100)::bigint::text,
    'holds',s.holds,'issued',EXISTS (SELECT FROM gridex_production_settings.self_billing_documents d
      WHERE d.company_id=s.company_id AND d.customer_id=s.customer_id AND d.statement_id=s.id),
    'cancellation',s.basis->>'cancelled'='true' AND EXISTS (
      SELECT FROM public.customer_supply_periods p
      JOIN gridex_received_sources.supply_object_effect_receipts e ON e.company_id=p.company_id
        AND e.source_message_id::text=p.metadata->>'startCancellationSource'
      JOIN gridex_production_settings.self_billing_documents d ON d.company_id=p.company_id AND d.customer_id=p.customer_id
      JOIN gridex_production_settings.compensation_statements old
       ON (old.company_id,old.customer_id,old.id)=(d.company_id,d.customer_id,d.statement_id)
      WHERE d.company_id=s.company_id AND d.customer_id=s.customer_id
       AND old.period_month=s.period_month AND old.supply_period_id=s.supply_period_id
       AND p.id=s.supply_period_id AND p.status='cancelled' AND p.source_process='production_receipt_obligation'
       AND e.object_scope->>'objectId'=d.document#>>'{point,facilityId}'
       AND e.effect_text::jsonb#>>'{plan,kind}'='cancel_receipt'
       AND e.effect_text::jsonb#>>'{plan,originalId}'=p.source_message_id::text
       AND d.kind<>'credit' AND NOT EXISTS (
         SELECT FROM gridex_production_settings.self_billing_documents later
         JOIN gridex_production_settings.compensation_statements other
           ON other.company_id=later.company_id AND other.customer_id=later.customer_id AND other.id=later.statement_id
         WHERE later.company_id=d.company_id AND later.customer_id=d.customer_id AND later.sequence_number>d.sequence_number
           AND other.supply_period_id=s.supply_period_id AND other.period_month=s.period_month))
    ) ORDER BY s.period_month DESC,s.id),'[]')
    FROM gridex_production_settings.compensation_statements s
    LEFT JOIN public.metering_points m ON (m.company_id,m.customer_id,m.id)=(s.company_id,s.customer_id,s.metering_point_id)
    WHERE s.company_id=p_company_id AND s.customer_id=p_customer_id
     AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements n
       WHERE n.company_id=s.company_id AND n.customer_id=s.customer_id AND n.supersedes_id=s.id)),
  'documents',(SELECT coalesce(jsonb_agg(d.document ORDER BY d.sequence_number DESC),'[]')
    FROM gridex_production_settings.self_billing_documents d WHERE d.company_id=p_company_id AND d.customer_id=p_customer_id),
  'responses',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'companyId',r.company_id,'customerId',r.customer_id,
     'documentId',r.document_id,'response',r.response,'receivedOn',r.received_on) ORDER BY r.seq DESC),'[]')
    FROM gridex_production_settings.self_billing_responses r WHERE r.company_id=p_company_id AND r.customer_id=p_customer_id)
 );
END $$;
REVOKE ALL ON FUNCTION public.ediel_self_billing_card_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_self_billing_card_v1(uuid,uuid,uuid) TO service_role;
COMMIT;
