BEGIN;

-- Keep the source used by billing and metering. The operations queue owns
-- handling and completion. Several historical rows can have the same owner.
ALTER TABLE public.customer_data_tasks ADD COLUMN operation_task_id uuid;
CREATE INDEX customer_data_task_operation_idx ON public.customer_data_tasks(company_id, operation_task_id)
 WHERE operation_task_id IS NOT NULL AND status IN ('open','in_progress');

CREATE FUNCTION public.gridex_link_customer_data_task_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  target uuid;
  site uuid;
  fallback boolean := TG_TABLE_NAME = 'customer_operation_tasks';
BEGIN
  IF fallback THEN
    site := NEW.site_id;
  ELSE
    site := NEW.customer_site_id;
  END IF;

  -- Both paths use the same tenant and site checks. Never transfer an
  -- unscoped legacy row to a tenant based on a description or an identifier.
  IF NEW.company_id IS NULL OR NEW.customer_id IS NULL
    OR NOT EXISTS (SELECT FROM public.customers c WHERE c.company_id=NEW.company_id AND c.id=NEW.customer_id)
    OR (site IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_sites s WHERE s.id=site
        AND s.company_id=NEW.company_id AND s.customer_id=NEW.customer_id))
    OR (NEW.metering_point_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.metering_points p
        WHERE p.id=NEW.metering_point_id AND p.company_id=NEW.company_id AND p.customer_id=NEW.customer_id
          AND (site IS NULL OR (p.site_id=site AND (p.customer_site_id IS NULL OR p.customer_site_id=site))))) THEN
    IF TG_OP='UPDATE' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'customer_data_task_scope_mismatch' USING ERRCODE='P7301';
  END IF;

  -- Concurrent requests for the same issue must see one another before
  -- inserting. Separate billing periods and case references remain distinct.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text || NEW.customer_id::text || NEW.task_type, 0));
  SELECT t.id INTO target FROM public.customer_operation_tasks t
    WHERE t.company_id=NEW.company_id AND t.customer_id=NEW.customer_id
      AND t.site_id IS NOT DISTINCT FROM site
      AND t.metering_point_id IS NOT DISTINCT FROM NEW.metering_point_id
      AND t.task_type=NEW.task_type AND t.status IN ('open','in_progress','blocked','action_required')
      AND (NEW.task_type IN ('missing_grid_owner','missing_facility_id','missing_metering_point')
           OR t.description IS NOT DISTINCT FROM NEW.description)
    ORDER BY (t.status='in_progress') DESC, t.created_at, t.id LIMIT 1 FOR UPDATE;

  IF fallback THEN
    IF target IS NOT NULL THEN RETURN NULL; END IF;
    RETURN NEW;
  END IF;

  IF target IS NULL THEN
    INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,
      task_type,status,priority,title,description,assigned_to,due_at,metadata,created_at,created_by,updated_at,updated_by)
    VALUES (NEW.company_id,NEW.customer_id,site,NEW.metering_point_id,NEW.task_type,NEW.status,
      NEW.priority,coalesce(nullif(left(btrim(NEW.description),140),''),'Kontrollera kunduppgifterna'),
      NEW.description,NEW.assigned_to,NEW.due_at,
      jsonb_build_object('source','customer_data_tasks','sourceId',NEW.id),
      NEW.created_at,NEW.created_by,NEW.updated_at,NEW.updated_by)
    RETURNING id INTO STRICT target;
  ELSIF TG_OP='INSERT' THEN
    RETURN NULL;
  END IF;
  NEW.operation_task_id := target;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_link_customer_data_task_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER customer_data_task_link BEFORE INSERT OR UPDATE OF operation_task_id
  ON public.customer_data_tasks FOR EACH ROW WHEN (NEW.status IN ('open','in_progress'))
  EXECUTE FUNCTION public.gridex_link_customer_data_task_v1();
CREATE TRIGGER customer_data_task_fallback BEFORE INSERT ON public.customer_operation_tasks
  FOR EACH ROW WHEN (NEW.metadata->>'source'='customer_data_tasks_fallback')
  EXECUTE FUNCTION public.gridex_link_customer_data_task_v1();

