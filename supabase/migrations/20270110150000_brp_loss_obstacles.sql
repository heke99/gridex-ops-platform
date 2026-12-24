-- B01, J05. Behåll den ursprungliga beräkningen för spårbarhet. Bara
-- status open ger fristbevakning och undantag från månadsspärren för Z09B.
BEGIN;
ALTER TABLE public.ediel_brp_loss_notices
  ADD COLUMN obstacle_reason text,
  ADD COLUMN obstacle_at timestamptz,
  ADD COLUMN obstacle_reference text,
  ADD COLUMN obstacle_by uuid REFERENCES auth.users(id),
  DROP CONSTRAINT ediel_brp_loss_notices_status_check,
  ADD CONSTRAINT ediel_brp_loss_notices_status_check CHECK (status IN ('open','restored','overdue','interrupted')),
  ADD CONSTRAINT ediel_brp_loss_obstacle_check CHECK (
    CASE WHEN status='interrupted' THEN
      obstacle_reason IS NOT NULL AND obstacle_reason IN ('liquidation','payments_suspended','bankruptcy','waiver')
      AND obstacle_at IS NOT NULL AND isfinite(obstacle_at) AND obstacle_at<=restore_due_at
      AND obstacle_reference IS NOT NULL AND obstacle_reference ~ '[^[:space:]]'
      AND obstacle_by IS NOT NULL AND restored_at IS NULL AND restored_event_id IS NULL AND restored_effective_from IS NULL
    ELSE obstacle_reason IS NULL AND obstacle_at IS NULL AND obstacle_reference IS NULL AND obstacle_by IS NULL END
  );

CREATE FUNCTION public.ediel_interrupt_brp_loss_v1(
  p_company_id uuid, p_actor_user_id uuid, p_loss_id uuid, p_reason text,
  p_occurred_at timestamptz, p_evidence_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  loss public.ediel_brp_loss_notices;
  point public.metering_points;
  evidence text := btrim(p_evidence_reference);
  changed_at timestamptz;
  result jsonb;
BEGIN
  IF NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id=p_company_id
       AND m.user_id=p_actor_user_id AND m.status='active' AND m.is_active AND m.accepted_at IS NOT NULL)
     OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'communication.write') IS NOT TRUE THEN
    RAISE EXCEPTION 'brp_loss_actor_forbidden' USING ERRCODE='42501';
  END IF;
  -- Samma lås som bevakningen. Ett gammalt bevakningsresultat kan därmed
  -- inte åsidosätta ett redan registrerat hinder.
  SELECT * INTO loss FROM public.ediel_brp_loss_notices WHERE company_id=p_company_id AND id=p_loss_id FOR UPDATE;
  IF NOT FOUND OR loss.status NOT IN ('open','interrupted') THEN
    RAISE EXCEPTION 'brp_loss_not_open' USING ERRCODE='55000';
  END IF;
  SELECT * INTO point FROM public.metering_points WHERE company_id=p_company_id AND id=loss.metering_point_id FOR SHARE;
  IF NOT FOUND OR (gridex_protected_customers.is_protected_v1(p_company_id,point.customer_id)
      AND public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.protected_identity.manage') IS NOT TRUE) THEN
    RAISE EXCEPTION 'brp_loss_actor_forbidden' USING ERRCODE='42501';
  END IF;
  changed_at := clock_timestamp();
  IF p_reason IS NULL OR p_reason NOT IN ('liquidation','payments_suspended','bankruptcy','waiver')
    OR evidence IS NULL OR evidence !~ '[^[:space:]]'
    OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at) OR p_occurred_at>loss.restore_due_at
    OR (loss.environment='production' AND p_occurred_at>changed_at) THEN
    RAISE EXCEPTION 'brp_loss_obstacle_invalid' USING ERRCODE='22023';
  END IF;
  result := jsonb_build_object('lossId',loss.id,'dueAt',NULL,'obstacleReason',p_reason);
  IF loss.status='interrupted' THEN
    IF (loss.obstacle_reason,loss.obstacle_at,loss.obstacle_reference) IS DISTINCT FROM
       (p_reason,p_occurred_at,evidence) THEN
      RAISE EXCEPTION 'brp_loss_obstacle_conflict' USING ERRCODE='55000';
    END IF;
    RETURN result || jsonb_build_object('status','existing');
  END IF;

  UPDATE public.ediel_brp_loss_notices SET status='interrupted', obstacle_reason=p_reason,
    obstacle_at=p_occurred_at, obstacle_reference=evidence, obstacle_by=p_actor_user_id, updated_at=changed_at
    WHERE company_id=p_company_id AND id=loss.id;

  UPDATE public.customer_operation_tasks SET status='cancelled',resolved_at=changed_at,
    updated_at=changed_at,updated_by=p_actor_user_id
    WHERE company_id=p_company_id AND task_type='ediel_brp_loss_restore' AND metadata->>'sourceId'=loss.id::text
      AND status IN ('open','in_progress','blocked','action_required');
  INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,
    status,priority,title,description,due_at,metadata,created_by)
  VALUES (p_company_id,point.customer_id,point.site_id,point.id,'ediel_brp_loss_obstacle',
    'open','critical','Hinder mot återställning av balansansvar',
    'Kontrollera anmälan, nätområde och berörda parter omgående. Dokumentera besked och mottagning för anläggningen.',
    greatest(loss.notified_at,p_occurred_at),
    jsonb_build_object('sourceId',loss.id,'environment',loss.environment,'ruleId',loss.rule_id,
      'editionHash',loss.edition_hash,'obstacleReason',p_reason,'obstacleAt',p_occurred_at,
      'createdBy','ediel_brp_loss_registry'),p_actor_user_id);
  INSERT INTO public.audit_logs(actor_user_id,actor_type,company_id,entity_type,entity_id,action,
    previous_status,new_status,metadata)
  VALUES (p_actor_user_id,'user',p_company_id,'ediel_brp_loss_notice',loss.id::text,
    'ediel_brp_loss_interrupted',loss.status,'interrupted',
    jsonb_build_object('environment',loss.environment,'meteringPointId',point.id,'ruleId',loss.rule_id,
      'editionHash',loss.edition_hash,'notifiedAt',loss.notified_at,'originalDueAt',loss.restore_due_at,
      'obstacleReason',p_reason,'obstacleAt',p_occurred_at,'evidenceReference',evidence));
  RETURN result || jsonb_build_object('status','interrupted');
