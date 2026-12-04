-- GDPR art. 18 on the remaining outbound channels (owner decision 2026-12-02,
-- docs/gdpr/erasure-flow.md): a restricted customer's data is not sent on.
-- Uses the existing predicate gridex_customer_processing_restricted_v1
-- (20261203020040) and the hold pattern of 20261203020050/020070: the item is
-- held, the rest of the batch continues, and the check is repeated right
-- before transfer.
--
-- 1. Partner export (billing_export_run_items -> partner_exports, operation
--    partner_export). gridex_queue_billing_export_run holds an item of a
--    restricted customer with export_status 'restricted_review' (and its
--    partner row with status 'restricted_review') instead of inserting a
--    partner row, which the 020050 insert guard refused for the whole run.
--    The send path runs the queue step immediately before the partner call,
--    so an item queued before the restriction is held there. When the
--    restriction no longer covers partner_export, the next queue step queues
--    the held item as usual. Sent/acknowledged items are never touched.
-- 2. Ediel outbox (ediel_outbound), grid-owner e-mail (manual_email_outbox ->
--    grid_owner_information_requests.customer_id, communications) and outgoing
--    webhooks (webhook_deliveries -> domain_events.subject_customer_id;
--    partner_api subscriptions = partner_export, other subscriptions =
--    communications). The send paths ask
--    gridex_outbound_item_processing_restricted_v1 immediately before
--    transport and hold the row as status 'blocked_tenant_state' with
--    blocked_reason 'customer_processing_restricted' (same marker as the
--    customer e-mail outbox).
-- 3. gridex_release_customer_restriction_outbound_holds_v1 returns such rows
--    to 'queued' when the restriction no longer covers them. It runs after a
--    restriction changes (lift, reassessment) and after an art. 18.2
--    exception is documented. Rows that existing send guards refuse stay
--    held; a release never fails the lift.
-- All lookups are bound to p_company_id. Functions are SECURITY DEFINER with
-- EXECUTE for service_role only; audit rows carry ids and counts only.

