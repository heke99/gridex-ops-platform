-- A queue ID survives retries. Give each uncertain version its own ID.
-- Existing rows remain untouched and can be reviewed with a null version.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.tenant_email_outbox ADD COLUMN delivery_review_id uuid;
ALTER TABLE public.manual_email_outbox
  ADD COLUMN delivery_review_id uuid,
  ADD COLUMN reviewed_delivery_attempts jsonb;

CREATE FUNCTION public.gridex_email_review_attempt_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME='manual_email_outbox' THEN
    -- Keep only structured transport evidence on the original protected
    -- row, with the same lifetime. Never copy free text or message content.
    IF TG_OP='INSERT' THEN
      NEW.reviewed_delivery_attempts := NULL;
    ELSE
      NEW.reviewed_delivery_attempts := OLD.reviewed_delivery_attempts;
      IF OLD.status='delivery_uncertain' AND NEW.status='queued' THEN
        NEW.reviewed_delivery_attempts := coalesce(OLD.reviewed_delivery_attempts,'[]'::jsonb) ||
          jsonb_strip_nulls(jsonb_build_object(
            'delivery_review_id', OLD.delivery_review_id,
            'delivery_uncertain_at', OLD.delivery_uncertain_at,
            'delivery_status', OLD.delivery_status,
            'attempts', OLD.attempts,
            'provider_message_id', OLD.provider_message_id,
            'last_error_code', CASE WHEN OLD.last_error_code='delivery_uncertain' THEN 'delivery_uncertain' END,
            'failure_reason', CASE
              WHEN starts_with(OLD.last_error, 'delivery_uncertain_after_provider_acceptance:') THEN 'delivery_uncertain_after_provider_acceptance'
              WHEN OLD.last_error='Providerleveransen måste kontrolleras innan nytt försök.' THEN 'delivery_uncertain_after_stale_processing_lock'
            END));
      END IF;
    END IF;
  ELSIF NEW.email_type='withdrawal_received' THEN
    -- Withdrawal has its own attempt ID and provider acceptance protocol.
    NEW.delivery_review_id := NULL;
    RETURN NEW;
  END IF;
  NEW.delivery_review_id := CASE WHEN NEW.status='delivery_uncertain' THEN gen_random_uuid() END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_email_review_attempt_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER tenant_email_review_attempt_before_write
BEFORE INSERT OR UPDATE ON public.tenant_email_outbox
FOR EACH ROW WHEN (NEW.status='delivery_uncertain' OR NEW.delivery_review_id IS NOT NULL)
EXECUTE FUNCTION public.gridex_email_review_attempt_v1();

CREATE TRIGGER manual_email_review_attempt_before_write
BEFORE INSERT OR UPDATE ON public.manual_email_outbox
FOR EACH ROW EXECUTE FUNCTION public.gridex_email_review_attempt_v1();

COMMIT;
