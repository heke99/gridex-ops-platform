-- Reconcile operator tasks from linked routing evidence only.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A successful check must remain authoritative even when there is no task yet.
-- Keep no payload here, only the scoped identity and references to its evidence.
CREATE SCHEMA gridex_route_cases;
REVOKE ALL ON SCHEMA gridex_route_cases FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA gridex_route_cases TO service_role;
CREATE TABLE gridex_route_cases.last_decision (
  company_id uuid NOT NULL,
  route_key bytea NOT NULL,
  recorded_at timestamptz NOT NULL,
  log_id uuid NOT NULL,
  validation_id uuid NOT NULL,
  passed boolean NOT NULL,
  PRIMARY KEY (company_id,route_key)
);
ALTER TABLE gridex_route_cases.last_decision ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_route_cases.last_decision FROM PUBLIC, anon, authenticated;
GRANT SELECT,INSERT,UPDATE ON gridex_route_cases.last_decision TO service_role;
CREATE POLICY route_checks_service ON gridex_route_cases.last_decision TO service_role USING (true) WITH CHECK (true);

-- The engine writes a decision log and a separate validation row before
-- attempting to write each blocking reason. Only the exact linked pair is
-- usable. A warning, failed read or unlinked fallback cannot close a task.
CREATE FUNCTION public.gridex_route_case_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  closing boolean := TG_TABLE_NAME = 'ediel_routing_decisions';
  log_id uuid;
  entry public.route_decision_logs%ROWTYPE;
  validation public.ediel_routing_decisions%ROWTYPE;
  existing public.customer_operation_tasks%ROWTYPE;
  scope jsonb;
  changed_at timestamptz := clock_timestamp();
