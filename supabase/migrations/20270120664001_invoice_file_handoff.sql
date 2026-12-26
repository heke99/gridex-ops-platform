-- r4456 25.24, PB.07, PF.17: an invoice handed over as a file stayed a draft without lines, so the customer saw the wrong
-- status and it could never be credited. The invoice now gets its lines from the locked price calculation when it is
-- approved, and counts as sent when an authorised person confirms that the file has been handed over.
-- Files are append-only and stay 'created'; the confirmation is a row of its own.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

-- One confirmation at a time per file. An undone one is kept as history.
CREATE TABLE gridex_invoice_file_archive.handoffs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 file_id uuid NOT NULL,
 confirmed_by uuid NOT NULL,
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- What the confirmation changed outside the invoice itself, so that undo puts back exactly that.
 before_state jsonb NOT NULL,
 undone_by uuid,
 undone_at timestamptz,
 FOREIGN KEY (company_id, file_id) REFERENCES gridex_invoice_file_archive.receipts(company_id, file_id),
 CONSTRAINT handoffs_undone CHECK ((undone_by IS NULL) = (undone_at IS NULL))
);
CREATE UNIQUE INDEX handoffs_active_uidx ON gridex_invoice_file_archive.handoffs (company_id, file_id) WHERE undone_at IS NULL;
ALTER TABLE gridex_invoice_file_archive.handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_invoice_file_archive.handoffs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_file_archive.handoffs FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) VALUES
 ('gridex_invoice_file_archive.handoffs', 'tenant', 'Confirmations that an invoice file has been handed over to the invoice partner.', NULL, 'migration:20270120664001')
ON CONFLICT (table_name) DO NOTHING;

