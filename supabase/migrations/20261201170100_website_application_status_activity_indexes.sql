-- API-140 / API-141: the website application status read filters
-- communication logs and legacy continuation jobs by
-- `<json> ->> 'application_id' = $id` within the tenant. The existing
-- communication index is partial on `metadata ? 'application_id'`, which the
-- planner cannot prove from that equality, and no continuation-job index
-- covers the payload key at all. Both indexes below use an IS NOT NULL
-- predicate that a strict equality implies, so the tenant-scoped query can
-- use them. Additive only; no data, grants or RLS change.

create index if not exists communication_logs_application_id_expr_idx
  on public.communication_logs (company_id, (metadata ->> 'application_id'), created_at desc)
  where (metadata ->> 'application_id') is not null;

create index if not exists customer_operation_jobs_application_continuation_payload_idx
  on public.customer_operation_jobs (company_id, (payload ->> 'application_id'), created_at desc)
  where job_type = 'customer_application_continuation'
    and (payload ->> 'application_id') is not null;
