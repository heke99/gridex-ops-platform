-- PROD-24: en webbansökan får debiteras en gång. Äldre dubbletter behålls som historik men räknas inte.
BEGIN;
-- Nya rader väntar tills indexet finns, så att ingen dubblett hinner in emellan.
LOCK TABLE public.platform_usage_events IN SHARE ROW EXCLUSIVE MODE;
WITH ranked AS (
  SELECT id, first_value(id) OVER w AS first_id, row_number() OVER w AS n
  FROM public.platform_usage_events
  WHERE event_key = 'api.website_application.created' AND is_billable
    AND company_id IS NOT NULL AND entity_id IS NOT NULL
  WINDOW w AS (PARTITION BY company_id, entity_id ORDER BY occurred_at, created_at, id)
)
UPDATE public.platform_usage_events e
SET is_billable = false,
    metadata = e.metadata || jsonb_build_object('not_billable_reason', 'duplicate_application', 'billed_event_id', r.first_id)
FROM ranked r WHERE r.id = e.id AND r.n > 1;

CREATE UNIQUE INDEX platform_usage_events_billable_application_uidx
  ON public.platform_usage_events (company_id, entity_id)
  WHERE event_key = 'api.website_application.created' AND is_billable AND entity_id IS NOT NULL;
COMMIT;
