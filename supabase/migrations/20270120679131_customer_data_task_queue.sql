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
COMMIT;
