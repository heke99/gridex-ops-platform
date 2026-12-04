-- GDPR art. 18 and invoice export (owner decision 2026-12-02,
-- docs/gdpr/erasure-flow.md). An active restriction that covers invoice_export
-- holds back the affected invoices and lets the rest of the batch continue,
-- instead of aborting the whole batch (20261203020050).
--
-- 1. invoice_export_items gets the status 'restricted_review' ("Spärrad – för
--    granskning"). Every existing sender, file builder and preview selects
--    status 'pending' (or failed/failed_retryable for a retry), so a held
--    invoice is never put in a file, sent or marked as sent.
-- 2. invoice_export_restriction_holds records each hold (invoice or indivisible
--    consolidated document), the stage (draft/build/transfer), the stopped file
--    and the release (restriction lifted or art. 18.2 exception documented).
-- 3. gridex_hold_restricted_invoice_exports_v1 holds restricted invoices and
--    consolidated documents when a file or a provider dispatch is built.
--    A consolidated document is held whole if any of its customers is restricted.
-- 4. gridex_begin_invoice_file_transfer_v1 runs immediately before a file is
--    handed off. If the file now contains restricted data and it has not been
--    handed off yet, the file is stopped (it stays immutable), the restricted
--    invoices are held and the allowed invoices are released so that a new
--    file (new identity) can be built with only them. A file that was already
--    handed off is never rebuilt (nothing is resent); it is only refused.
-- 5. gridex_release_restricted_invoice_exports_v1 returns a held invoice to
--    'pending' when the restriction no longer covers invoice_export, so it can
--    be exported separately. Sent invoices are never touched.
-- 6. Triggers: a new invoice of a restricted customer is created held (the
--    batch continues); attaching a restricted invoice or consolidated document
--    to a file, or creating the neutral file of a restricted consolidated
--    invoice, still fails (backstop); leaving 'restricted_review' needs a
--    released hold.
-- All commands are SECURITY DEFINER, EXECUTE only for service_role, tenant
-- bound (p_company_id), re-check billing_underlay.export for the actor and
-- write audit rows with ids and counts only.

-- 1. Status -------------------------------------------------------------------

ALTER TABLE public.invoice_export_items DROP CONSTRAINT invoice_export_items_status_check;
ALTER TABLE public.invoice_export_items ADD CONSTRAINT invoice_export_items_status_check CHECK (status = ANY (ARRAY[
  'pending', 'sent', 'failed', 'cancelled', 'credited', 'disputed', 'rejected', 'configuration_error', 'failed_retryable',
  'needs_review', 'restricted_review'])) NOT VALID;
ALTER TABLE public.invoice_export_items VALIDATE CONSTRAINT invoice_export_items_status_check;

-- 2. Tables -------------------------------------------------------------------

CREATE TABLE public.invoice_export_restriction_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  invoice_export_item_id uuid,
  group_invoice_id uuid,
  stage text NOT NULL CHECK (stage IN ('draft', 'build', 'transfer')),
  stopped_file_id uuid,
  held_by uuid,
  held_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  released_by uuid,
  release_basis text CHECK (release_basis IS NULL OR release_basis IN ('restriction_lifted', 'exception_documented')),
  CONSTRAINT invoice_export_restriction_holds_customer_fk FOREIGN KEY (customer_id, company_id)
    REFERENCES public.customers (id, company_id),
  CONSTRAINT invoice_export_restriction_holds_one_target CHECK ((invoice_export_item_id IS NULL) <> (group_invoice_id IS NULL)),
  CONSTRAINT invoice_export_restriction_holds_actor CHECK (held_by IS NOT NULL OR stage = 'draft'),
  CONSTRAINT invoice_export_restriction_holds_release CHECK (
    (released_at IS NULL) = (released_by IS NULL) AND (released_at IS NULL) = (release_basis IS NULL)),
  CONSTRAINT invoice_export_restriction_holds_stopped_file CHECK (stopped_file_id IS NULL OR stage = 'transfer')
);
CREATE UNIQUE INDEX invoice_export_restriction_holds_active_item_uidx
  ON public.invoice_export_restriction_holds (company_id, invoice_export_item_id)
  WHERE released_at IS NULL AND invoice_export_item_id IS NOT NULL;
CREATE UNIQUE INDEX invoice_export_restriction_holds_active_group_uidx
  ON public.invoice_export_restriction_holds (company_id, group_invoice_id)
  WHERE released_at IS NULL AND group_invoice_id IS NOT NULL;
CREATE INDEX invoice_export_restriction_holds_company_idx
  ON public.invoice_export_restriction_holds (company_id, held_at DESC) WHERE released_at IS NULL;
COMMENT ON TABLE public.invoice_export_restriction_holds IS
  'Invoices and consolidated documents held from invoice export by a GDPR art. 18 restriction (docs/gdpr/erasure-flow.md).';

