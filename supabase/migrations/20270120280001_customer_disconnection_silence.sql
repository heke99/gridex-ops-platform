-- r4456: C04, C08
BEGIN;
SET LOCAL check_function_bodies = on;
ALTER TABLE public.customer_disconnection_reviews
  DROP CONSTRAINT customer_disconnection_reviews_municipal_response_check,
  ADD CONSTRAINT customer_disconnection_reviews_municipal_response_check CHECK (
    municipal_response IN ('no_undertaking','written_undertaking','unknown','no_response_in_time'));

-- Registreringsfunktionen prövar bolag, kund, avtal och punkt före insättning.
-- Knyt tystnaden till samma uppmaning. Ett avslag här återställer även föregående prövning.
CREATE FUNCTION public.gridex_check_municipal_silence_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  deadline date;
BEGIN
  SELECT d.served_on + 21 INTO deadline
    FROM public.customer_payment_demands d
    WHERE d.company_id = NEW.company_id AND d.customer_id = NEW.customer_id
      AND d.contract_id = NEW.contract_id AND d.metering_point_id = NEW.metering_point_id
      AND d.demand_reference = NEW.matter AND d.served_on IS NOT NULL
    FOR SHARE;
  IF NEW.last_day_rule = 'shift' THEN
    deadline := (public.gridex_withdrawal_business_day_end_v1(deadline::timestamp AT TIME ZONE 'Europe/Stockholm')
      AT TIME ZONE 'Europe/Stockholm')::date;
  END IF;
  IF NEW.cause IS DISTINCT FROM 'payment' OR NEW.municipal_response_on IS NOT NULL
    OR (NEW.last_day_rule IN ('shift','unchanged')) IS NOT TRUE OR deadline IS NULL
    OR NEW.assessed_on <= deadline OR (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date <= deadline
    OR EXISTS (SELECT FROM public.customer_disconnection_reviews r
      WHERE r.company_id = NEW.company_id AND r.customer_id = NEW.customer_id
        AND r.contract_id = NEW.contract_id AND r.metering_point_id = NEW.metering_point_id
        AND r.matter = NEW.matter AND r.municipal_response = 'written_undertaking'
        AND (r.municipal_response_on IS NULL OR r.municipal_response_on <= deadline))
  THEN RAISE EXCEPTION 'disconnection_review_silence_unverified' USING ERRCODE = '22023'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_check_municipal_silence_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER check_municipal_silence BEFORE INSERT ON public.customer_disconnection_reviews
  FOR EACH ROW WHEN (NEW.municipal_response = 'no_response_in_time')
  EXECUTE FUNCTION public.gridex_check_municipal_silence_v1();
COMMIT;
