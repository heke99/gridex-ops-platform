-- SV.07, NY.47: uppgiften om anmälan till nätföretaget är bolagets bevis, och beslutet om sen Z08H läses ur den.
-- 20261227100000 skyddar en uppgift som redan har slaget. Här stoppas att en klient själv skapar en sådan uppgift
-- eller gör om en vanlig uppgift till en. Databasens egna funktioner skapar uppgiften som tidigare.
SET lock_timeout = '10s';

CREATE FUNCTION public.gridex_refuse_client_termination_notice_task_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF current_user IN ('anon','authenticated','service_role') THEN
    RAISE EXCEPTION 'termination_notice_requires_registration' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_refuse_client_termination_notice_task_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER customer_operation_tasks_termination_notice_insert BEFORE INSERT ON public.customer_operation_tasks
  FOR EACH ROW WHEN (NEW.task_type = 'grid_termination_notice') EXECUTE FUNCTION public.gridex_refuse_client_termination_notice_task_v1();
CREATE TRIGGER customer_operation_tasks_termination_notice_retype BEFORE UPDATE ON public.customer_operation_tasks
  FOR EACH ROW WHEN (NEW.task_type = 'grid_termination_notice' AND OLD.task_type IS DISTINCT FROM NEW.task_type)
  EXECUTE FUNCTION public.gridex_refuse_client_termination_notice_task_v1();

RESET lock_timeout;