-- The file row stays immutable; the stop records the decision and the members.
CREATE TABLE public.invoice_export_file_stops (
  company_id uuid NOT NULL,
  file_id uuid NOT NULL,
  stopped_at timestamptz NOT NULL DEFAULT now(),
  stopped_by uuid NOT NULL,
  held_item_ids uuid[] NOT NULL,
  held_group_invoice_ids uuid[] NOT NULL,
  released_item_ids uuid[] NOT NULL,
  released_group_invoice_ids uuid[] NOT NULL,
  mixed_members jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(mixed_members) = 'array'),
  rebuilt_file_id uuid,
  rebuilt_at timestamptz,
  rebuilt_by uuid,
  PRIMARY KEY (company_id, file_id),
  CONSTRAINT invoice_export_file_stops_file_fk FOREIGN KEY (company_id, file_id)
    REFERENCES public.invoice_export_files (company_id, id),
  CONSTRAINT invoice_export_file_stops_rebuilt_fk FOREIGN KEY (company_id, rebuilt_file_id)
    REFERENCES public.invoice_export_files (company_id, id),
  CONSTRAINT invoice_export_file_stops_rebuild CHECK (
    (rebuilt_file_id IS NULL) = (rebuilt_at IS NULL) AND (rebuilt_file_id IS NULL) = (rebuilt_by IS NULL)
    AND rebuilt_file_id IS DISTINCT FROM file_id),
  CONSTRAINT invoice_export_file_stops_held CHECK (cardinality(held_item_ids) + cardinality(held_group_invoice_ids) >= 1)
);
COMMENT ON TABLE public.invoice_export_file_stops IS
  'Invoice files stopped before handoff because they contain data under a GDPR art. 18 restriction.';

-- Each handoff (download) of a file; a handed-off file is never rebuilt.
CREATE TABLE public.invoice_export_file_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  file_id uuid NOT NULL,
  transferred_by uuid NOT NULL,
  transferred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoice_export_file_transfers_file_fk FOREIGN KEY (company_id, file_id)
    REFERENCES public.invoice_export_files (company_id, id)
);
CREATE INDEX invoice_export_file_transfers_file_idx ON public.invoice_export_file_transfers (company_id, file_id);

ALTER TABLE public.invoice_export_restriction_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_export_file_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_export_file_transfers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.invoice_export_restriction_holds, public.invoice_export_file_stops, public.invoice_export_file_transfers
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.invoice_export_restriction_holds, public.invoice_export_file_stops, public.invoice_export_file_transfers
  TO service_role;

-- 3. Checks -------------------------------------------------------------------

-- Every customer whose data a consolidated document carries: the draft owner,
-- the frozen customer document and the customers of its source underlays.
CREATE FUNCTION public.gridex_invoice_group_customers_v1(p_company_id uuid, p_group_invoice_id uuid)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(DISTINCT c ORDER BY c), ARRAY[]::uuid[]) FROM (
    SELECT d.customer_id FROM gridex_invoice_groups.drafts d
    WHERE d.company_id = p_company_id AND d.invoice_id = p_group_invoice_id
    UNION ALL
    SELECT doc.customer_id FROM gridex_invoice_groups.customer_documents doc
    WHERE doc.company_id = p_company_id AND doc.invoice_id = p_group_invoice_id
    UNION ALL
    SELECT u.customer_id FROM gridex_invoice_groups.sources s
    JOIN public.billing_underlays u ON u.company_id = s.company_id AND u.id = s.billing_underlay_id
    WHERE s.company_id = p_company_id AND s.invoice_id = p_group_invoice_id
  ) x(c) WHERE c IS NOT NULL
$$;

-- Restricted customers of a document (empty when export is allowed).
CREATE FUNCTION public.gridex_invoice_export_restricted_customers_v1(p_company_id uuid, p_customer_ids uuid[])
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(c ORDER BY c), ARRAY[]::uuid[]) FROM unnest(coalesce(p_customer_ids, ARRAY[]::uuid[])) c
  WHERE public.gridex_customer_processing_restricted_v1(p_company_id, c, 'invoice_export')
$$;

