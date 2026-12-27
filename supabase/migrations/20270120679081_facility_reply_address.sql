-- An open form can outlive the address used for a facility lookup. Check
-- OLD before recording a manual dispatch or committing the reply. The
-- completion RPC already holds both rows and writes the request last.
-- Raising here rolls back the resolution, site and meter as one unit.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION public.gridex_check_facility_reply_address_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog AS $$
DECLARE
  current_hash text;
  current_owner uuid;
  request_hash text := nullif(btrim(OLD.site_address_hash), '');
  binding text[];
  parts integer;
  original_hash text;
BEGIN
  IF OLD.last_error_code = 'site_address_changed'
     OR OLD.metadata @> '{"stale":true,"stale_reason":"site_address_changed"}'::jsonb THEN
    RAISE EXCEPTION USING errcode='23514', message='site_address_changed';
  END IF;

  IF OLD.customer_site_id IS NULL OR OLD.customer_id IS NULL THEN RETURN NEW; END IF;
  -- The address writer takes the site first. A manual mark already has
  -- the request lock, so never wait for the other half of that lock pair.
  SELECT s.address_hash, s.grid_owner_id INTO current_hash, current_owner
    FROM public.customer_sites s
    WHERE s.company_id=OLD.company_id AND s.customer_id=OLD.customer_id AND s.id=OLD.customer_site_id
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='23514', message='request_site_customer_mismatch';
  END IF;
  IF OLD.grid_owner_id IS NOT NULL AND OLD.grid_owner_id IS DISTINCT FROM current_owner THEN
    RAISE EXCEPTION USING errcode='23514', message='grid_owner_verification_required';
  END IF;

  -- An older resolver could reassign a queued request. Only the exact
  -- original key binds the owner and hash. UUID casing is immaterial,
  -- but the hash is opaque and can itself contain colons.
  FOR binding IN
    SELECT string_to_array(regexp_replace(o.idempotency_key, ':attempt:[0-9]+:[a-f0-9]{16}$', ''), ':')
    FROM public.manual_email_outbox o
    WHERE o.company_id=OLD.company_id AND o.request_id=OLD.id
      AND starts_with(o.idempotency_key, 'manual-facility-request:')
  LOOP
    parts := cardinality(binding);
    CONTINUE WHEN parts < 7 OR lower(binding[2]) <> OLD.company_id::text
      OR lower(binding[3]) <> OLD.customer_site_id::text
      OR binding[4] !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      OR binding[parts-1] <> OLD.request_type OR lower(binding[parts]) <> OLD.id::text;
    original_hash := array_to_string(binding[5:parts-2], ':');
    CONTINUE WHEN btrim(original_hash) = '';
    IF request_hash <> original_hash THEN
      RAISE EXCEPTION USING errcode='23514', message='site_address_changed';
    END IF;
    IF lower(binding[4]) IS DISTINCT FROM OLD.grid_owner_id::text THEN
      RAISE EXCEPTION USING errcode='23514', message='grid_owner_verification_required';
    END IF;
    request_hash := original_hash;
  END LOOP;

  -- needs_review was not always marked stale. An intervening change
  -- still invalidates the old reply after returning to the first address.
  IF (request_hash IS NOT NULL AND request_hash IS DISTINCT FROM nullif(btrim(current_hash), '')) OR EXISTS (
    SELECT 1 FROM public.customer_site_address_history h
    WHERE h.company_id=OLD.company_id AND h.customer_id=OLD.customer_id AND h.customer_site_id=OLD.customer_site_id
      AND h.created_at > OLD.created_at AND h.snapshot->'derived_context_invalidated' = 'true'::jsonb
      AND nullif(btrim(h.address_hash), '') IS NOT NULL
      AND (request_hash IS NULL OR btrim(h.address_hash) <> request_hash)
  ) THEN
    RAISE EXCEPTION USING errcode='23514', message='site_address_changed';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_check_facility_reply_address_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER gridex_facility_reply_address_before_write
BEFORE UPDATE OF status ON public.grid_owner_information_requests
FOR EACH ROW WHEN (
  OLD.request_type IN ('facility_lookup','facility_identifier_lookup') AND (
    (NEW.status='completed' AND OLD.status<>'completed' AND NEW.dispatch_status='completed')
    OR (NEW.status='waiting_response' AND NEW.metadata->>'manual_sent_at' IS NOT NULL
        AND (OLD.status<>'waiting_response' OR NEW.metadata->>'manual_sent_at' IS DISTINCT FROM OLD.metadata->>'manual_sent_at'))
  )
)
EXECUTE FUNCTION public.gridex_check_facility_reply_address_v1();

COMMIT;
