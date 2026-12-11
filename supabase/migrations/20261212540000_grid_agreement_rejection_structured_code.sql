-- Rättningsplanen 2026-12-07, steg 13 (ägarbeslut 2026-12-10): igenkänningen av
-- en avvisning för saknat nätavtal använder i första hand nätägarens
-- strukturerade kod. Matrisen v55 har ingen egen avvisningskod för Z03/Z04 vid
-- saknat nätavtal; den enda strukturerade koden för saknat/ej giltigt nätavtal
-- är E37 (Bilaga 4 s. 125, fält 324; ES-17, ENERGI-STATUS, V29-S19-22).
-- E37 i ett strukturerat kodfält i avvisningen räcker. Textmönstret är bara
-- reserv, och när reserven används skrivs en revisionsrad så att det syns.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_grid_agreement_rejection_task_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_structured boolean;
  v_text text;
  v_fallback boolean := false;
BEGIN
  IF NEW.job_type IS DISTINCT FROM 'dispatch_lifecycle_notification' OR NEW.payload->>'event_type' IS DISTINCT FROM 'supplier_switch.rejected'
     OR NEW.company_id IS NULL OR NEW.customer_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- Strukturerad kod: E37 i ett kodfält (reason_code, rejection_code, field324 m.fl.), på valfri nivå.
  v_structured := EXISTS (
      SELECT 1 FROM jsonb_path_query(NEW.payload, 'strict $.**') AS node(value)
       WHERE jsonb_typeof(node.value) = 'object'
         AND EXISTS (SELECT 1 FROM jsonb_each_text(node.value) kv
                      WHERE kv.value = 'E37'
                        AND lower(kv.key) IN ('reason_code', 'reasoncode', 'rejection_code', 'rejectioncode', 'transaction_reason',
                                              'transactionreason', 'field324', 'f324', '324', 'error_code', 'errorcode', 'code')));
  IF NOT v_structured THEN
    v_text := lower(coalesce(NEW.payload::text, ''));
    v_fallback := v_text LIKE '%nätavtal%' OR v_text LIKE '%natavtal%' OR v_text LIKE '%elnätsavtal%' OR v_text LIKE '%grid_agreement%';
    IF NOT v_fallback THEN RETURN NEW; END IF;
    INSERT INTO public.audit_logs (company_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (NEW.company_id, 'customer_operation_job', NEW.id::text, 'grid_agreement_rejection.text_fallback',
      jsonb_build_object('customerId', NEW.customer_id),
      jsonb_build_object('reason', 'Ingen strukturerad kod (E37) i avvisningen; textmönstret användes som reserv.',
                         'step', 'rattningsplan-2026-12-07-steg-13'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customer_operation_tasks t
                  WHERE t.company_id = NEW.company_id AND t.customer_id = NEW.customer_id AND t.task_type = 'grid_agreement_missing'
                    AND t.status IN ('open', 'new', 'pending', 'action_required', 'in_progress')) THEN
    INSERT INTO public.customer_operation_tasks (company_id, customer_id, site_id, metering_point_id, task_type, status, title, description, metadata)
    VALUES (NEW.company_id, NEW.customer_id, NEW.customer_site_id, NEW.metering_point_id, 'grid_agreement_missing', 'action_required',
      'Nätavtal saknas', 'Nätägaren avvisade leverantörsbytet eftersom kunden saknar nätavtal. Kunden behöver teckna nätavtal med nätägaren innan bytet görs om (SFS 2026:1281 12 kap. 2-3 §§).',
      jsonb_build_object('source_job_id', NEW.id, 'legal_basis', 'SFS 2026:1281 12 kap. 2-3 §§',
                         'recognition', CASE WHEN v_structured THEN 'structured_code_E37' ELSE 'text_fallback' END));
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_grid_agreement_rejection_task_v1() FROM PUBLIC, anon, authenticated;