CREATE FUNCTION public.gridex_invoice_export_hold_actor_v1(p_company_id uuid, p_actor_user_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'invoice_export_hold_service_role_required';
  END IF;
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'invoice_export_hold_forbidden';
  END IF;
END $$;

CREATE FUNCTION public.gridex_invoice_export_hold_audit_v1(
  p_company_id uuid, p_actor_user_id uuid, p_entity_type text, p_entity_id uuid, p_action text, p_metadata jsonb
) RETURNS void LANGUAGE sql SET search_path = pg_catalog AS $$
  INSERT INTO public.audit_logs (actor_user_id, actor_type, system_actor, company_id, entity_type, entity_id, action, metadata)
  VALUES (p_actor_user_id, CASE WHEN p_actor_user_id IS NULL THEN 'system' ELSE 'user' END,
    CASE WHEN p_actor_user_id IS NULL THEN 'gridex_gdpr_restriction_guard' END,
    p_company_id, p_entity_type, p_entity_id::text, p_action, coalesce(p_metadata, '{}'::jsonb));
$$;

-- Holds one invoice (row locked by the caller). Returns true when the invoice is held.
CREATE FUNCTION public.gridex_invoice_export_hold_item_v1(
  p_item public.invoice_export_items, p_actor_user_id uuid, p_stage text, p_stopped_file_id uuid
) RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE v_hold uuid;
BEGIN
  INSERT INTO public.invoice_export_restriction_holds (company_id, customer_id, invoice_export_item_id, stage, stopped_file_id, held_by)
  VALUES (p_item.company_id, p_item.customer_id, p_item.id, p_stage, p_stopped_file_id, p_actor_user_id)
  ON CONFLICT DO NOTHING RETURNING id INTO v_hold;
  UPDATE public.invoice_export_items
  SET status = 'restricted_review', error_code = 'customer_processing_restricted', next_retry_at = NULL,
      export_file_id = NULL, provider_status = CASE WHEN p_stopped_file_id IS NULL THEN provider_status ELSE 'file_stopped' END,
      updated_at = now()
  WHERE company_id = p_item.company_id AND id = p_item.id;
  IF v_hold IS NOT NULL THEN
    PERFORM public.gridex_invoice_export_hold_audit_v1(p_item.company_id, p_actor_user_id, 'invoice_export_item', p_item.id,
      'invoice_export.restriction_held', jsonb_build_object('hold_id', v_hold, 'customer_id', p_item.customer_id,
        'stage', p_stage, 'stopped_file_id', p_stopped_file_id, 'previous_status', p_item.status));
  END IF;
  RETURN true;
END $$;

-- 4. Hold at build ------------------------------------------------------------

CREATE FUNCTION public.gridex_hold_restricted_invoice_exports_v1(
  p_company_id uuid, p_actor_user_id uuid, p_stage text, p_item_ids uuid[], p_group_invoice_ids uuid[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_item public.invoice_export_items%rowtype;
  v_held uuid[] := ARRAY[]::uuid[];
  v_held_groups uuid[] := ARRAY[]::uuid[];
  v_transferred uuid[] := ARRAY[]::uuid[];
  v_found integer := 0;
  v_group uuid;
  v_restricted uuid[];
  v_hold uuid;
BEGIN
  PERFORM public.gridex_invoice_export_hold_actor_v1(p_company_id, p_actor_user_id);
  IF p_stage IS NULL OR p_stage NOT IN ('build', 'transfer')
     OR cardinality(coalesce(p_item_ids, ARRAY[]::uuid[])) > 1000 OR cardinality(coalesce(p_group_invoice_ids, ARRAY[]::uuid[])) > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invoice_export_hold_invalid';
  END IF;

  FOR v_item IN
    SELECT * FROM public.invoice_export_items i
    WHERE i.company_id = p_company_id AND i.id = ANY (coalesce(p_item_ids, ARRAY[]::uuid[]))
    ORDER BY i.id FOR UPDATE
  LOOP
    v_found := v_found + 1;
    IF v_item.status = 'restricted_review' THEN
      v_held := v_held || v_item.id;
    ELSIF public.gridex_customer_processing_restricted_v1(p_company_id, v_item.customer_id, 'invoice_export') THEN
      -- Only an invoice that has not reached the provider or a file can be held.
      IF v_item.status IN ('pending', 'failed', 'failed_retryable') AND v_item.export_file_id IS NULL
         AND v_item.provider_invoice_guid IS NULL AND v_item.provider_invoice_id IS NULL
         AND v_item.provider_delivery_uncertain IS NOT TRUE THEN
        PERFORM public.gridex_invoice_export_hold_item_v1(v_item, p_actor_user_id, p_stage, NULL);
        v_held := v_held || v_item.id;
      ELSE
        v_transferred := v_transferred || v_item.id;
      END IF;
    END IF;
  END LOOP;
  IF v_found <> (SELECT count(DISTINCT x) FROM unnest(coalesce(p_item_ids, ARRAY[]::uuid[])) x) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'invoice_export_hold_item_not_found';
  END IF;

  FOR v_group IN SELECT DISTINCT g FROM unnest(coalesce(p_group_invoice_ids, ARRAY[]::uuid[])) g ORDER BY g LOOP
    IF NOT EXISTS (SELECT 1 FROM gridex_invoice_groups.drafts d WHERE d.company_id = p_company_id AND d.invoice_id = v_group)
       AND NOT EXISTS (SELECT 1 FROM gridex_invoice_groups.customer_documents doc
                       WHERE doc.company_id = p_company_id AND doc.invoice_id = v_group) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'invoice_export_hold_item_not_found';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('invoice-export-hold-group:' || p_company_id::text || ':' || v_group::text, 0));
    IF EXISTS (SELECT 1 FROM public.invoice_export_restriction_holds h
               WHERE h.company_id = p_company_id AND h.group_invoice_id = v_group AND h.released_at IS NULL) THEN
      v_held_groups := v_held_groups || v_group;
      CONTINUE;
    END IF;
    v_restricted := public.gridex_invoice_export_restricted_customers_v1(p_company_id,
      public.gridex_invoice_group_customers_v1(p_company_id, v_group));
    IF cardinality(v_restricted) > 0 THEN
      INSERT INTO public.invoice_export_restriction_holds (company_id, customer_id, group_invoice_id, stage, held_by)
      VALUES (p_company_id, v_restricted[1], v_group, p_stage, p_actor_user_id)
      RETURNING id INTO v_hold;
      PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_group', v_group,
        'invoice_export.restriction_held', jsonb_build_object('hold_id', v_hold, 'restricted_customer_ids', to_jsonb(v_restricted),
          'stage', p_stage));
      v_held_groups := v_held_groups || v_group;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('heldItemIds', to_jsonb(v_held), 'heldGroupInvoiceIds', to_jsonb(v_held_groups),
    'restrictedTransferredItemIds', to_jsonb(v_transferred));
END $$;

-- Read-only: which of the given invoices/documents are held right now.
CREATE FUNCTION public.gridex_invoice_export_active_holds_v1(p_company_id uuid, p_item_ids uuid[], p_group_invoice_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'heldItemIds', coalesce((SELECT jsonb_agg(h.invoice_export_item_id ORDER BY h.invoice_export_item_id)
      FROM public.invoice_export_restriction_holds h
      WHERE h.company_id = p_company_id AND h.released_at IS NULL
        AND h.invoice_export_item_id = ANY (coalesce(p_item_ids, ARRAY[]::uuid[]))), '[]'::jsonb),
    'heldGroupInvoiceIds', coalesce((SELECT jsonb_agg(h.group_invoice_id ORDER BY h.group_invoice_id)
      FROM public.invoice_export_restriction_holds h
      WHERE h.company_id = p_company_id AND h.released_at IS NULL
        AND h.group_invoice_id = ANY (coalesce(p_group_invoice_ids, ARRAY[]::uuid[]))), '[]'::jsonb))
$$;

-- 5. Check immediately before a file is handed off ------------------------------

CREATE FUNCTION public.gridex_begin_invoice_file_transfer_v1(p_company_id uuid, p_file_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_file public.invoice_export_files%rowtype;
  v_stop public.invoice_export_file_stops%rowtype;
  v_item public.invoice_export_items%rowtype;
  v_mixed boolean;
  v_item_ids uuid[];
  v_group_ids uuid[];
  v_restricted_items uuid[];
  v_restricted_groups uuid[] := ARRAY[]::uuid[];
  v_released_items uuid[] := ARRAY[]::uuid[];
  v_released_groups uuid[];
  v_members jsonb := '[]'::jsonb;
  v_group uuid;
  v_restricted uuid[];
  v_hold uuid;
  v_transfer uuid;
  v_handed_off boolean;
BEGIN
  PERFORM public.gridex_invoice_export_hold_actor_v1(p_company_id, p_actor_user_id);
  IF p_file_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'invoice_file_not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('invoice-file-transfer:' || p_company_id::text || ':' || p_file_id::text, 0));
  SELECT * INTO v_file FROM public.invoice_export_files WHERE company_id = p_company_id AND id = p_file_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'invoice_file_not_found';
  END IF;
  SELECT * INTO v_stop FROM public.invoice_export_file_stops WHERE company_id = p_company_id AND file_id = p_file_id;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'stopped', 'fileId', p_file_id, 'stoppedAt', v_stop.stopped_at,
      'heldItemIds', to_jsonb(v_stop.held_item_ids), 'heldGroupInvoiceIds', to_jsonb(v_stop.held_group_invoice_ids),
      'releasedItemIds', to_jsonb(v_stop.released_item_ids), 'releasedGroupInvoiceIds', to_jsonb(v_stop.released_group_invoice_ids),
      'rebuiltFileId', v_stop.rebuilt_file_id, 'billingMonth', v_file.billing_month, 'provider', v_file.provider,
      'environment', v_file.environment, 'mixed', v_file.preparation_kind IS NOT NULL);
  END IF;

  v_mixed := v_file.preparation_kind IS NOT NULL;
  IF v_mixed THEN
    SELECT coalesce(array_agg(m.item_id ORDER BY m.item_id) FILTER (WHERE m.item_id IS NOT NULL), ARRAY[]::uuid[]),
           coalesce(array_agg(m.group_invoice_id ORDER BY m.group_invoice_id) FILTER (WHERE m.group_invoice_id IS NOT NULL), ARRAY[]::uuid[]),
           coalesce(jsonb_agg(jsonb_build_object('position', m.position, 'itemId', m.item_id, 'groupInvoiceId', m.group_invoice_id)
             ORDER BY m.position), '[]'::jsonb)
      INTO v_item_ids, v_group_ids, v_members
    FROM gridex_invoice_file_archive.mixed_members m WHERE m.company_id = p_company_id AND m.file_id = p_file_id;
  ELSE
    SELECT coalesce(array_agg((r ->> 'invoice_export_item_id')::uuid ORDER BY (r ->> 'invoice_export_item_id')::uuid), ARRAY[]::uuid[])
      INTO v_item_ids FROM jsonb_array_elements(v_file.rows) r;
    v_group_ids := ARRAY[]::uuid[];
  END IF;

  SELECT coalesce(array_agg(i.id ORDER BY i.id), ARRAY[]::uuid[]) INTO v_restricted_items
  FROM public.invoice_export_items i
  WHERE i.company_id = p_company_id AND i.id = ANY (v_item_ids)
    AND public.gridex_customer_processing_restricted_v1(p_company_id, i.customer_id, 'invoice_export');
  FOREACH v_group IN ARRAY v_group_ids LOOP
    IF cardinality(public.gridex_invoice_export_restricted_customers_v1(p_company_id,
         public.gridex_invoice_group_customers_v1(p_company_id, v_group))) > 0 THEN
      v_restricted_groups := v_restricted_groups || v_group;
    END IF;
  END LOOP;

  IF cardinality(v_restricted_items) = 0 AND cardinality(v_restricted_groups) = 0 THEN
    INSERT INTO public.invoice_export_file_transfers (company_id, file_id, transferred_by)
    VALUES (p_company_id, p_file_id, p_actor_user_id) RETURNING id INTO v_transfer;
    RETURN jsonb_build_object('status', 'allowed', 'fileId', p_file_id, 'transferId', v_transfer);
  END IF;

  -- Already handed off (or a legacy file of unknown handoff, or an invoice in it
  -- already reached the provider): never rebuild, nothing is resent.
  v_handed_off := v_file.handoff_phase IS DISTINCT FROM 'created'
    OR EXISTS (SELECT 1 FROM public.invoice_export_file_transfers t WHERE t.company_id = p_company_id AND t.file_id = p_file_id)
    OR EXISTS (SELECT 1 FROM public.invoice_export_items i WHERE i.company_id = p_company_id AND i.id = ANY (v_item_ids)
               AND (i.status <> 'pending' OR i.export_file_id IS DISTINCT FROM p_file_id
                    OR i.provider_invoice_guid IS NOT NULL OR i.provider_invoice_id IS NOT NULL));
  IF v_handed_off THEN
    PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_export_file', p_file_id,
      'invoice_export_file.transfer_refused', jsonb_build_object('reason', 'restricted_after_handoff',
        'restricted_item_ids', to_jsonb(v_restricted_items), 'restricted_group_invoice_ids', to_jsonb(v_restricted_groups)));
    RETURN jsonb_build_object('status', 'restricted_after_handoff', 'fileId', p_file_id,
      'restrictedItemIds', to_jsonb(v_restricted_items), 'restrictedGroupInvoiceIds', to_jsonb(v_restricted_groups));
  END IF;

  -- Stop the file: hold the restricted members, release the allowed ones for a new file.
  FOR v_item IN
    SELECT * FROM public.invoice_export_items i
    WHERE i.company_id = p_company_id AND i.id = ANY (v_item_ids) ORDER BY i.id FOR UPDATE
  LOOP
    IF v_item.id = ANY (v_restricted_items) THEN
      PERFORM public.gridex_invoice_export_hold_item_v1(v_item, p_actor_user_id, 'transfer', p_file_id);
    ELSE
      UPDATE public.invoice_export_items SET export_file_id = NULL, provider_status = 'file_stopped', updated_at = now()
      WHERE company_id = p_company_id AND id = v_item.id;
      v_released_items := v_released_items || v_item.id;
    END IF;
  END LOOP;
  FOREACH v_group IN ARRAY v_restricted_groups LOOP
    v_restricted := public.gridex_invoice_export_restricted_customers_v1(p_company_id,
      public.gridex_invoice_group_customers_v1(p_company_id, v_group));
    INSERT INTO public.invoice_export_restriction_holds (company_id, customer_id, group_invoice_id, stage, stopped_file_id, held_by)
    VALUES (p_company_id, v_restricted[1], v_group, 'transfer', p_file_id, p_actor_user_id)
    ON CONFLICT DO NOTHING RETURNING id INTO v_hold;
    PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_group', v_group,
      'invoice_export.restriction_held', jsonb_build_object('hold_id', v_hold, 'restricted_customer_ids', to_jsonb(v_restricted),
        'stage', 'transfer', 'stopped_file_id', p_file_id));
  END LOOP;
  SELECT coalesce(array_agg(g ORDER BY g), ARRAY[]::uuid[]) INTO v_released_groups
  FROM unnest(v_group_ids) g WHERE NOT (g = ANY (v_restricted_groups));
  -- A consolidated or individual invoice may belong to one mixed file only; the
  -- membership of the stopped file is preserved on the stop row.
  IF v_mixed THEN
    DELETE FROM gridex_invoice_file_archive.mixed_members WHERE company_id = p_company_id AND file_id = p_file_id;
  END IF;

  INSERT INTO public.invoice_export_file_stops (company_id, file_id, stopped_by, held_item_ids, held_group_invoice_ids,
    released_item_ids, released_group_invoice_ids, mixed_members)
  VALUES (p_company_id, p_file_id, p_actor_user_id, v_restricted_items, v_restricted_groups, v_released_items, v_released_groups,
    v_members);
  PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_export_file', p_file_id,
    'invoice_export_file.stopped', jsonb_build_object('held_item_count', cardinality(v_restricted_items),
      'held_group_count', cardinality(v_restricted_groups), 'released_item_count', cardinality(v_released_items),
      'released_group_count', cardinality(v_released_groups)));
  RETURN jsonb_build_object('status', 'stopped', 'fileId', p_file_id, 'stoppedAt', now(),
    'heldItemIds', to_jsonb(v_restricted_items), 'heldGroupInvoiceIds', to_jsonb(v_restricted_groups),
    'releasedItemIds', to_jsonb(v_released_items), 'releasedGroupInvoiceIds', to_jsonb(v_released_groups),
    'rebuiltFileId', NULL, 'billingMonth', v_file.billing_month, 'provider', v_file.provider,
    'environment', v_file.environment, 'mixed', v_mixed);
