-- Portal access is written by the server only.
--
-- The policies let every signed-in member with write access to the company change
-- customer_portal_claims and customer_portal_accounts directly through the data
-- API: they could add an active account for any login, or mark a claim as approved,
-- without the permission, reason and audit of the decision functions. No code path
-- writes these tables with a user session (all use the service role or SECURITY
-- DEFINER functions), so the write privileges are removed. Reading is unchanged.
BEGIN;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER
  ON public.customer_portal_accounts, public.customer_portal_claims,
     public.customer_portal_identities, public.tenant_portal_customer_links
  FROM PUBLIC, anon, authenticated;

COMMIT;
