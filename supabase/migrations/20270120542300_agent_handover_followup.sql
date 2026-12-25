-- r4456: NY.53, NY.58. Lägesbild vid överlämning, även efter kvittering.
-- Inga kunduppgifter lämnas ut. En träff ger ingen behörighet att sända.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.gridex_agent_handover_followup_v1(
  p_company_id uuid, p_relation_id uuid, p_actor_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  mandate public.tenant_counterparty_relations;
  summary jsonb;
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_handover_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT r.* INTO mandate FROM public.tenant_counterparty_relations r
    JOIN public.ediel_agent_handover_tasks t ON t.company_id=r.company_id AND t.relation_id=r.id
      AND t.environment=r.environment AND t.valid_to=r.valid_to
    WHERE r.company_id=p_company_id AND r.id=p_relation_id AND r.relation_type='ediel_transport_agent';
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- När posten lagrats efter avslutet får den tidigare ankomsten från
  -- mottagningsbeviset företräde. Originalet måste tillhöra samma bolag.
  WITH originals AS NOT MATERIALIZED (
    SELECT m.id, coalesce((a.evidence->>'assignmentAt')::timestamptz,a.observed_at,m.message_received_at) AS received_at
    FROM public.ediel_messages m
    LEFT JOIN gridex_ediel_technical_ack.sources a
      ON a.source_message_id=m.id AND a.company_id=m.company_id AND a.environment=m.environment
    WHERE m.company_id=mandate.company_id AND m.environment=mandate.environment AND m.direction='inbound'
  )
  -- En sändning kan vänta på både ett affärssvar och en kvittens.
  -- Två kvittenser på samma original räknas som ett väntande meddelande.
  SELECT jsonb_build_object(
    'pendingBusiness',(
      SELECT count(*) FROM public.ediel_business_expectations e
      JOIN public.ediel_messages m ON m.company_id=e.company_id AND m.environment=e.environment AND m.id=e.source_message_id
      WHERE e.company_id=mandate.company_id AND e.environment=mandate.environment
        AND e.status IN ('pending','timeout','manual_review') AND e.fulfilled_by_message_id IS NULL
        AND m.direction='outbound' AND m.message_sent_at>=mandate.valid_from AND m.message_sent_at<mandate.valid_to),
    'heldReplies',(
      SELECT count(DISTINCT r.subject_key) FROM public.ediel_rule_reviews r
      JOIN originals m ON m.id=CASE WHEN r.input_refs->>'edielMessageId' ~*
        '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN (r.input_refs->>'edielMessageId')::uuid END
      WHERE r.company_id=mandate.company_id AND r.environment=mandate.environment
        AND r.rule_id='KQ7' AND r.subject_type='held_reply' AND r.status IN ('action_required','late')
        AND m.received_at>=mandate.valid_from AND m.received_at<mandate.valid_to),
    'awaitingAck',(
      SELECT count(*) FROM public.ediel_messages m
      WHERE m.company_id=mandate.company_id AND m.environment=mandate.environment AND m.direction='outbound'
        AND m.message_sent_at>=mandate.valid_from AND m.message_sent_at<mandate.valid_to
        AND ((m.requires_contrl AND m.contrl_status='pending') OR (m.requires_aperak AND m.aperak_status='pending')
          OR m.utilts_err_status='pending')),
    'replyQueue',(
      SELECT count(DISTINCT reply.id) FROM public.ediel_outbox o
      JOIN public.ediel_messages reply ON reply.company_id=o.company_id AND reply.environment=o.environment AND reply.id=o.ediel_message_id
      JOIN originals m ON m.id=o.source_message_id AND m.id=reply.related_message_id
      WHERE o.company_id=mandate.company_id AND o.environment=mandate.environment AND o.status NOT IN ('sent','superseded')
        AND reply.direction='outbound' AND reply.status<>'cancelled'
        AND (reply.message_family IN ('CONTRL','APERAK','UTILTS_ERR')
          OR (reply.message_family='UTILTS' AND upper(btrim(reply.message_code))='ERR'))
        AND m.received_at>=mandate.valid_from AND m.received_at<mandate.valid_to),
    'readingRequests',(
      SELECT count(*) FROM public.grid_owner_data_requests d
      WHERE d.company_id=mandate.company_id AND d.status='sent' AND d.request_scope IN ('meter_values','billing_underlay')
        AND EXISTS(SELECT FROM public.ediel_messages m WHERE m.company_id=d.company_id AND m.environment=mandate.environment
          AND m.grid_owner_data_request_id=d.id AND m.direction='outbound' AND m.message_family='UTILTS' AND m.message_code='E73'
          AND m.message_sent_at>=mandate.valid_from AND m.message_sent_at<mandate.valid_to)),
    -- En pågående leverans blir inte avslutad av att ombudet byts ut.
    -- Kräv ett källmeddelande i rätt miljö. Datum avser svensk kalender.
    'activeSupplies',(
      SELECT count(*) FROM public.customer_supply_periods s
      JOIN originals m ON m.id=s.source_message_id
      WHERE s.company_id=mandate.company_id AND s.status IN ('active','confirmed_by_grid_owner','ending')
        AND m.received_at<mandate.valid_to
        AND coalesce(s.market_start_at,coalesce(s.actual_start_date,s.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm')<mandate.valid_to
        AND coalesce(s.market_end_at,(coalesce(s.actual_end_date,s.end_date)+1)::timestamp AT TIME ZONE 'Europe/Stockholm','infinity'::timestamptz)>mandate.valid_to)
  ) INTO summary;
  RETURN summary;
END $$;
REVOKE ALL ON FUNCTION public.gridex_agent_handover_followup_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_agent_handover_followup_v1(uuid,uuid,uuid) TO service_role;
COMMIT;