END
$$;

-- Ett enda anrop för besked med hinder. Om underlaget är ogiltigt rullas
-- även registreringen och dess återställningsuppgift tillbaka.
CREATE FUNCTION public.ediel_register_brp_loss_v2(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_metering_point_id uuid,
  p_notified_at timestamptz, p_source_reference text, p_source_sha256 text,
  p_due_at timestamptz, p_rule_id text, p_edition_hash text, p_period_mode text,
  p_reason text, p_occurred_at timestamptz, p_evidence_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  registered jsonb;
  interrupted jsonb;
BEGIN
  registered := public.ediel_register_brp_loss_v1(p_company_id,p_actor_user_id,p_environment,p_metering_point_id,
    p_notified_at,p_source_reference,p_source_sha256,p_due_at,p_rule_id,p_edition_hash,p_period_mode);
  IF p_reason IS NULL AND p_occurred_at IS NULL AND p_evidence_reference IS NULL THEN
    RETURN registered;
  END IF;
  interrupted := public.ediel_interrupt_brp_loss_v1(p_company_id,p_actor_user_id,(registered->>'lossId')::uuid,
    p_reason,p_occurred_at,p_evidence_reference);
  RETURN registered || (interrupted - 'status');
END
$$;
REVOKE ALL ON FUNCTION public.ediel_interrupt_brp_loss_v1(uuid,uuid,uuid,text,timestamptz,text),
  public.ediel_register_brp_loss_v2(uuid,uuid,text,uuid,timestamptz,text,text,timestamptz,text,text,text,text,timestamptz,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_interrupt_brp_loss_v1(uuid,uuid,uuid,text,timestamptz,text),
  public.ediel_register_brp_loss_v2(uuid,uuid,text,uuid,timestamptz,text,text,timestamptz,text,text,text,text,timestamptz,text)
  TO service_role;
COMMIT;
