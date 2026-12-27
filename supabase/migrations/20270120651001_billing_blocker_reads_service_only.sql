-- r4456: 24.3
-- Two billing reads are made by the server only. 20261124015400 already says so, but in one environment PUBLIC still
-- has EXECUTE, so anonymous callers can reach them. Where the grants already are right this changes nothing.
BEGIN;
SET LOCAL lock_timeout='5s';
REVOKE ALL ON FUNCTION public.gridex_read_billing_ediel_blocker_sources_v1(uuid,uuid,uuid[]),
  public.gridex_list_portal_billing_review_months_v1(uuid,uuid[],integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_billing_ediel_blocker_sources_v1(uuid,uuid,uuid[]),
  public.gridex_list_portal_billing_review_months_v1(uuid,uuid[],integer,integer) TO service_role;
COMMIT;