END $$;

-- Links a stopped file to the new file built with only the released invoices.
CREATE FUNCTION public.gridex_record_invoice_file_rebuild_v1(
  p_company_id uuid, p_stopped_file_id uuid, p_rebuilt_file_id uuid, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_stop public.invoice_export_file_stops%rowtype;
  v_file public.invoice_export_files%rowtype;
  v_members uuid[];
BEGIN
  PERFORM public.gridex_invoice_export_hold_actor_v1(p_company_id, p_actor_user_id);
  SELECT * INTO v_stop FROM public.invoice_export_file_stops WHERE company_id = p_company_id AND file_id = p_stopped_file_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'invoice_file_stop_not_found';
  END IF;
  IF v_stop.rebuilt_file_id IS NOT NULL THEN
    IF v_stop.rebuilt_file_id = p_rebuilt_file_id THEN
      RETURN jsonb_build_object('fileId', p_stopped_file_id, 'rebuiltFileId', p_rebuilt_file_id, 'replayed', true);
    END IF;
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'invoice_file_already_rebuilt';
  END IF;
  SELECT * INTO v_file FROM public.invoice_export_files WHERE company_id = p_company_id AND id = p_rebuilt_file_id;
  IF NOT FOUND OR v_file.created_at < v_stop.stopped_at OR v_file.billing_month IS DISTINCT FROM
       (SELECT f.billing_month FROM public.invoice_export_files f WHERE f.company_id = p_company_id AND f.id = p_stopped_file_id) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invoice_file_rebuild_invalid';
  END IF;
  -- The new file holds only released members of the stopped file: nothing held, nothing else.
  IF v_file.preparation_kind IS NOT NULL THEN
    SELECT coalesce(array_agg(coalesce(m.item_id, m.group_invoice_id)), ARRAY[]::uuid[]) INTO v_members
    FROM gridex_invoice_file_archive.mixed_members m WHERE m.company_id = p_company_id AND m.file_id = p_rebuilt_file_id;
  ELSE
    SELECT coalesce(array_agg((r ->> 'invoice_export_item_id')::uuid), ARRAY[]::uuid[]) INTO v_members
    FROM jsonb_array_elements(v_file.rows) r;
  END IF;
  IF cardinality(v_members) = 0 OR NOT (v_members <@ (v_stop.released_item_ids || v_stop.released_group_invoice_ids)) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invoice_file_rebuild_invalid';
  END IF;
  UPDATE public.invoice_export_file_stops SET rebuilt_file_id = p_rebuilt_file_id, rebuilt_at = now(), rebuilt_by = p_actor_user_id
  WHERE company_id = p_company_id AND file_id = p_stopped_file_id;
  PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_export_file', p_stopped_file_id,
    'invoice_export_file.rebuilt', jsonb_build_object('rebuilt_file_id', p_rebuilt_file_id, 'member_count', cardinality(v_members)));
  RETURN jsonb_build_object('fileId', p_stopped_file_id, 'rebuiltFileId', p_rebuilt_file_id, 'replayed', false);