-- 1. Partner export ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.gridex_queue_billing_export_run(p_company_id uuid, p_export_run_id uuid, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare v_run public.billing_export_runs%rowtype; v_item public.billing_export_run_items%rowtype;
v_partner public.partner_exports%rowtype; v_key text; v_queued integer:=0; v_skipped integer:=0; v_blocked integer:=0;
v_held integer:=0;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_export_run_id::text||':queue',0));
  select * into v_run from public.billing_export_runs where id=p_export_run_id and company_id=p_company_id for update;
  if not found then raise exception using errcode='P0002',message='billing_export_run_not_found'; end if;
  for v_item in select * from public.billing_export_run_items
    where company_id=p_company_id and billing_export_run_id=p_export_run_id order by created_at,id for update
  loop
    if v_item.status not in ('ready','ready_for_retry') then v_blocked:=v_blocked+1; continue; end if;
    if not exists(select 1 from public.billing_export_readiness_v r where r.company_id=p_company_id and r.billing_underlay_id=v_item.billing_underlay_id and r.is_exportable) then
      update public.billing_export_run_items set status='blocked',readiness_status='blocked',export_status='blocked',
        blocker_reasons=coalesce(blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code','canonical_export_readiness_failed','severity','blocked')),
        last_error='Canonical exportreadiness blockerar raden.',failed_at=now(),updated_at=now() where id=v_item.id;
      v_blocked:=v_blocked+1; continue;
    end if;
    if v_item.customer_id is null then raise exception using errcode='23514',message='export_item_customer_required'; end if;
    -- GDPR art. 18: hold (not drop) the item of a restricted customer; the run continues.
    if v_item.export_status not in ('sent','acknowledged')
       and public.gridex_customer_processing_restricted_v1(p_company_id,v_item.customer_id,'partner_export') then
      update public.billing_export_run_items set export_status='restricted_review',last_error='customer_processing_restricted',
        queued_at=null,updated_at=now() where id=v_item.id and company_id=p_company_id;
      if v_item.partner_export_id is not null then
        update public.partner_exports set status='restricted_review',failure_reason='customer_processing_restricted',
          updated_at=now(),updated_by=p_actor_user_id
        where id=v_item.partner_export_id and company_id=p_company_id and status not in ('sent','acknowledged');
      end if;
      if v_item.export_status is distinct from 'restricted_review' then
        insert into public.audit_logs (actor_user_id, actor_type, system_actor, company_id, entity_type, entity_id, action, metadata)
        values (p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
          case when p_actor_user_id is null then 'gridex_gdpr_restriction_guard' end, p_company_id,
          'billing_export_run_item', v_item.id::text, 'partner_export.restriction_held',
          jsonb_build_object('billing_export_run_id',p_export_run_id,'customer_id',v_item.customer_id,'operation','partner_export'));
      end if;
      v_held:=v_held+1; continue;
    end if;
    if v_item.export_status in ('queued','sent','acknowledged') then v_skipped:=v_skipped+1; continue; end if;
    v_key:=coalesce(nullif(v_item.idempotency_key,''),'billing-export-run-item:'||v_item.id::text);
    if v_item.partner_export_id is not null then
      select * into v_partner from public.partner_exports
       where id=v_item.partner_export_id and company_id=p_company_id for update;
      if not found then
        select * into v_partner from public.partner_exports
         where company_id=p_company_id and idempotency_key=v_key for update;
      end if;
    else
      select * into v_partner from public.partner_exports
       where company_id=p_company_id and idempotency_key=v_key for update;
    end if;
    if not found then
      insert into public.partner_exports(company_id,customer_id,site_id,metering_point_id,billing_underlay_id,export_kind,target_system,status,
        payload,external_reference,export_batch_key,idempotency_key,adapter_key,payload_version,queued_at,created_by,updated_by)
      values(p_company_id,v_item.customer_id,v_item.site_id,v_item.metering_point_id,v_item.billing_underlay_id,'billing_underlay',v_run.target_system,'queued',
        jsonb_build_object('adapterPayload',v_item.adapter_payload_snapshot,'exportRunId',p_export_run_id,'exportRunItemId',v_item.id)||coalesce(v_item.payload_snapshot,'{}'::jsonb),
        coalesce(v_item.external_reference,'BILLING-'||upper(left(v_item.id::text,8))),p_export_run_id::text,v_key,
        coalesce(v_item.adapter_key,'gridex_billing_partner_v1'),coalesce(v_item.payload_version,'partner_export_v4c'),now(),p_actor_user_id,p_actor_user_id)
      returning * into v_partner;
    else
      update public.partner_exports set status='queued',
        payload=jsonb_build_object('adapterPayload',v_item.adapter_payload_snapshot,'exportRunId',p_export_run_id,'exportRunItemId',v_item.id)||coalesce(v_item.payload_snapshot,'{}'::jsonb),
        queued_at=now(),sent_at=null,failed_at=null,failure_reason=null,response_payload=null,
        updated_at=now(),updated_by=p_actor_user_id where id=v_partner.id returning * into v_partner;
    end if;
    update public.billing_export_run_items set export_status='queued',partner_result_type='none',partner_export_id=v_partner.id,idempotency_key=v_key,
      queued_at=now(),sent_at=null,failed_at=null,last_error=null,updated_at=now() where id=v_item.id;
    v_queued:=v_queued+1;
  end loop;
  perform public.gridex_refresh_billing_export_run(p_company_id,p_export_run_id);
  return jsonb_build_object('queued',v_queued,'skipped',v_skipped,'blocked',v_blocked,'restrictionHeld',v_held);
end $$;
REVOKE ALL ON FUNCTION public.gridex_queue_billing_export_run(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_queue_billing_export_run(uuid, uuid, uuid) TO service_role;

-- 2. Send-time check for outbox rows ------------------------------------------

-- Customer and restriction operation of one outbound row, bound to the company.
CREATE FUNCTION public.gridex_outbound_item_restriction_target_v1(p_company_id uuid, p_channel text, p_item_id uuid,
  OUT customer_id uuid, OUT operation text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_company_id IS NULL OR p_item_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'outbound_restriction_item_invalid';
  END IF;
  IF p_channel = 'ediel_outbox' THEN
    SELECT m.customer_id, 'ediel_outbound' INTO customer_id, operation
    FROM public.ediel_outbox o
    LEFT JOIN public.ediel_messages m ON m.id = o.ediel_message_id AND m.company_id = p_company_id
    WHERE o.id = p_item_id AND o.company_id = p_company_id;
  ELSIF p_channel = 'manual_email_outbox' THEN
    SELECT r.customer_id, 'communications' INTO customer_id, operation
    FROM public.manual_email_outbox o
    LEFT JOIN public.grid_owner_information_requests r ON r.id = o.request_id AND r.company_id = p_company_id
    WHERE o.id = p_item_id AND o.company_id = p_company_id;
  ELSIF p_channel = 'webhook_deliveries' THEN
    SELECT e.subject_customer_id,
      CASE WHEN lower(coalesce(s.metadata ->> 'source', '')) = 'partner_api' THEN 'partner_export' ELSE 'communications' END
    INTO customer_id, operation
    FROM public.webhook_deliveries d
    LEFT JOIN public.domain_events e ON e.id = d.domain_event_id AND e.company_id = p_company_id
    LEFT JOIN public.webhook_subscriptions s ON s.id = d.webhook_subscription_id AND s.company_id = p_company_id
    WHERE d.id = p_item_id AND d.company_id = p_company_id;
  ELSE
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'outbound_restriction_channel_unknown';
  END IF;
  IF operation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'outbound_restriction_item_not_found';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_outbound_item_restriction_target_v1(uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- True when an art. 18 restriction stops the row. Unknown row/channel raises (fail closed).
CREATE FUNCTION public.gridex_outbound_item_processing_restricted_v1(p_company_id uuid, p_channel text, p_item_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE t record;
BEGIN
  t := public.gridex_outbound_item_restriction_target_v1(p_company_id, p_channel, p_item_id);
  RETURN public.gridex_customer_processing_restricted_v1(p_company_id, t.customer_id, t.operation);
END $$;
REVOKE ALL ON FUNCTION public.gridex_outbound_item_processing_restricted_v1(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_outbound_item_processing_restricted_v1(uuid, text, uuid) TO service_role;

-- 3. Release after lift / exception -------------------------------------------

CREATE FUNCTION public.gridex_release_customer_restriction_outbound_holds_v1(p_company_id uuid, p_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_row record;
  v_released integer := 0;
  v_kept integer := 0;
BEGIN
  IF p_company_id IS NULL OR p_customer_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'outbound_restriction_release_invalid';
  END IF;
  FOR v_row IN
    SELECT 'ediel_outbox'::text AS channel, o.id FROM public.ediel_outbox o
      JOIN public.ediel_messages m ON m.id = o.ediel_message_id AND m.company_id = p_company_id
      WHERE o.company_id = p_company_id AND m.customer_id = p_customer_id
        AND o.status = 'blocked_tenant_state' AND o.blocked_reason = 'customer_processing_restricted'
    UNION ALL
    SELECT 'manual_email_outbox', o.id FROM public.manual_email_outbox o
      JOIN public.grid_owner_information_requests r ON r.id = o.request_id AND r.company_id = p_company_id
      WHERE o.company_id = p_company_id AND r.customer_id = p_customer_id
        AND o.status = 'blocked_tenant_state' AND o.blocked_reason = 'customer_processing_restricted'
    UNION ALL
    SELECT 'webhook_deliveries', d.id FROM public.webhook_deliveries d
      JOIN public.domain_events e ON e.id = d.domain_event_id AND e.company_id = p_company_id
      WHERE d.company_id = p_company_id AND e.subject_customer_id = p_customer_id
        AND d.status = 'blocked_tenant_state' AND d.blocked_reason = 'customer_processing_restricted'
  LOOP
    IF public.gridex_outbound_item_processing_restricted_v1(p_company_id, v_row.channel, v_row.id) THEN
      v_kept := v_kept + 1;
      CONTINUE;
    END IF;
    BEGIN
      IF v_row.channel = 'ediel_outbox' THEN
        UPDATE public.ediel_outbox SET status = 'queued', blocked_reason = NULL, blocked_at = NULL, updated_at = now()
        WHERE id = v_row.id AND company_id = p_company_id AND status = 'blocked_tenant_state';
      ELSIF v_row.channel = 'manual_email_outbox' THEN
        UPDATE public.manual_email_outbox SET status = 'queued', blocked_reason = NULL, blocked_at = NULL,
          next_attempt_at = now(), updated_at = now()
        WHERE id = v_row.id AND company_id = p_company_id AND status = 'blocked_tenant_state';
      ELSE
        UPDATE public.webhook_deliveries SET status = 'queued', blocked_reason = NULL, blocked_at = NULL,
          next_attempt_at = now(), updated_at = now()
        WHERE id = v_row.id AND company_id = p_company_id AND status = 'blocked_tenant_state';
      END IF;
      v_released := v_released + 1;
    EXCEPTION WHEN OTHERS THEN
      -- An existing send guard refuses the row: it stays held for manual review.
      v_kept := v_kept + 1;
    END;
  END LOOP;
  IF v_released > 0 THEN
    INSERT INTO public.audit_logs (actor_user_id, actor_type, system_actor, company_id, entity_type, entity_id, action, metadata)
    VALUES (NULL, 'system', 'gridex_gdpr_restriction_guard', p_company_id, 'customer', p_customer_id::text,
      'outbound.restriction_released', jsonb_build_object('released', v_released, 'kept', v_kept));
  END IF;
  RETURN jsonb_build_object('released', v_released, 'kept', v_kept);
END $$;
REVOKE ALL ON FUNCTION public.gridex_release_customer_restriction_outbound_holds_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_release_customer_restriction_outbound_holds_v1(uuid, uuid) TO service_role;

CREATE FUNCTION public.gridex_customer_restriction_release_outbound_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_customer uuid;
BEGIN
  IF TG_TABLE_NAME = 'customer_processing_restrictions' THEN
    v_customer := NEW.customer_id;
  ELSE
    SELECT r.customer_id INTO v_customer FROM public.customer_processing_restrictions r
    WHERE r.id = NEW.restriction_id AND r.company_id = NEW.company_id;
  END IF;
  IF v_customer IS NOT NULL THEN
    PERFORM public.gridex_release_customer_restriction_outbound_holds_v1(NEW.company_id, v_customer);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_restriction_release_outbound_tg_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER zzz_gdpr_release_outbound_holds AFTER UPDATE ON public.customer_processing_restrictions
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_restriction_release_outbound_tg_v1();
CREATE TRIGGER zzz_gdpr_release_outbound_holds AFTER INSERT ON public.customer_processing_restriction_exceptions
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_restriction_release_outbound_tg_v1();
