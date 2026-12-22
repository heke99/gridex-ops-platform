-- En attesterad manuell rad låg kvar för alltid när avtalet byttes ut eller tog slut.
--   * Raden följer kunden till efterföljaravtalet: ett genomfört avtalsbyte, eller kundens nyare avtal för samma mätpunkt
--     när det gamla är avslutat. Den används fortfarande på exakt en faktura.
--   * Finns inget avtal kvar att fakturera och slutfakturan är utfärdad: ersättning och avdrag blir en utbetalning till
--     kunden (den gemensamma återbetalningsuppgiften) och raden kan inte längre faktureras. En avgift blir en uppgift till
--     personalen, som ångrar raden eller tar ut den på annat sätt.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $prerequisites$
BEGIN
  IF to_regprocedure('gridex_invoice_groups.request_customer_refund_v1(uuid,uuid,uuid,text,uuid,numeric,text,date,uuid)') IS NULL
    OR to_regclass('public.customer_supply_contract_changes') IS NULL THEN
    RAISE EXCEPTION 'manual_invoice_line_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$prerequisites$;

ALTER TABLE gridex_invoice_groups.manual_invoice_lines
  DROP CONSTRAINT manual_invoice_lines_status_check,
  ADD CONSTRAINT manual_invoice_lines_status_check CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn', 'applied', 'refunded')),
  ADD CONSTRAINT manual_invoice_lines_refunded CHECK (status <> 'refunded' OR (kind <> 'fee' AND decided_by IS NOT NULL));

-- Avtalet och dess efterföljare, i kundens och bolagets egna avtal.
CREATE FUNCTION gridex_invoice_groups.manual_line_contracts_v1(p_company uuid, p_customer uuid, p_contract uuid) RETURNS SETOF uuid
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  WITH RECURSIVE chain AS (
    SELECT p_contract AS id
    UNION
    SELECT later.id FROM chain
    JOIN public.customer_contracts earlier ON (earlier.company_id, earlier.customer_id, earlier.id) = (p_company, p_customer, chain.id)
    JOIN public.customer_contracts later ON (later.company_id, later.customer_id) = (p_company, p_customer) AND later.id <> earlier.id
      AND coalesce(later.energy_direction, 'consumption') = 'consumption'
      AND (EXISTS (SELECT FROM public.customer_supply_contract_changes x WHERE x.company_id = p_company AND x.customer_id = p_customer
              AND x.status = 'applied' AND (x.old_contract_id, x.new_contract_id) = (earlier.id, later.id))
        OR (earlier.status IN ('terminated', 'expired', 'cancelled') AND later.metering_point_id = earlier.metering_point_id
          AND later.created_at > earlier.created_at AND later.signed_at IS NOT NULL AND later.status IN ('signed', 'active', 'terminated', 'expired')))
  )
  SELECT id FROM chain
$$;

-- Avtalet får ingen mer ordinarie faktura: det är avslutat, leveransen har upphört, inget utkast väntar och fakturan för
-- den sista dagen är utfärdad. Ett avtal som aldrig levererade får aldrig någon faktura.
CREATE FUNCTION gridex_invoice_groups.manual_line_contract_finished_v1(p_company uuid, p_customer uuid, p_contract uuid, p_today date) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce((SELECT k.status IN ('terminated', 'expired', 'cancelled') FROM public.customer_contracts k
      WHERE (k.company_id, k.customer_id, k.id) = (p_company, p_customer, p_contract)), false)
    AND NOT EXISTS (SELECT FROM public.customer_invoices i WHERE i.company_id = p_company AND i.customer_id = p_customer
      AND coalesce(i.customer_contract_id, i.contract_id) = p_contract AND i.status = 'draft')
    AND NOT EXISTS (SELECT FROM public.customer_legal_records r WHERE r.company_id = p_company AND r.customer_id = p_customer
      AND r.contract_id = p_contract AND r.kind = 'final_invoice_watch' AND r.closed_at IS NULL
      AND NOT public.gridex_final_invoice_watch_is_fulfilled_v1(r))
    AND NOT EXISTS (SELECT FROM public.customer_supply_periods s WHERE s.company_id = p_company AND s.customer_id = p_customer
      AND coalesce(s.customer_contract_id, s.contract_id) = p_contract AND s.status IS DISTINCT FROM 'cancelled'
      AND (coalesce(s.actual_end_date, s.end_date) IS NULL OR coalesce(s.actual_end_date, s.end_date) > p_today
        OR NOT public.gridex_final_invoice_is_issued_v1(p_company, p_customer, p_contract, NULL,
          greatest(coalesce(s.actual_end_date, s.end_date) - 1, coalesce(s.actual_start_date, s.start_date)))))
$$;