END $$;

-- 6. Release ------------------------------------------------------------------

CREATE FUNCTION public.gridex_release_restricted_invoice_exports_v1(
  p_company_id uuid, p_actor_user_id uuid, p_item_ids uuid[], p_group_invoice_ids uuid[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_hold public.invoice_export_restriction_holds%rowtype;
  v_customers uuid[];
  v_basis text;
  v_released uuid[] := ARRAY[]::uuid[];
  v_released_groups uuid[] := ARRAY[]::uuid[];
  v_still uuid[] := ARRAY[]::uuid[];
  v_status text;
BEGIN
  PERFORM public.gridex_invoice_export_hold_actor_v1(p_company_id, p_actor_user_id);
  IF cardinality(coalesce(p_item_ids, ARRAY[]::uuid[])) + cardinality(coalesce(p_group_invoice_ids, ARRAY[]::uuid[])) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invoice_export_hold_invalid';
  END IF;
  FOR v_hold IN
    SELECT * FROM public.invoice_export_restriction_holds h
    WHERE h.company_id = p_company_id AND h.released_at IS NULL
      AND (h.invoice_export_item_id = ANY (coalesce(p_item_ids, ARRAY[]::uuid[]))
           OR h.group_invoice_id = ANY (coalesce(p_group_invoice_ids, ARRAY[]::uuid[])))
    ORDER BY h.id FOR UPDATE
  LOOP
    IF v_hold.group_invoice_id IS NOT NULL THEN
      v_customers := public.gridex_invoice_group_customers_v1(p_company_id, v_hold.group_invoice_id) || v_hold.customer_id;
    ELSE
      SELECT ARRAY[i.customer_id], i.status INTO v_customers, v_status FROM public.invoice_export_items i
      WHERE i.company_id = p_company_id AND i.id = v_hold.invoice_export_item_id FOR UPDATE;
    END IF;
    IF cardinality(public.gridex_invoice_export_restricted_customers_v1(p_company_id, v_customers)) > 0 THEN
      v_still := v_still || coalesce(v_hold.invoice_export_item_id, v_hold.group_invoice_id);
      CONTINUE;
    END IF;
    -- Still in force but not for invoice export: an art. 18.2 exception is documented.
    v_basis := CASE WHEN EXISTS (
        SELECT 1 FROM public.customer_processing_restrictions r
        WHERE r.company_id = p_company_id AND r.customer_id = ANY (v_customers) AND r.status IN ('active', 'lift_decided')
          AND r.effective_from <= statement_timestamp() AND 'invoice_export' = ANY (r.operations))
      THEN 'exception_documented' ELSE 'restriction_lifted' END;
    UPDATE public.invoice_export_restriction_holds
    SET released_at = now(), released_by = p_actor_user_id, release_basis = v_basis WHERE id = v_hold.id;
    IF v_hold.invoice_export_item_id IS NOT NULL THEN
      IF v_status = 'restricted_review' THEN
        UPDATE public.invoice_export_items
        SET status = 'pending', error_code = NULL,
            provider_status = CASE WHEN provider_status = 'file_stopped' THEN NULL ELSE provider_status END, updated_at = now()
        WHERE company_id = p_company_id AND id = v_hold.invoice_export_item_id AND status = 'restricted_review';
      END IF;
      v_released := v_released || v_hold.invoice_export_item_id;
    ELSE
      v_released_groups := v_released_groups || v_hold.group_invoice_id;
    END IF;
    PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id,
      CASE WHEN v_hold.group_invoice_id IS NULL THEN 'invoice_export_item' ELSE 'invoice_group' END,
      coalesce(v_hold.invoice_export_item_id, v_hold.group_invoice_id), 'invoice_export.restriction_released',
      jsonb_build_object('hold_id', v_hold.id, 'release_basis', v_basis, 'held_at', v_hold.held_at, 'stage', v_hold.stage));
  END LOOP;
  RETURN jsonb_build_object('releasedItemIds', to_jsonb(v_released), 'releasedGroupInvoiceIds', to_jsonb(v_released_groups),
    'stillRestrictedIds', to_jsonb(v_still));
END $$;

-- Active holds of the company for the billing page.
CREATE FUNCTION public.gridex_list_invoice_export_restriction_holds_v1(p_company_id uuid, p_actor_user_id uuid, p_limit integer DEFAULT 200)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.gridex_invoice_export_hold_actor_v1(p_company_id, p_actor_user_id);
  RETURN coalesce((SELECT jsonb_agg(row_value ORDER BY row_value ->> 'heldAt' DESC) FROM (
    SELECT jsonb_build_object('holdId', h.id, 'invoiceExportItemId', h.invoice_export_item_id, 'groupInvoiceId', h.group_invoice_id,
      'customerId', h.customer_id, 'customerNumber', c.customer_number, 'stage', h.stage, 'stoppedFileId', h.stopped_file_id,
      'heldAt', h.held_at, 'billingMonth', run.billing_month, 'amountIncVat', i.amount_inc_vat,
      'releasable', cardinality(public.gridex_invoice_export_restricted_customers_v1(p_company_id,
        CASE WHEN h.group_invoice_id IS NULL THEN ARRAY[h.customer_id]
             ELSE public.gridex_invoice_group_customers_v1(p_company_id, h.group_invoice_id) || h.customer_id END)) = 0) row_value
    FROM public.invoice_export_restriction_holds h
    JOIN public.customers c ON c.company_id = h.company_id AND c.id = h.customer_id
    LEFT JOIN public.invoice_export_items i ON i.company_id = h.company_id AND i.id = h.invoice_export_item_id
    LEFT JOIN public.invoice_export_runs run ON run.company_id = i.company_id AND run.id = i.export_run_id
    WHERE h.company_id = p_company_id AND h.released_at IS NULL
    ORDER BY h.held_at DESC LIMIT greatest(1, least(coalesce(p_limit, 200), 500))) x), '[]'::jsonb);
END $$;

-- 7. Triggers -----------------------------------------------------------------

-- Replaces the invoice_export branch of 20261203020050 for invoice_export_items.
DROP TRIGGER zzz_gdpr_processing_restriction_guard ON public.invoice_export_items;

CREATE FUNCTION public.gridex_invoice_export_restriction_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_hold uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- A new invoice of a restricted customer is created held; the batch continues.
    IF NEW.customer_id IS NOT NULL AND NEW.status = 'pending'
       AND public.gridex_customer_processing_restricted_v1(NEW.company_id, NEW.customer_id, 'invoice_export') THEN
      NEW.status := 'restricted_review';
      NEW.error_code := 'customer_processing_restricted';
      INSERT INTO public.invoice_export_restriction_holds (company_id, customer_id, invoice_export_item_id, stage)
      VALUES (NEW.company_id, NEW.customer_id, NEW.id, 'draft') RETURNING id INTO v_hold;
      PERFORM public.gridex_invoice_export_hold_audit_v1(NEW.company_id, NULL, 'invoice_export_item', NEW.id,
        'invoice_export.restriction_held', jsonb_build_object('hold_id', v_hold, 'customer_id', NEW.customer_id, 'stage', 'draft'));
    ELSIF NEW.status = 'restricted_review' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invoice_export_restricted_review_requires_hold';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'restricted_review' AND NOT EXISTS (
        SELECT 1 FROM public.invoice_export_restriction_holds h
        WHERE h.company_id = NEW.company_id AND h.invoice_export_item_id = NEW.id AND h.released_at IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invoice_export_restricted_review_requires_hold';
    END IF;
    IF OLD.status = 'restricted_review' AND EXISTS (
        SELECT 1 FROM public.invoice_export_restriction_holds h
        WHERE h.company_id = NEW.company_id AND h.invoice_export_item_id = NEW.id AND h.released_at IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'invoice_export_restricted_review_held',
        HINT = 'Fakturan är spärrad för granskning (GDPR art. 18). Släpp den först när begränsningen inte längre gäller fakturaexport.';
    END IF;
  END IF;
  -- Backstop at build: a restricted invoice is never attached to a file.
  IF NEW.export_file_id IS NOT NULL AND NEW.export_file_id IS DISTINCT FROM OLD.export_file_id THEN
    IF NEW.status = 'restricted_review' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_processing_restricted', DETAIL = 'invoice_export';
    END IF;
    PERFORM public.gridex_assert_customer_processing_allowed_v1(NEW.company_id, NEW.customer_id, 'invoice_export');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_invoice_export_restriction_guard_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER zzz_gdpr_invoice_export_restriction_guard BEFORE INSERT OR UPDATE OF export_file_id, status ON public.invoice_export_items
  FOR EACH ROW EXECUTE FUNCTION public.gridex_invoice_export_restriction_guard_v1();

-- Backstop at build for consolidated documents in a mixed file and for their neutral files.
CREATE FUNCTION public.gridex_invoice_group_file_restriction_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_group uuid := CASE TG_TABLE_NAME WHEN 'neutral_files' THEN (to_jsonb(NEW) ->> 'invoice_id')::uuid
                                          ELSE (to_jsonb(NEW) ->> 'group_invoice_id')::uuid END;
BEGIN
  IF v_group IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.invoice_export_restriction_holds h
              WHERE h.company_id = NEW.company_id AND h.group_invoice_id = v_group AND h.released_at IS NULL)
      OR cardinality(public.gridex_invoice_export_restricted_customers_v1(NEW.company_id,
           public.gridex_invoice_group_customers_v1(NEW.company_id, v_group))) > 0) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_processing_restricted', DETAIL = 'invoice_export';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_invoice_group_file_restriction_guard_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER zzz_gdpr_invoice_group_restriction_guard BEFORE INSERT ON gridex_invoice_file_archive.mixed_members
  FOR EACH ROW EXECUTE FUNCTION public.gridex_invoice_group_file_restriction_guard_v1();