-- A closed source must not prevent a later recurrence. Match the exact task
-- and all ownership fields even if a legacy record was changed independently.
CREATE FUNCTION public.gridex_finish_customer_data_task_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.customer_data_tasks d
    SET status=CASE WHEN NEW.status='cancelled' THEN 'cancelled' ELSE 'completed' END,
      completed_at=coalesce(NEW.resolved_at,now()),updated_at=now(),updated_by=NEW.updated_by
    WHERE d.operation_task_id=NEW.id AND d.company_id=NEW.company_id AND d.customer_id=NEW.customer_id
      AND d.task_type=NEW.task_type AND d.customer_site_id IS NOT DISTINCT FROM NEW.site_id
      AND d.metering_point_id IS NOT DISTINCT FROM NEW.metering_point_id
      AND d.status IN ('open','in_progress');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_finish_customer_data_task_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER customer_data_task_finish AFTER UPDATE OF status ON public.customer_operation_tasks
  FOR EACH ROW WHEN (NEW.status IN ('done','completed','cancelled') AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION public.gridex_finish_customer_data_task_v1();

-- Link work already being handled first. Keep its assignee, deadline and age.
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT id,company_id FROM public.customer_data_tasks
    WHERE status IN ('open','in_progress') AND company_id IS NOT NULL AND customer_id IS NOT NULL
    ORDER BY company_id,customer_id,task_type,(status='in_progress') DESC,due_at,created_at,id
  LOOP
    UPDATE public.customer_data_tasks SET operation_task_id = NULL
      WHERE company_id=item.company_id AND id=item.id AND operation_task_id IS NULL;
  END LOOP;
END $$;

-- Match evaluateSiteSwitchReadiness again under lock. A site-level task
-- has no authoritative link to a specific switch, so mandates are excluded.
CREATE FUNCTION public.gridex_resolve_readiness_task_v1(
  p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_task_id uuid, p_actor_user_id uuid,
  p_task_type text, p_expected_status text, p_version timestamptz, p_task_point_id uuid, p_candidate_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='3s' AS $$
DECLARE
  site record;
  point record;
  resolved boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE insufficient_privilege; END IF;
  PERFORM FROM public.companies WHERE id=p_company_id AND is_active AND NOT is_paused
    AND status='active' AND lifecycle_status='active' AND suspended_at IS NULL FOR SHARE;
  IF NOT FOUND OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'masterdata.write') IS NOT TRUE
    THEN RETURN false; END IF;
  PERFORM FROM public.customers WHERE company_id=p_company_id AND id=p_customer_id FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM public.customer_operation_tasks WHERE id=p_task_id AND company_id=p_company_id AND customer_id=p_customer_id
    AND site_id=p_site_id AND metering_point_id IS NOT DISTINCT FROM p_task_point_id
    AND task_type=p_task_type AND metadata->>'readinessCode'=p_task_type AND updated_at=p_version
    AND status=p_expected_status AND status IN ('open','in_progress','blocked','action_required') AND resolved_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Hold the parent against new references, and the existing point set
  -- against a concurrent status change or reassignment.
  SELECT * INTO site FROM public.customer_sites WHERE company_id=p_company_id AND customer_id=p_customer_id
    AND id=p_site_id AND is_active AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM public.metering_points WHERE company_id=p_company_id AND site_id=p_site_id ORDER BY id FOR SHARE;
  SELECT * INTO point FROM public.metering_points
    WHERE company_id=p_company_id AND site_id=p_site_id AND (customer_id=p_customer_id OR customer_id IS NULL)
    ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'pending_validation' THEN 1 ELSE 2 END,
      created_at DESC,id DESC LIMIT 1 FOR SHARE;
  IF point.id IS DISTINCT FROM p_candidate_id OR (p_task_point_id IS NOT NULL AND point.id IS DISTINCT FROM p_task_point_id)
    OR (point.id IS NOT NULL AND (point.customer_id IS DISTINCT FROM p_customer_id OR point.archived_at IS NOT NULL
      OR point.status NOT IN ('active','pending_validation') OR point.customer_site_id<>p_site_id))
    OR (point.id IS NULL AND p_task_type NOT IN ('current_supplier_missing','move_in_date_missing'))
    THEN RETURN false; END IF;
  -- Legacy tasks can lack the point required by a switch. Another active
  -- point at the site is not evidence that the missing point is now ready.
  IF p_task_type IN ('metering_point_missing','meter_point_id_missing','grid_owner_missing','grid_area_missing','price_area_missing') THEN
    BEGIN
      PERFORM FROM public.supplier_switch_requests r
      WHERE r.company_id=p_company_id AND r.customer_id=p_customer_id AND r.site_id=p_site_id
      ORDER BY r.id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN RETURN false;
    END;
    IF EXISTS (SELECT FROM public.supplier_switch_requests r
      WHERE r.company_id=p_company_id AND r.customer_id=p_customer_id AND r.site_id=p_site_id
        AND r.status NOT IN ('completed','cancelled_before_start','rejected','failed')
        AND r.metering_point_id IS DISTINCT FROM point.id)
    THEN RETURN false; END IF;
  END IF;
  resolved:=CASE p_task_type
    WHEN 'metering_point_missing' THEN point.id IS NOT NULL
    WHEN 'meter_point_id_missing' THEN point.meter_point_id ~ '[^[:space:]]'
      OR (point.ediel_reference ~ '[^[:space:]]' AND (point.facility_data_verified_at IS NOT NULL
        OR lower(btrim(point.verification_status)) IN ('verified','confirmed','validated')))
    WHEN 'grid_owner_missing' THEN coalesce(point.grid_owner_id,site.grid_owner_id) IS NOT NULL
    WHEN 'grid_area_missing' THEN point.grid_area_code ~ '[^[:space:]]' OR site.grid_area_code ~ '[^[:space:]]'
    WHEN 'price_area_missing' THEN point.price_area_code ~ '[^[:space:]]' OR site.price_area_code ~ '[^[:space:]]'
    WHEN 'current_supplier_missing' THEN site.current_supplier_unknown OR site.current_supplier_name ~ '[^[:space:]]'
    WHEN 'move_in_date_missing' THEN site.move_in_date IS NOT NULL
    ELSE false END;
  IF resolved IS NOT TRUE THEN RETURN false; END IF;
  UPDATE public.customer_operation_tasks SET status='done',resolved_at=now(),updated_at=now(),updated_by=p_actor_user_id
    WHERE company_id=p_company_id AND id=p_task_id AND status=p_expected_status AND updated_at=p_version
      AND public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'masterdata.write') IS TRUE;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.gridex_resolve_readiness_task_v1(uuid,uuid,uuid,uuid,uuid,text,text,timestamptz,uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_resolve_readiness_task_v1(uuid,uuid,uuid,uuid,uuid,text,text,timestamptz,uuid,uuid)
  TO service_role;
COMMIT;