BEGIN
  IF closing THEN
    log_id := NEW.route_decision_log_id;
  ELSE
    log_id := (NEW.metadata->>'routeDecisionLogId')::uuid;
  END IF;
  SELECT * INTO entry FROM public.route_decision_logs l WHERE l.company_id = NEW.company_id AND l.id = log_id;
  IF NOT FOUND OR entry.environment NOT IN ('test','production')
    OR nullif(entry.business_process,'') IS NULL OR nullif(entry.route_scope,'') IS NULL
    OR nullif(entry.message_family,'') IS NULL OR nullif(entry.message_code,'') IS NULL THEN RETURN NEW; END IF;
  BEGIN
    SELECT * INTO STRICT validation FROM public.ediel_routing_decisions v
    WHERE v.company_id = entry.company_id AND v.route_decision_log_id = log_id;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NEW;
  END;
  IF validation.is_dry_run OR entry.source_payload @> '{"dryRun":true}'
    OR validation.direction IS DISTINCT FROM 'outbound' OR validation.environment <> entry.environment
    OR validation.message_family IS DISTINCT FROM entry.message_family
    OR validation.message_code IS DISTINCT FROM entry.message_code
    OR validation.metering_point_id IS DISTINCT FROM entry.metering_point_id
    OR validation.grid_owner_id IS DISTINCT FROM entry.grid_owner_id
    OR validation.route_profile_id IS DISTINCT FROM entry.ediel_route_profile_id
    OR validation.receiver_ediel_id IS DISTINCT FROM entry.receiver_ediel_id
    OR validation.receiver_subaddress IS DISTINCT FROM entry.receiver_sub_address
    OR validation.sender_ediel_id IS DISTINCT FROM entry.sender_ediel_id
    OR validation.sender_subaddress IS DISTINCT FROM entry.sender_sub_address
    OR validation.decision_trace <> entry.decision_trace
    OR validation.validation_errors <> entry.blocking_reasons OR validation.validation_warnings <> entry.warnings
  THEN RETURN NEW; END IF;

  -- Missing environments are historically logged as test. They can be
  -- grouped for manual review but must never prove or consume a resolution.
  IF entry.decision_trace#>>'{0,step}' IS DISTINCT FROM 'classify_process'
    OR entry.decision_trace#>>'{0,metadata,environment}' IS DISTINCT FROM entry.environment
    OR entry.decision_trace#>'{0,metadata,environmentExplicit}' IS DISTINCT FROM 'true'::jsonb
    OR entry.blocking_reasons @> '[{"code":"environment_missing"}]'::jsonb
  THEN
    IF closing THEN RETURN NEW; END IF;
    scope := jsonb_build_object('environmentExplicit',false);
  ELSE
    scope := '{}'::jsonb;
  END IF;

  -- The counterpart is stable while a missing route or profile is repaired.
  -- With no party ID require the exact original recipient and subaddress.
  scope := scope || jsonb_build_object('company',entry.company_id,'customer',entry.customer_id,
    'site',entry.site_id,'point',entry.metering_point_id,'environment',entry.environment,
    'gridOwner',entry.grid_owner_id,'supplier',entry.current_supplier_id,'process',entry.business_process,
    'scope',entry.route_scope,'action',entry.requested_action,'family',entry.message_family,'code',entry.message_code);
  IF entry.grid_owner_id IS NULL AND entry.current_supplier_id IS NULL THEN
    scope := scope || jsonb_build_object('receiver',entry.receiver_ediel_id,'subaddress',entry.receiver_sub_address);
  END IF;

  IF closing THEN
    IF validation.id <> NEW.id OR entry.decision_status <> 'send' OR validation.validation_status <> 'passed'
      OR entry.blocking_reasons <> '[]' OR entry.warnings <> '[]' OR entry.required_admin_actions <> '[]'
      OR entry.communication_route_id IS NULL OR entry.ediel_route_profile_id IS NULL
      OR nullif(btrim(entry.sender_ediel_id),'') IS NULL OR nullif(btrim(entry.receiver_ediel_id),'') IS NULL
    THEN RETURN NEW; END IF;
  ELSE
    IF entry.decision_status <> 'blocked' OR validation.validation_status <> 'blocked'
      OR entry.customer_id IS DISTINCT FROM NEW.customer_id OR entry.site_id IS DISTINCT FROM NEW.site_id
      OR entry.metering_point_id IS DISTINCT FROM NEW.metering_point_id
      OR NEW.metadata#>'{decision,blocking_reasons}' IS DISTINCT FROM entry.blocking_reasons
      OR NEW.metadata#>'{decision,decision_trace}' IS DISTINCT FROM entry.decision_trace
      OR nullif(entry.blocking_reasons#>>'{0,code}','') IS NULL
    THEN RETURN NEW; END IF;
    -- The first task retains the full list of reasons from this decision.
    IF NEW.metadata->'reason' IS DISTINCT FROM entry.blocking_reasons->0 THEN RETURN NULL; END IF;
    NEW.metadata := NEW.metadata || jsonb_build_object('routeCase',scope,'routeValidationId',validation.id);
  END IF;

  -- The primary-key lock serializes both directions through commit. The
  -- decision log's time orders events, never the order in which tasks arrive.
  -- If two decisions have the same timestamp, prefer the block.
  INSERT INTO gridex_route_cases.last_decision AS prior
    (company_id,route_key,recorded_at,log_id,validation_id,passed)
  VALUES (entry.company_id,sha256(convert_to(scope::text,'UTF8')),entry.created_at,entry.id,validation.id,closing)
  ON CONFLICT (company_id,route_key) DO UPDATE SET
    recorded_at = excluded.recorded_at, log_id = excluded.log_id,
    validation_id = excluded.validation_id, passed = excluded.passed
  WHERE prior.recorded_at < excluded.recorded_at
    OR (prior.recorded_at = excluded.recorded_at AND prior.passed AND NOT excluded.passed);
  IF NOT FOUND THEN
    IF closing THEN RETURN NEW; END IF;
    RETURN NULL;
  END IF;

  SELECT * INTO existing FROM public.customer_operation_tasks t
  WHERE t.company_id = entry.company_id AND t.customer_id IS NOT DISTINCT FROM entry.customer_id
    AND t.site_id IS NOT DISTINCT FROM entry.site_id AND t.metering_point_id IS NOT DISTINCT FROM entry.metering_point_id
    AND starts_with(t.task_type,'route_') AND t.metadata->>'source' = 'routeDecisionEngine'
    AND t.metadata->'routeCase' = scope
    AND (t.status IN ('open','in_progress','blocked','action_required') OR
      (t.status = 'done' AND t.metadata#>>'{routeResolution,rule}' = 'validated_route_v1'))
  ORDER BY (t.status = 'done'), t.created_at DESC, t.id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF closing THEN
    IF existing.status <> 'done' THEN
      UPDATE public.customer_operation_tasks t
      SET status = 'done', resolved_at = changed_at, updated_at = changed_at,
        metadata = t.metadata || jsonb_build_object('routeResolution',jsonb_build_object(
          'rule','validated_route_v1','logId',entry.id,'validationId',validation.id,
          'routeId',entry.communication_route_id,'profileId',entry.ediel_route_profile_id,'at',changed_at))
      WHERE t.company_id = entry.company_id AND t.id = existing.id;
    END IF;
    RETURN NEW;
  END IF;
  UPDATE public.customer_operation_tasks t SET
    task_type = NEW.task_type, title = NEW.title, description = NEW.description, priority = NEW.priority,
    status = CASE WHEN t.status = 'done' THEN 'open' ELSE t.status END, resolved_at = NULL, updated_at = changed_at,
    metadata = (t.metadata - 'routeResolution') || NEW.metadata ||
      CASE WHEN t.status = 'done' THEN jsonb_build_object('previousRouteResolution',t.metadata->'routeResolution',
        'reopenedAt',changed_at) ELSE '{}'::jsonb END
  WHERE t.company_id = entry.company_id AND t.id = existing.id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_route_case_v1() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER gridex_route_case_open BEFORE INSERT ON public.customer_operation_tasks
FOR EACH ROW WHEN (starts_with(NEW.task_type,'route_') AND NEW.metadata->>'source' = 'routeDecisionEngine'
  AND NEW.metadata->>'routeDecisionLogId' IS NOT NULL AND NEW.company_id IS NOT NULL)
EXECUTE FUNCTION public.gridex_route_case_v1();

CREATE TRIGGER gridex_route_case_close AFTER INSERT ON public.ediel_routing_decisions
FOR EACH ROW WHEN (NEW.validation_status = 'passed' AND NOT NEW.is_dry_run
  AND NEW.company_id IS NOT NULL AND NEW.route_decision_log_id IS NOT NULL)
EXECUTE FUNCTION public.gridex_route_case_v1();
COMMIT;