-- The same backstop for the neutral file of one issued consolidated invoice.
CREATE TRIGGER zzz_gdpr_invoice_group_restriction_guard BEFORE INSERT ON gridex_invoice_groups.neutral_files
  FOR EACH ROW EXECUTE FUNCTION public.gridex_invoice_group_file_restriction_guard_v1();

-- 8. Grants -------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.gridex_invoice_group_customers_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_invoice_export_restricted_customers_v1(uuid, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_invoice_export_hold_actor_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_invoice_export_hold_audit_v1(uuid, uuid, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_invoice_export_hold_item_v1(public.invoice_export_items, uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_hold_restricted_invoice_exports_v1(uuid, uuid, text, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_invoice_export_active_holds_v1(uuid, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_begin_invoice_file_transfer_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_record_invoice_file_rebuild_v1(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_release_restricted_invoice_exports_v1(uuid, uuid, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_list_invoice_export_restriction_holds_v1(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_hold_restricted_invoice_exports_v1(uuid, uuid, text, uuid[], uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_export_active_holds_v1(uuid, uuid[], uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_begin_invoice_file_transfer_v1(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_record_invoice_file_rebuild_v1(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_release_restricted_invoice_exports_v1(uuid, uuid, uuid[], uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_list_invoice_export_restriction_holds_v1(uuid, uuid, integer) TO service_role;
