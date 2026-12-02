-- GDPR art. 18 and invoice export (docs/gdpr/erasure-flow.md) on the complete
-- schema with its real trigger graph (finance guards, customer chain, group
-- fence). Synthetic data only; everything is rolled back. Exercises the real
-- gridex_actor_has_company_permission, the hold at build, the stop before
-- handoff with rebuild, the refusal after handoff and the release.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  c uuid := gen_random_uuid();
  other_c uuid := gen_random_uuid();
  gdpr uuid := gen_random_uuid();
  billing uuid := gen_random_uuid();
  other_billing uuid := gen_random_uuid();
  eva uuid := gen_random_uuid();
  bo uuid := gen_random_uuid();
  cia uuid := gen_random_uuid();
  run uuid := gen_random_uuid();
  a uuid; b uuid; d uuid;
  f1 uuid := gen_random_uuid();
  f2 uuid := gen_random_uuid();
  f3 uuid := gen_random_uuid();
  restriction uuid;
  res jsonb;
  v_status text;
BEGIN
  INSERT INTO public.permissions (key, name, description, category, is_active)
  VALUES ('billing_underlay.export', 'Exportera faktureringsunderlag', 'Harness', 'Fakturering', true) ON CONFLICT (key) DO NOTHING;
  INSERT INTO public.companies(id, name, status) VALUES (c, 'GDPR18F A', 'active'), (other_c, 'GDPR18F B', 'active');
  INSERT INTO auth.users(id, email, email_confirmed_at)
  VALUES (gdpr, 'g18f@example.test', now()), (billing, 'b18f@example.test', now()), (other_billing, 'o18f@example.test', now());
  INSERT INTO public.user_profiles(id, user_status) VALUES (gdpr, 'active'), (billing, 'active'), (other_billing, 'active')
  ON CONFLICT (id) DO UPDATE SET user_status = 'active';
  INSERT INTO public.company_memberships(company_id, user_id, status, is_active)
  VALUES (c, gdpr, 'active', true), (c, billing, 'active', true), (other_c, other_billing, 'active', true);
  INSERT INTO public.user_permissions(user_id, company_id, permission_id, permission_key, status, is_active, effect)
  SELECT u, co, p.id, p.key, 'active', true, 'allow'
  FROM (VALUES (gdpr, c, 'customers.restriction.execute'), (billing, c, 'billing_underlay.export'),
               (other_billing, other_c, 'billing_underlay.export')) g(u, co, k)
  JOIN public.permissions p ON p.key = g.k;
  INSERT INTO public.customers(id, company_id, customer_number, name, full_name, customer_type, status)
  VALUES (eva, c, 'G18F-1', 'Eva Ek', 'Eva Ek', 'private', 'active'), (bo, c, 'G18F-2', 'Bo Berg', 'Bo Berg', 'private', 'active'),
         (cia, c, 'G18F-3', 'Cia Ceder', 'Cia Ceder', 'private', 'active');
  INSERT INTO public.invoice_export_runs(id, company_id, provider, environment, billing_month) VALUES (run, c, 'file_export', 'test', '2026-11');

  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);

  -- Restriction from the start: the batch of three is created, Eva's invoice held.
  res := public.gridex_apply_customer_processing_restriction_v1(c, eva, gdpr, jsonb_build_object(
    'gridexRole', 'controller', 'requestChannel', 'customer', 'reasonCode', 'accuracy_contested',
    'reason', 'Kunden bestrider förbrukningen.', 'categories', jsonb_build_array('accounting_records'),
    'operations', jsonb_build_array('invoice_export'), 'reassessmentResponsible', gdpr,
    'reassessmentDue', (current_date + 30)::text));
  restriction := (res ->> 'restrictionId')::uuid;
  INSERT INTO public.invoice_export_items(company_id, export_run_id, customer_id, provider, environment, amount_inc_vat)
  VALUES (c, run, eva, 'file_export', 'test', 100) RETURNING id INTO a;
  INSERT INTO public.invoice_export_items(company_id, export_run_id, customer_id, provider, environment, amount_inc_vat)
  VALUES (c, run, bo, 'file_export', 'test', 100) RETURNING id INTO b;
  INSERT INTO public.invoice_export_items(company_id, export_run_id, customer_id, provider, environment, amount_inc_vat)
  VALUES (c, run, cia, 'file_export', 'test', 100) RETURNING id INTO d;
  IF (SELECT array_agg(status ORDER BY array_position(ARRAY[a, b, d], id)) FROM public.invoice_export_items WHERE id IN (a, b, d))
     IS DISTINCT FROM ARRAY['restricted_review', 'pending', 'pending'] THEN
    RAISE EXCEPTION 'batch did not continue with the restricted invoice held';
  END IF;

  -- Build: the held invoice cannot be attached to a file or marked as sent.
  res := public.gridex_hold_restricted_invoice_exports_v1(c, billing, 'build', ARRAY[a, b, d], ARRAY[]::uuid[]);
  IF res -> 'heldItemIds' <> to_jsonb(ARRAY[a]) THEN RAISE EXCEPTION 'build hold wrong: %', res; END IF;
  INSERT INTO public.invoice_export_files(id, company_id, billing_month, environment, provider, row_count, total_inc_vat, rows,
    rows_sha256, created_by, handoff_phase)
  VALUES (f1, c, '2026-11', 'test', 'file_export', 2, 200,
    jsonb_build_array(jsonb_build_object('invoice_export_item_id', b), jsonb_build_object('invoice_export_item_id', d)),
    repeat('a', 64), billing, 'created');
  UPDATE public.invoice_export_items SET export_file_id = f1, provider_status = 'file_created' WHERE id IN (b, d);
  BEGIN
    UPDATE public.invoice_export_items SET export_file_id = f1 WHERE id = a;
    RAISE EXCEPTION 'held invoice attached to a file';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.invoice_export_items SET status = 'sent' WHERE id = a;
    RAISE EXCEPTION 'held invoice marked as sent';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'invoice_export_restricted_review_held' THEN RAISE; END IF;
  END;

  -- Tenant: another company's export user reaches nothing.
  BEGIN
    PERFORM public.gridex_begin_invoice_file_transfer_v1(c, f1, other_billing);
    RAISE EXCEPTION 'foreign actor began a transfer';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.gridex_begin_invoice_file_transfer_v1(other_c, f1, other_billing);
    RAISE EXCEPTION 'file found in another company';
  EXCEPTION WHEN no_data_found THEN NULL; END;

  -- Restriction on Bo after the build, before handoff: stop and rebuild without Bo.
  PERFORM public.gridex_apply_customer_processing_restriction_v1(c, bo, gdpr, jsonb_build_object(
    'gridexRole', 'controller', 'requestChannel', 'customer', 'reasonCode', 'objection_pending',
    'reason', 'Invändning prövas enligt art. 21.', 'categories', jsonb_build_array('accounting_records'),
    'operations', jsonb_build_array('invoice_export'), 'reassessmentResponsible', gdpr,
    'reassessmentDue', (current_date + 30)::text));
  res := public.gridex_begin_invoice_file_transfer_v1(c, f1, billing);
  IF res ->> 'status' <> 'stopped' OR res -> 'heldItemIds' <> to_jsonb(ARRAY[b]) OR res -> 'releasedItemIds' <> to_jsonb(ARRAY[d]) THEN
    RAISE EXCEPTION 'file not stopped: %', res;
  END IF;
  SELECT status INTO v_status FROM public.invoice_export_items WHERE id = b;
  IF v_status <> 'restricted_review' OR EXISTS (SELECT 1 FROM public.invoice_export_items WHERE id IN (b, d) AND export_file_id IS NOT NULL) THEN
    RAISE EXCEPTION 'stop did not detach the file members';
  END IF;
  INSERT INTO public.invoice_export_files(id, company_id, billing_month, environment, provider, row_count, total_inc_vat, rows,
    rows_sha256, created_by, handoff_phase)
  VALUES (f2, c, '2026-11', 'test', 'file_export', 1, 100, jsonb_build_array(jsonb_build_object('invoice_export_item_id', d)),
    repeat('b', 64), billing, 'created');
  UPDATE public.invoice_export_items SET export_file_id = f2, provider_status = 'file_created' WHERE id = d;
  PERFORM public.gridex_record_invoice_file_rebuild_v1(c, f1, f2, billing);
  IF public.gridex_begin_invoice_file_transfer_v1(c, f2, billing) ->> 'status' <> 'allowed' THEN
    RAISE EXCEPTION 'rebuilt file refused';
  END IF;
  UPDATE public.invoice_export_items SET status = 'sent' WHERE id = d;

  -- A handed-off file is never rebuilt.
  PERFORM public.gridex_apply_customer_processing_restriction_v1(c, cia, gdpr, jsonb_build_object(
    'gridexRole', 'controller', 'requestChannel', 'customer', 'reasonCode', 'legal_claims_of_subject',
    'reason', 'Kunden behöver uppgifterna för en tvist.', 'categories', jsonb_build_array('accounting_records'),
    'operations', jsonb_build_array('invoice_export'), 'reassessmentResponsible', gdpr,
    'reassessmentDue', (current_date + 30)::text));
  res := public.gridex_begin_invoice_file_transfer_v1(c, f2, billing);
  IF res ->> 'status' <> 'restricted_after_handoff'
     OR (SELECT status FROM public.invoice_export_items WHERE id = d) <> 'sent' THEN
    RAISE EXCEPTION 'handed-off file not refused or sent invoice changed: %', res;
  END IF;

  -- Lift Eva's restriction: her held invoice is released and exported alone.
  PERFORM public.gridex_decide_customer_restriction_lift_v1(c, restriction, gdpr,
    '{"rationale":"Förbrukningen är kontrollerad och korrekt.","liftGround":"accuracy_verified"}');
  PERFORM public.gridex_record_customer_restriction_lift_notice_v1(c, restriction, gdpr,
    jsonb_build_object('notifiedAt', clock_timestamp(), 'channel', 'letter'));
  PERFORM public.gridex_lift_customer_processing_restriction_v1(c, restriction, gdpr);
  res := public.gridex_release_restricted_invoice_exports_v1(c, billing, ARRAY[a, b], ARRAY[]::uuid[]);
  IF res -> 'releasedItemIds' <> to_jsonb(ARRAY[a]) OR res -> 'stillRestrictedIds' <> to_jsonb(ARRAY[b]) THEN
    RAISE EXCEPTION 'release wrong: %', res;
  END IF;
  INSERT INTO public.invoice_export_files(id, company_id, billing_month, environment, provider, row_count, total_inc_vat, rows,
    rows_sha256, created_by, handoff_phase)
  VALUES (f3, c, '2026-11', 'test', 'file_export', 1, 100, jsonb_build_array(jsonb_build_object('invoice_export_item_id', a)),
    repeat('c', 64), billing, 'created');
  UPDATE public.invoice_export_items SET export_file_id = f3 WHERE id = a;
  IF public.gridex_begin_invoice_file_transfer_v1(c, f3, billing) ->> 'status' <> 'allowed' THEN
    RAISE EXCEPTION 'released invoice could not be exported alone';
  END IF;

  IF (SELECT count(*) FROM public.audit_logs WHERE company_id = c AND action = 'invoice_export.restriction_held') <> 2
     OR NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE company_id = c AND action = 'invoice_export_file.stopped' AND actor_user_id = billing)
     OR NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE company_id = c AND action = 'invoice_export.restriction_released'
                    AND metadata ->> 'release_basis' = 'restriction_lifted') THEN
    RAISE EXCEPTION 'invoice export restriction audit trail wrong';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM 1 FROM public.invoice_export_restriction_holds;
  RAISE EXCEPTION 'authenticated can read holds';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;

ROLLBACK;