-- Later steps (event to the company's systems, month lock) wait this long, so a wrong click can be undone.
CREATE FUNCTION gridex_invoice_file_archive.undo_window_v1() RETURNS interval LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $$ SELECT interval '15 minutes' $$;
CREATE FUNCTION gridex_invoice_file_archive.handed_off_v1(p_company uuid, p_file uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT EXISTS (SELECT FROM gridex_invoice_file_archive.handoffs h WHERE h.company_id = p_company AND h.file_id = p_file AND h.undone_at IS NULL
  AND h.confirmed_at <= now() - gridex_invoice_file_archive.undo_window_v1())
$$;

-- The lines are the approved ones. Nothing is written when they do not add up to the invoice.
CREATE FUNCTION gridex_invoice_file_archive.write_invoice_lines_v1(p_company uuid, p_invoice uuid) RETURNS void
LANGUAGE sql SET search_path TO pg_catalog AS $$
 INSERT INTO public.customer_invoice_lines(company_id, invoice_id, customer_id, line_type, description, quantity, unit, unit_price, amount_ex_vat, vat_rate, vat_amount, amount_inc_vat, sort_order, metadata)
 SELECT i.company_id, i.id, i.customer_id, l.line_type, l.description, l.quantity, l.unit, l.unit_price_ex_vat, l.amount_ex_vat, l.vat_rate, l.vat_amount, l.amount_inc_vat, l.sort_order,
  jsonb_build_object('pricing_preview_line_id', l.id)
 FROM public.customer_invoices i
 JOIN public.invoice_export_items e ON e.company_id = i.company_id AND e.id = i.invoice_export_item_id
 JOIN public.pricing_runs p ON p.company_id = i.company_id AND p.id = e.pricing_run_id AND p.billing_underlay_id = e.billing_underlay_id AND p.status = 'locked'
 JOIN public.pricing_preview_lines l ON l.company_id = i.company_id AND l.pricing_run_id = p.id
 WHERE i.company_id = p_company AND i.id = p_invoice
  AND NOT EXISTS (SELECT FROM public.customer_invoice_lines x WHERE x.company_id = i.company_id AND x.invoice_id = i.id)
  AND (SELECT abs(sum(x.amount_inc_vat) - i.amount_inc_vat) <= 0.01 AND bool_and(abs(x.amount_inc_vat - x.amount_ex_vat - x.vat_amount) <= 0.01) FROM public.pricing_preview_lines x WHERE x.company_id = i.company_id AND x.pricing_run_id = p.id)
 ORDER BY l.sort_order, l.id
$$;
CREATE FUNCTION gridex_invoice_file_archive.write_invoice_lines_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN PERFORM gridex_invoice_file_archive.write_invoice_lines_v1(NEW.company_id, NEW.id); RETURN NULL; END $$;
-- At approval, and when an invoice approved before this migration leaves the draft.
CREATE TRIGGER invoice_lines_at_approval AFTER UPDATE OF metadata, status ON public.customer_invoices FOR EACH ROW
 WHEN (NEW.invoice_export_item_id IS NOT NULL AND ((NEW.metadata #>> '{approval,status}' = 'approved' AND OLD.metadata #>> '{approval,status}' IS DISTINCT FROM 'approved')
  OR (OLD.status = 'draft' AND NEW.status IN ('issued','sent','paid','overdue'))))
 EXECUTE FUNCTION gridex_invoice_file_archive.write_invoice_lines_tg_v1();

CREATE FUNCTION gridex_invoice_file_archive.read_handoff_v1(p_company_id uuid, p_file_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT jsonb_build_object('fileId', f.id, 'fetched', EXISTS (SELECT FROM public.invoice_export_file_transfers t WHERE t.company_id = f.company_id AND t.file_id = f.id),
  'confirmable', f.handoff_phase = 'created' AND NOT EXISTS (SELECT FROM public.invoice_export_file_stops s WHERE s.company_id = f.company_id AND s.file_id = f.id)
   AND (f.preparation_kind IS NULL OR EXISTS (SELECT FROM gridex_invoice_file_archive.mixed_members m WHERE m.company_id = f.company_id AND m.file_id = f.id AND m.item_id IS NOT NULL)),
  'confirmedAt', h.confirmed_at, 'undoUntil', h.confirmed_at + gridex_invoice_file_archive.undo_window_v1(), 'undoOpen', coalesce(h.confirmed_at > now() - gridex_invoice_file_archive.undo_window_v1(), false))
 FROM public.invoice_export_files f
 LEFT JOIN gridex_invoice_file_archive.handoffs h ON h.company_id = f.company_id AND h.file_id = f.id AND h.undone_at IS NULL
 WHERE f.company_id = p_company_id AND f.id = p_file_id
$$;
CREATE FUNCTION public.gridex_read_invoice_file_handoffs_v1(p_company_id uuid, p_file_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
 SELECT coalesce(jsonb_agg(r.v) FILTER (WHERE r.v IS NOT NULL), '[]') FROM (SELECT gridex_invoice_file_archive.read_handoff_v1(p_company_id, x) v FROM unnest(p_file_ids) x) r
$$;

-- Same order as the approval and the file: file, company, item, invoice.
CREATE FUNCTION gridex_invoice_file_archive.lock_handoff_v1(p_company uuid, p_file uuid, p_actor uuid) RETURNS public.invoice_export_files
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE f public.invoice_export_files;
BEGIN
 PERFORM public.gridex_invoice_export_hold_actor_v1(p_company, p_actor);
 IF p_file IS NULL THEN RAISE EXCEPTION 'invoice_file_not_found' USING ERRCODE = 'P0002'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('invoice-file-transfer:' || p_company::text || ':' || p_file::text, 0));
 SELECT * INTO f FROM public.invoice_export_files x WHERE x.company_id = p_company AND x.id = p_file;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice_file_not_found' USING ERRCODE = 'P0002'; END IF;
 PERFORM 1 FROM public.companies c WHERE c.id = p_company AND c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice_file_handoff_company_not_operational' USING ERRCODE = '42501'; END IF;
 RETURN f;
END $$;

CREATE FUNCTION public.gridex_confirm_invoice_file_handoff_v1(p_company_id uuid, p_file_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET lock_timeout TO '5s' AS $$
DECLARE
 f public.invoice_export_files; handoff uuid := gen_random_uuid(); r record; ids uuid[]; sent_on date; due_on date; event uuid; before_state jsonb; legacy_run timestamptz; legacy_item timestamptz; missing boolean := false;
BEGIN
 f := gridex_invoice_file_archive.lock_handoff_v1(p_company_id, p_file_id, p_actor_user_id);
 IF EXISTS (SELECT FROM gridex_invoice_file_archive.handoffs h WHERE h.company_id = p_company_id AND h.file_id = p_file_id AND h.undone_at IS NULL) THEN
  RETURN gridex_invoice_file_archive.read_handoff_v1(p_company_id, p_file_id) || '{"existing":true}'; END IF;
 IF f.handoff_phase IS DISTINCT FROM 'created' OR EXISTS (SELECT FROM public.invoice_export_file_stops s WHERE s.company_id = p_company_id AND s.file_id = p_file_id) THEN
  RAISE EXCEPTION 'invoice_file_handoff_not_possible' USING ERRCODE = '55000'; END IF;
 IF NOT EXISTS (SELECT FROM public.invoice_export_file_transfers t WHERE t.company_id = p_company_id AND t.file_id = p_file_id) THEN
  RAISE EXCEPTION 'invoice_file_not_fetched' USING ERRCODE = '55000'; END IF;

 -- The consolidated invoices in a mixed file are issued in their own flow and are not changed here.
 ids := CASE WHEN f.preparation_kind IS NULL THEN ARRAY(SELECT (x->>'invoice_export_item_id')::uuid FROM jsonb_array_elements(f.rows) x)
  ELSE ARRAY(SELECT m.item_id FROM gridex_invoice_file_archive.mixed_members m WHERE m.company_id = p_company_id AND m.file_id = p_file_id AND m.item_id IS NOT NULL) END;
 IF cardinality(ids) = 0 THEN RAISE EXCEPTION 'invoice_file_handoff_only_groups' USING ERRCODE = '55000'; END IF;
 PERFORM 1 FROM public.invoice_export_items i WHERE i.company_id = p_company_id AND i.id = ANY(ids) ORDER BY i.id FOR UPDATE;
 PERFORM 1 FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.invoice_export_item_id = ANY(ids) ORDER BY i.id FOR UPDATE;
 IF (SELECT count(*) FROM public.invoice_export_items e JOIN public.customer_invoices i ON i.company_id = e.company_id AND i.invoice_export_item_id = e.id
   WHERE e.company_id = p_company_id AND e.id = ANY(ids) AND e.export_file_id = p_file_id AND e.status = 'pending' AND i.status = 'draft') <> cardinality(ids) THEN
  RAISE EXCEPTION 'invoice_file_items_changed' USING ERRCODE = '40001'; END IF;

 SELECT jsonb_build_object(
  'runs', (SELECT jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'sent_items', x.sent_items, 'finished_at', x.finished_at)) FROM public.invoice_export_runs x
    WHERE x.company_id = p_company_id AND x.id IN (SELECT e.export_run_id FROM public.invoice_export_items e WHERE e.company_id = p_company_id AND e.id = ANY(ids))),
  'underlays', (SELECT jsonb_agg(jsonb_build_object('id', u.id, 'locked_at', u.invoice_export_locked_at, 'run_id', u.invoice_export_run_id, 'readiness', u.invoice_readiness_status)) FROM public.billing_underlays u
    WHERE u.company_id = p_company_id AND u.id IN (SELECT e.billing_underlay_id FROM public.invoice_export_items e WHERE e.company_id = p_company_id AND e.id = ANY(ids))),
  'invoices', (SELECT jsonb_agg(jsonb_build_object('id', i.id, 'issued_at', i.issued_at, 'due_date', i.due_date)) FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.invoice_export_item_id = ANY(ids)))
 INTO before_state;
 INSERT INTO gridex_invoice_file_archive.handoffs(id, company_id, file_id, confirmed_by, before_state) VALUES (handoff, p_company_id, p_file_id, p_actor_user_id, before_state);

 IF f.preparation_kind IS NULL THEN
  INSERT INTO gridex_invoice_file_archive.legacy_projection_jobs(company_id, file_id) VALUES (p_company_id, p_file_id);
 END IF;
 FOR r IN SELECT e.id, e.export_run_id, i.id invoice_id, i.amount_inc_vat, coalesce(i.amount_to_pay = 0, false) nothing_to_pay, (SELECT x FROM jsonb_array_elements(f.rows) x WHERE x->>'invoice_export_item_id' = e.id::text) file_row
   FROM public.invoice_export_items e JOIN public.customer_invoices i ON i.company_id = e.company_id AND i.invoice_export_item_id = e.id
   WHERE e.company_id = p_company_id AND e.id = ANY(ids) ORDER BY e.id
 LOOP
  -- The dates are the ones in the file. A mixed file has none, so they come from the record made when it was created.
  sent_on := (r.file_row->>'invoice_date')::date; due_on := (r.file_row->>'due_date')::date;
  IF sent_on IS NULL OR due_on IS NULL THEN
   SELECT d.send_date, d.due_date INTO sent_on, due_on FROM public.invoice_due_date_rule_records d WHERE d.company_id = p_company_id AND d.invoice_id = r.invoice_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'invoice_file_dates_missing' USING ERRCODE = '55000'; END IF;
  END IF;
  -- Nothing to pay: settled at once and without a due date, as in ediel_settle_zero_invoice_v1.
  IF r.nothing_to_pay THEN due_on := NULL; END IF;
  UPDATE public.invoice_export_items SET status = 'sent', provider_status = 'exported_to_file', sent_at = now(), next_retry_at = NULL, error_code = NULL, updated_at = now() WHERE company_id = p_company_id AND id = r.id;
  UPDATE public.customer_invoices SET status = CASE WHEN r.nothing_to_pay THEN 'paid' ELSE 'sent' END, paid_at = CASE WHEN r.nothing_to_pay THEN now() END, issued_at = sent_on, due_date = due_on, updated_by = p_actor_user_id, updated_at = now() WHERE company_id = p_company_id AND id = r.invoice_id;
  INSERT INTO public.domain_events(company_id, event_type, aggregate_type, aggregate_id, actor_user_id, source, idempotency_key, payload)
  VALUES (p_company_id, 'invoice.sent', 'invoice_export_item', r.id::text, p_actor_user_id, 'invoice_file_export_v1', 'invoice-sent:' || r.id || ':handoff:' || handoff,
   jsonb_build_object('invoice_file_id', p_file_id, 'billing_month', f.billing_month, 'amount_inc_vat', r.amount_inc_vat, 'due_date', due_on)) RETURNING id INTO event;
  INSERT INTO public.event_outbox(company_id, domain_event_id, destination_type, destination_key, status, attempts, max_attempts, available_at, payload)
  VALUES (p_company_id, event, 'webhook', 'webhook_fanout_v1', 'queued', 0, 12, now() + gridex_invoice_file_archive.undo_window_v1(),
   jsonb_build_object('event_type', 'invoice.sent', 'aggregate_type', 'invoice_export_item', 'aggregate_id', r.id));
  IF f.preparation_kind IS NULL THEN
   -- Same members as queue_file_effects records.
   SELECT x.created_at, l.created_at INTO legacy_run, legacy_item FROM public.billing_export_runs x JOIN public.billing_export_run_items l ON l.company_id = x.company_id AND l.billing_export_run_id = x.id
   WHERE x.company_id = p_company_id AND x.id = r.export_run_id AND x.period_month = f.billing_month AND x.metadata->>'canonical_invoice_export_run_id' = x.id::text
    AND l.id = r.id AND (l.export_run_id IS NULL OR l.export_run_id = x.id);
   missing := missing OR NOT FOUND;
   INSERT INTO gridex_invoice_file_archive.file_effect_members VALUES (p_company_id, p_file_id, r.id, r.export_run_id, event, legacy_run, legacy_item);
  END IF;
 END LOOP;
 IF missing THEN
  UPDATE gridex_invoice_file_archive.legacy_projection_jobs SET status = 'held', reason = 'legacy_projection_scope_changed' WHERE company_id = p_company_id AND file_id = p_file_id;
 END IF;
 UPDATE public.invoice_export_runs x SET sent_items = n.sent, status = CASE WHEN n.sent = n.total THEN 'sent' ELSE x.status END,
  finished_at = CASE WHEN n.sent = n.total THEN now() ELSE x.finished_at END, updated_at = now()
 FROM (SELECT e.export_run_id, count(*) total, count(*) FILTER (WHERE e.status = 'sent') sent FROM public.invoice_export_items e WHERE e.company_id = p_company_id GROUP BY 1) n
 WHERE x.company_id = p_company_id AND x.id = n.export_run_id AND x.id IN (SELECT (b->>'id')::uuid FROM jsonb_array_elements(before_state->'runs') b);
 UPDATE gridex_invoice_file_archive.period_reconciliations SET reason = NULL, updated_at = clock_timestamp()
 WHERE company_id = p_company_id AND file_id = p_file_id AND reason = 'awaiting_verified_handoff';
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata)
 VALUES (p_company_id, p_actor_user_id, 'invoice_export_file', p_file_id::text, 'invoice_export_file.handoff_confirmed', jsonb_build_object('handoffId', handoff, 'invoices', cardinality(ids)));
 RETURN gridex_invoice_file_archive.read_handoff_v1(p_company_id, p_file_id) || '{"existing":false}';
END $$;

-- Only while nothing else has happened with any invoice in the file.
CREATE FUNCTION public.gridex_undo_invoice_file_handoff_v1(p_company_id uuid, p_file_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET lock_timeout TO '5s' AS $$
DECLARE h gridex_invoice_file_archive.handoffs; ids uuid[]; invoices uuid[]; events uuid[]; earlier text := coalesce(current_setting('app.gridex_billing_maintenance', true), '');
BEGIN
 PERFORM gridex_invoice_file_archive.lock_handoff_v1(p_company_id, p_file_id, p_actor_user_id);
 SELECT * INTO h FROM gridex_invoice_file_archive.handoffs x WHERE x.company_id = p_company_id AND x.file_id = p_file_id AND x.undone_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN gridex_invoice_file_archive.read_handoff_v1(p_company_id, p_file_id) || '{"existing":true}'; END IF;
 invoices := ARRAY(SELECT (x->>'id')::uuid FROM jsonb_array_elements(h.before_state->'invoices') x);
 ids := ARRAY(SELECT i.invoice_export_item_id FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = ANY(invoices));
 PERFORM 1 FROM public.invoice_export_items e WHERE e.company_id = p_company_id AND e.id = ANY(ids) ORDER BY e.id FOR UPDATE;
 PERFORM 1 FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = ANY(invoices) ORDER BY i.id FOR UPDATE;
 events := ARRAY(SELECT e.id FROM public.domain_events e WHERE e.company_id = p_company_id AND e.event_type = 'invoice.sent' AND e.idempotency_key IN (SELECT 'invoice-sent:' || x || ':handoff:' || h.id FROM unnest(ids) x));
 PERFORM 1 FROM public.event_outbox o WHERE o.company_id = p_company_id AND o.domain_event_id = ANY(events) ORDER BY o.id FOR UPDATE;
 IF h.confirmed_at <= now() - gridex_invoice_file_archive.undo_window_v1()
  OR (SELECT count(*) FROM public.invoice_export_items e WHERE e.company_id = p_company_id AND e.id = ANY(ids) AND e.status = 'sent' AND e.provider_status = 'exported_to_file' AND e.export_file_id = p_file_id) <> cardinality(invoices)
  OR (SELECT count(*) FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = ANY(invoices) AND ((i.status = 'sent' AND i.paid_at IS NULL) OR (i.status = 'paid' AND i.amount_to_pay = 0))) <> cardinality(invoices)
  OR EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id = p_company_id AND n.original_invoice_id = ANY(invoices))
  OR (SELECT count(*) FROM public.event_outbox o WHERE o.company_id = p_company_id AND o.domain_event_id = ANY(events) AND o.status = 'queued' AND o.attempts = 0) <> cardinality(invoices)
  OR EXISTS (SELECT FROM gridex_invoice_file_archive.legacy_projection_jobs j WHERE j.company_id = p_company_id AND j.file_id = p_file_id AND j.status = 'applied')
  OR EXISTS (SELECT FROM gridex_invoice_file_archive.period_reconciliations j WHERE j.company_id = p_company_id AND j.file_id = p_file_id AND j.status <> 'pending') THEN
  RAISE EXCEPTION 'invoice_file_handoff_undo_closed' USING ERRCODE = '55000';
 END IF;
 -- A sent item may never become sendable again. It keeps its file here, so it cannot enter a new one.
 PERFORM set_config('app.gridex_billing_maintenance', 'on', true);
 UPDATE public.invoice_export_items SET status = 'pending', provider_status = 'file_created', sent_at = NULL, updated_at = now() WHERE company_id = p_company_id AND id = ANY(ids);
 PERFORM set_config('app.gridex_billing_maintenance', earlier, true);
 UPDATE public.customer_invoices i SET status = 'draft', paid_at = NULL, issued_at = (b->>'issued_at')::timestamptz, due_date = (b->>'due_date')::date, updated_by = p_actor_user_id, updated_at = now()
 FROM jsonb_array_elements(h.before_state->'invoices') b WHERE i.company_id = p_company_id AND i.id = (b->>'id')::uuid;
 UPDATE public.billing_underlays u SET invoice_export_locked_at = (b->>'locked_at')::timestamptz, invoice_export_run_id = (b->>'run_id')::uuid, invoice_readiness_status = b->>'readiness', updated_at = now()
 FROM jsonb_array_elements(h.before_state->'underlays') b WHERE u.company_id = p_company_id AND u.id = (b->>'id')::uuid;
 UPDATE public.invoice_export_runs x SET status = b->>'status', sent_items = (b->>'sent_items')::integer, finished_at = (b->>'finished_at')::timestamptz, updated_at = now()
 FROM jsonb_array_elements(h.before_state->'runs') b WHERE x.company_id = p_company_id AND x.id = (b->>'id')::uuid;
 UPDATE public.event_outbox SET status = 'skipped', last_error = 'invoice_file_handoff_undone', updated_at = now() WHERE company_id = p_company_id AND domain_event_id = ANY(events);
 DELETE FROM gridex_invoice_file_archive.file_effect_members WHERE company_id = p_company_id AND file_id = p_file_id;
 DELETE FROM gridex_invoice_file_archive.legacy_projection_jobs WHERE company_id = p_company_id AND file_id = p_file_id;
 UPDATE gridex_invoice_file_archive.period_reconciliations SET reason = 'awaiting_verified_handoff', updated_at = clock_timestamp() WHERE company_id = p_company_id AND file_id = p_file_id;
 UPDATE gridex_invoice_file_archive.handoffs SET undone_by = p_actor_user_id, undone_at = clock_timestamp() WHERE id = h.id;
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata)
 VALUES (p_company_id, p_actor_user_id, 'invoice_export_file', p_file_id::text, 'invoice_export_file.handoff_undone', jsonb_build_object('handoffId', h.id, 'invoices', cardinality(invoices)));
 RETURN gridex_invoice_file_archive.read_handoff_v1(p_company_id, p_file_id) || '{"existing":false}';
END $$;

-- The month lock and the older export status may run for a file that has been handed over, once the undo window has closed.
DO $migration$
DECLARE p record; body text;
BEGIN
 FOR p IN SELECT * FROM (VALUES
  ('public.gridex_reconcile_invoice_export_period_v1(uuid,uuid)', $a$f.id=p_file_id AND f.handoff_phase='created')$a$,
   $a$f.id=p_file_id AND f.handoff_phase='created') AND NOT gridex_invoice_file_archive.handed_off_v1(p_company_id,p_file_id)$a$),
  ('public.gridex_list_due_invoice_export_period_reconciliations_v1(integer)', $a$f.handoff_phase='legacy_unverified'$a$,
   $a$(f.handoff_phase='legacy_unverified' OR gridex_invoice_file_archive.handed_off_v1(j.company_id,j.file_id))$a$),
  ('public.gridex_list_due_invoice_export_legacy_projections_v1(integer)', $a$ WHERE j.status='pending'$a$,
   $a$ WHERE NOT EXISTS (SELECT FROM gridex_invoice_file_archive.handoffs h WHERE h.company_id=j.company_id AND h.file_id=j.file_id AND h.undone_at IS NULL
    AND h.confirmed_at>now()-gridex_invoice_file_archive.undo_window_v1()) AND j.status='pending'$a$)
 ) v(signature, old_text, new_text) LOOP
  body := pg_get_functiondef(p.signature::regprocedure);
  IF cardinality(string_to_array(body, p.old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_file_handoff_source_changed: %', p.signature; END IF;
  EXECUTE replace(body, p.old_text, p.new_text);
 END LOOP;
END $migration$;

REVOKE ALL ON FUNCTION gridex_invoice_file_archive.undo_window_v1(), gridex_invoice_file_archive.handed_off_v1(uuid, uuid), gridex_invoice_file_archive.read_handoff_v1(uuid, uuid), gridex_invoice_file_archive.write_invoice_lines_v1(uuid, uuid),
 gridex_invoice_file_archive.write_invoice_lines_tg_v1(), gridex_invoice_file_archive.lock_handoff_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_read_invoice_file_handoffs_v1(uuid, uuid[]), public.gridex_confirm_invoice_file_handoff_v1(uuid, uuid, uuid), public.gridex_undo_invoice_file_handoff_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_invoice_file_handoffs_v1(uuid, uuid[]), public.gridex_confirm_invoice_file_handoff_v1(uuid, uuid, uuid), public.gridex_undo_invoice_file_handoff_v1(uuid, uuid, uuid) TO service_role;
COMMIT;