-- Prisberäkningen, låsningen, listan och "ta med på utkastet" läser raden för avtalet och dess efterföljare.
DO $patch$
DECLARE
  target record;
  body text;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('public.gridex_manual_invoice_lines_for_pricing_v1(uuid,uuid)', 1,
      'ON (m.company_id, m.customer_id, m.customer_contract_id) = (u.company_id, u.customer_id, coalesce(u.customer_contract_id, u.contract_id))',
      'ON (m.company_id, m.customer_id) = (u.company_id, u.customer_id)
      AND coalesce(u.customer_contract_id, u.contract_id) IN (SELECT gridex_invoice_groups.manual_line_contracts_v1(m.company_id, m.customer_id, m.customer_contract_id))'),
    ('gridex_invoice_groups.settle_manual_invoice_lines_v1()', 1, 'OR line.customer_contract_id IS DISTINCT FROM contract',
      'OR contract IS NULL OR contract NOT IN (SELECT gridex_invoice_groups.manual_line_contracts_v1(line.company_id, line.customer_id, line.customer_contract_id))'),
    ('gridex_invoice_groups.manual_line_open_draft_v1(uuid,uuid,uuid)', 1, 'coalesce(u.customer_contract_id, u.contract_id) = p_contract',
      'coalesce(u.customer_contract_id, u.contract_id) IN (SELECT gridex_invoice_groups.manual_line_contracts_v1(p_company, p_customer, p_contract))')
  ) t(signature, hits, old_text, new_text) LOOP
    body := pg_get_functiondef(target.signature::regprocedure);
    IF length(body) - length(replace(body, target.old_text, '')) <> target.hits * length(target.old_text) THEN
      RAISE EXCEPTION 'manual_invoice_line_source_mismatch: %', target.signature USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(body, target.old_text, target.new_text);
  END LOOP;
END
$patch$;

CREATE UNIQUE INDEX customer_operation_tasks_manual_line_uidx ON public.customer_operation_tasks (company_id, (metadata->>'manual_invoice_line_id'))
  WHERE task_type = 'manual_invoice_line_left';

-- Dagligen per bolag: rader som ingen ordinarie faktura längre kan ta.
CREATE FUNCTION public.gridex_settle_left_manual_invoice_lines_v1(p_company_id uuid, p_today date) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  line gridex_invoice_groups.manual_invoice_lines%ROWTYPE;
  handled integer := 0;
  added integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_today IS NULL THEN
    RAISE EXCEPTION 'manual_invoice_line_forbidden' USING ERRCODE = '42501';
  END IF;
  FOR line IN SELECT m.* FROM gridex_invoice_groups.manual_invoice_lines m
    WHERE m.company_id = p_company_id AND m.status = 'approved'
      AND NOT EXISTS (SELECT FROM gridex_invoice_groups.manual_line_contracts_v1(m.company_id, m.customer_id, m.customer_contract_id) k(id)
        WHERE NOT gridex_invoice_groups.manual_line_contract_finished_v1(m.company_id, m.customer_id, k.id, p_today))
    ORDER BY m.id FOR UPDATE OF m SKIP LOCKED LOOP
    IF line.kind = 'fee' THEN
      INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, metadata)
      VALUES (line.company_id, line.customer_id, 'manual_invoice_line_left', 'open', 'high', 'Manuell avgift kom inte med på någon faktura',
        'Avgiften "' || line.description || '" är attesterad, men avtalet är avslutat och slutfakturan är utfärdad. Ångra raden på kundkortet, eller ta ut avgiften på annat sätt och ångra raden sedan.',
        jsonb_build_object('manual_invoice_line_id', line.id, 'contract_id', line.customer_contract_id))
      ON CONFLICT (company_id, (metadata->>'manual_invoice_line_id')) WHERE task_type = 'manual_invoice_line_left' DO NOTHING;
      GET DIAGNOSTICS added = ROW_COUNT;
      handled := handled + added;
    ELSE
      -- Samma transaktion: raden kan inte faktureras när utbetalningen är begärd.
      UPDATE gridex_invoice_groups.manual_invoice_lines m SET status = 'refunded' WHERE m.id = line.id RETURNING * INTO line;
      PERFORM gridex_invoice_groups.request_customer_refund_v1(line.company_id, line.customer_id, line.customer_contract_id, 'manual_invoice_line', line.id,
        round(-line.amount_ex_vat * (1 + line.vat_rate), 2),
        left(CASE line.kind WHEN 'compensation' THEN 'Ersättning' ELSE 'Avdrag' END || ' som inte rymdes på kundens sista faktura: ' || line.description, 1000), NULL, NULL);
      PERFORM gridex_invoice_groups.manual_line_audit_v1(line, NULL, 'invoice.manual_line_refund_requested', 'approved', NULL, NULL);
      handled := handled + 1;
    END IF;
  END LOOP;
  RETURN handled;
END
$$;

-- Uppgiften stängs när raden är ångrad eller har använts.
CREATE FUNCTION gridex_invoice_groups.close_manual_line_task_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = statement_timestamp(), updated_at = statement_timestamp()
  WHERE t.company_id = NEW.company_id AND t.task_type = 'manual_invoice_line_left' AND t.metadata->>'manual_invoice_line_id' = NEW.id::text
    AND t.status IN ('open', 'in_progress', 'blocked');
  RETURN NULL;
END
$$;
CREATE TRIGGER manual_invoice_lines_close_task AFTER UPDATE OF status ON gridex_invoice_groups.manual_invoice_lines
  FOR EACH ROW WHEN (OLD.status = 'approved' AND NEW.status <> 'approved') EXECUTE FUNCTION gridex_invoice_groups.close_manual_line_task_v1();

REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_contracts_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_contract_finished_v1(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_invoice_groups.close_manual_line_task_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_settle_left_manual_invoice_lines_v1(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_settle_left_manual_invoice_lines_v1(uuid, date) TO service_role;
COMMIT;
