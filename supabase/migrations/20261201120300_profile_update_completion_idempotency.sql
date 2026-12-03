-- API-56: the profile-update receipt (customer_portal_completions) is keyed by
-- the API idempotency key so a retry reuses the receipt of a saved change
-- instead of answering 409 or storing a second receipt. Same boundary as the
-- API ledger and the existing move-out receipt index: tenant, API client,
-- customer and key. Existing profile_update rows have no key and are unaffected.
begin;
set local search_path = public, pg_catalog;

create unique index if not exists customer_portal_completions_profile_update_idempotency_uidx
  on public.customer_portal_completions (company_id, api_client_id, customer_id, idempotency_key)
  where completion_type = 'profile_update' and idempotency_key is not null;

commit;
