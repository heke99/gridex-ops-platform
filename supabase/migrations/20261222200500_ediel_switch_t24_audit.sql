-- J01 (R44.3 rad 119): granskningslogg för T24-processer och tekniska steg 1.13–1.19.
-- Varje sparad process och varje sparat steg ger en rad i audit_logs med samma bolag och
-- den användare som registrerade den. Tabellerna i 20261222200200 ändras inte och raderna
-- är fortsatt oföränderliga (service_role har bara SELECT och INSERT).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_audit_ediel_switch_t24_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  IF TG_TABLE_NAME = 'ediel_switch_t24_processes' THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (NEW.company_id, NEW.created_by, 'ediel_switch_t24_process', NEW.id::text, 'ediel_switch_t24_process.insert',
      jsonb_build_object('environment', NEW.environment, 'switchRequestId', NEW.switch_request_id, 'request', NEW.request,
        'originalMessageId', NEW.original_message_id, 'li', NEW.li, 'normalProcess', NEW.normal_process,
        'workingDaySource', NEW.working_day_source),
      jsonb_build_object('rule', 'J01'));
  ELSE
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (NEW.company_id, NEW.recorded_by, 'ediel_switch_t24_step', NEW.id::text, 'ediel_switch_t24_step.insert',
      jsonb_build_object('processId', NEW.process_id, 'step', NEW.step, 'occurredAt', NEW.occurred_at,
        'reference', NEW.reference, 'source', NEW.source),
      jsonb_build_object('rule', 'J01'));
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_audit_ediel_switch_t24_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ediel_switch_t24_processes_audit ON public.ediel_switch_t24_processes;
CREATE TRIGGER ediel_switch_t24_processes_audit AFTER INSERT ON public.ediel_switch_t24_processes
  FOR EACH ROW EXECUTE FUNCTION public.gridex_audit_ediel_switch_t24_v1();
DROP TRIGGER IF EXISTS ediel_switch_t24_steps_audit ON public.ediel_switch_t24_steps;
CREATE TRIGGER ediel_switch_t24_steps_audit AFTER INSERT ON public.ediel_switch_t24_steps
  FOR EACH ROW EXECUTE FUNCTION public.gridex_audit_ediel_switch_t24_v1();
