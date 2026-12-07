-- Provider status mirror must not reopen a credited or cancelled invoice.
--
-- gridex_mirror_invoice_provider_portal_status copies the provider (Capway)
-- invoice state to public.customer_invoices. Its ON CONFLICT DO UPDATE wrote
-- status unconditionally, so an invoice that Gridex had fully credited or
-- cancelled was set back to 'overdue'/'paid'/'sent' by a later provider event
-- (the provider transition guard only sees the provider's own state, not the
-- Gridex document state). Credited and cancelled are terminal: the update now
-- skips such a row entirely (status, paid_at, amounts and raw payload stay) and
-- the call returns the existing 'superseded' outcome, which the processor
-- already accepts. Every other path (insert, other statuses, stale event,
-- tenant-scoped export item lookup, argument validation) is unchanged.
--
-- Only the function body changes, rebuilt from pg_get_functiondef so security
-- mode (SECURITY INVOKER), search_path, owner and ACL are kept as they are.
-- Fail closed: the body must be the exact current main body (prosrc sha256
-- 1b1429c8...) with exactly one occurrence of the replaced tail, or the
-- already-forwarded body (re-apply is a no-op). Anything else aborts (55000).
DO $provider_mirror$
DECLARE
  v_fn constant regprocedure := 'public.gridex_mirror_invoice_provider_portal_status(uuid,uuid,text,jsonb)'::regprocedure;
  v_pre constant text := '1b1429c805f7743ac77a09745da698d4c6d7278bfc52940e0ad96eaba5b0e0d0';
  v_old constant text := $old$    updated_at=excluded.updated_at;

  return 'applied';$old$;
  v_new constant text := $new$    updated_at=excluded.updated_at
  -- A credited or cancelled invoice is terminal on the Gridex side: a later
  -- provider status never reopens it (status, paid_at and mirror fields stay).
  where invoice.status not in ('credited','cancelled');

  if not found then
    return 'superseded';
  end if;
  return 'applied';$new$;
  v_src text;
  v_sha text;
  v_def text;
  v_post text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_catalog.pg_proc p WHERE p.oid = v_fn;
  v_sha := encode(sha256(convert_to(v_src, 'UTF8')), 'hex');
  v_post := encode(sha256(convert_to(replace(v_src, v_old, v_new), 'UTF8')), 'hex');
  IF strpos(v_src, v_new) > 0 AND strpos(v_src, v_old) = 0 THEN
    RAISE NOTICE 'provider_mirror_preserves_credited: already applied (%)', v_sha;
    RETURN;
  END IF;
  IF v_sha IS DISTINCT FROM v_pre
     OR (length(v_src) - length(replace(v_src, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'provider_mirror_preserves_credited_precondition_failed: %', v_sha USING ERRCODE = '55000';
  END IF;
  v_def := pg_catalog.pg_get_functiondef(v_fn);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'provider_mirror_preserves_credited_definition_failed' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
  SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') INTO v_sha FROM pg_catalog.pg_proc p WHERE p.oid = v_fn;
  IF v_sha IS DISTINCT FROM v_post THEN
    RAISE EXCEPTION 'provider_mirror_preserves_credited_postcondition_failed: %', v_sha USING ERRCODE = '55000';
  END IF;
END
$provider_mirror$;
