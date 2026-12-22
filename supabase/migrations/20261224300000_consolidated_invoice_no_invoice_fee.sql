-- FK-12 P5, owner decision B3 (2026-12-19): a consolidated invoice carries at most one invoice fee, the highest
-- of its sources. AVT-059 (9 kap. 27 § ellagen) sets every electricity invoice fee to 0 kr, and the calculator
-- refuses a positive invoice fee in every channel, so the highest fee is always 0 kr.
-- Grouped preparation copied every locked line of every source, so a run locked before AVT-059 (or written
-- outside the calculator) would put one invoice fee per site on the grouped invoice. Preparation of a new group
-- now refuses with invoice_group_invoice_fee_forbidden when any source run holds a positive invoice-fee line.
-- The predicate mirrors lib/pricing/electricityInvoiceFee.ts: discounts and 0 kr rows are never a fee; an
-- invoice-fee code, or a per-invoice unit, lifecycle or calculation type, is one, except a portfolio management
-- fee. Replays of an already prepared group are untouched. Nothing is backfilled or rewritten.
-- Precondition: 20261203100500 (prepare body hash 00625012...).
DO $migration$
DECLARE
  target constant regprocedure := 'public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)'::regprocedure;
  pre_hash constant text := '00625012b6169283bb1e90c0d54f16fd067e67dbb0632aa79fcac3e39bda4777';
  post_hash constant text := 'f7ec994908f0f398d50d13989ad9dfcd86e58548bbfadcf9b95eb9fe769c5419';
  owner_fn record;
  next_body text;
  preimage constant text := $preimage$    IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_price_not_locked' USING ERRCODE='23514'; END IF;$preimage$;
  replacement constant text := $replacement$    IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_price_not_locked' USING ERRCODE='23514'; END IF;
    -- Owner decision B3 with AVT-059: the group's invoice fee is the highest of its sources, always 0 kr.
    IF previous.invoice_id IS NULL AND EXISTS(SELECT FROM public.pricing_preview_lines l
        WHERE l.company_id=p_company_id AND l.pricing_run_id=price.id AND l.amount_ex_vat>0
          AND lower(coalesce(l.line_type,'')) NOT LIKE '%discount%'
          AND lower(coalesce(l.metadata->>'component_type','')) NOT LIKE '%discount%'
          AND (lower(coalesce(l.line_type,'')) IN ('invoice_fee','invoice_administration_fee','paper_invoice_fee','invoice_delivery_fee')
            OR lower(coalesce(l.metadata->>'component_code','')) IN ('invoice_fee','invoice_administration_fee','paper_invoice_fee','invoice_delivery_fee')
            OR lower(coalesce(l.metadata->>'component_type','')) IN ('invoice_fee','invoice_administration_fee','paper_invoice_fee','invoice_delivery_fee')
            OR (lower(coalesce(l.line_type,'')) <> 'portfolio_management_fee'
              AND lower(coalesce(l.metadata->>'component_code','')) <> 'portfolio_management_fee'
              AND (lower(coalesce(l.metadata->>'input_unit','')) = 'sek_invoice'
                OR lower(coalesce(l.metadata->>'lifecycle','')) = 'per_invoice'
                OR lower(coalesce(l.metadata->>'calculation_type','')) = 'per_invoice')))) THEN
      RAISE EXCEPTION 'invoice_group_invoice_fee_forbidden' USING ERRCODE='23514';
    END IF;$replacement$;
BEGIN
  SELECT oid,prosrc,pg_get_functiondef(oid) AS definition,to_jsonb(p)-'prosrc' AS metadata,proowner,prosecdef
    INTO STRICT owner_fn FROM pg_proc p WHERE oid=target;
  IF encode(sha256(convert_to(owner_fn.prosrc,'UTF8')),'hex') = post_hash THEN RETURN; END IF;
  IF owner_fn.prosecdef IS DISTINCT FROM TRUE
    OR encode(sha256(convert_to(owner_fn.prosrc,'UTF8')),'hex') <> pre_hash
    OR strpos(owner_fn.prosrc,preimage)=0
    OR strpos(owner_fn.prosrc,'invoice_group_invoice_fee_forbidden')>0
  THEN RAISE EXCEPTION 'invoice_group_invoice_fee_preimage_required' USING ERRCODE='55000'; END IF;

  next_body:=replace(owner_fn.prosrc,preimage,replacement);
  EXECUTE replace(owner_fn.definition,owner_fn.prosrc,next_body);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=owner_fn.oid) IS DISTINCT FROM owner_fn.metadata
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=owner_fn.oid) <> post_hash
  THEN RAISE EXCEPTION 'invoice_group_invoice_fee_install_failed' USING ERRCODE='55000'; END IF;
END
$migration$;
