-- r4456: 24.3
-- Bara brevlådans jobb hämtar ur kön för inkommande post, och det kör som service_role.
BEGIN;
SET LOCAL lock_timeout='5s';
REVOKE ALL ON FUNCTION public.claim_inbound_processing_jobs(text,integer,text,interval) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_inbound_processing_jobs(text,integer,text,interval) TO service_role;
COMMIT;
