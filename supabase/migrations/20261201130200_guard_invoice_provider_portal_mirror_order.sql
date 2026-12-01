-- API-195: the customer portal invoice copy is written under the same order
-- guard as the export item. The function locks the tenant's export item and
-- writes the copy only while the calling provider event is still the item's
-- last applied event (status_payload.last_provider_event_id). A delayed older
-- event therefore returns 'superseded' instead of overwriting a newer status.
-- Tenant and export item identity are taken from the arguments, never from
-- the row payload. SECURITY INVOKER keeps the caller (service_role) as the
-- acting role for the existing customer_invoices triggers, exactly as the
-- previous direct PostgREST upsert did.
CREATE OR REPLACE FUNCTION public.gridex_mirror_invoice_provider_portal_status(
  p_company_id uuid,
  p_export_item_id uuid,
  p_provider_event_id text,
  p_row jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_last_event text;
  v_row public.customer_invoices;
begin
  if p_company_id is null or p_export_item_id is null
     or nullif(btrim(coalesce(p_provider_event_id,'')),'') is null
     or p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception 'invalid_invoice_portal_mirror_arguments' using errcode='22023';
  end if;

  -- FOR SHARE conflicts with the provider status update (row lock) on the
  -- same item, so the check and the write below see one consistent version.
  select item.status_payload->>'last_provider_event_id'
    into v_last_event
    from public.invoice_export_items item
   where item.company_id=p_company_id
     and item.id=p_export_item_id
   for share;
  if not found then
    raise exception 'invoice_export_item_not_found' using errcode='P0002';
  end if;
  if v_last_event is distinct from p_provider_event_id then
    return 'superseded';
  end if;

  v_row := jsonb_populate_record(null::public.customer_invoices, p_row);

  insert into public.customer_invoices as invoice (
    company_id, customer_id, customer_contract_id, contract_id, billing_underlay_id,
    partner_export_id, invoice_export_item_id, canonical_export_item_id,
    partner_invoice_reference, invoice_number, period_start, period_end,
    total_kwh, amount_ex_vat, vat_amount, amount_inc_vat, status, paid_at,
    source_system, raw_payload, updated_at
  ) values (
    p_company_id, v_row.customer_id, v_row.customer_contract_id, v_row.contract_id, v_row.billing_underlay_id,
    p_export_item_id, p_export_item_id, p_export_item_id,
    v_row.partner_invoice_reference, v_row.invoice_number, v_row.period_start, v_row.period_end,
    v_row.total_kwh, v_row.amount_ex_vat, v_row.vat_amount, v_row.amount_inc_vat, v_row.status, v_row.paid_at,
    coalesce(v_row.source_system,'canonical_invoice_export'), coalesce(v_row.raw_payload,'{}'::jsonb), now()
  )
  on conflict (company_id, invoice_export_item_id) do update set
    customer_id=excluded.customer_id,
    customer_contract_id=excluded.customer_contract_id,
    contract_id=excluded.contract_id,
    billing_underlay_id=excluded.billing_underlay_id,
    partner_export_id=excluded.partner_export_id,
    canonical_export_item_id=excluded.canonical_export_item_id,
    partner_invoice_reference=excluded.partner_invoice_reference,
    invoice_number=excluded.invoice_number,
    period_start=excluded.period_start,
    period_end=excluded.period_end,
    total_kwh=excluded.total_kwh,
    amount_ex_vat=excluded.amount_ex_vat,
    vat_amount=excluded.vat_amount,
    amount_inc_vat=excluded.amount_inc_vat,
    status=excluded.status,
    -- As before: a missing paid_at never clears a stored payment time.
    paid_at=coalesce(excluded.paid_at, invoice.paid_at),
    source_system=excluded.source_system,
    raw_payload=excluded.raw_payload,
    updated_at=excluded.updated_at;

  return 'applied';
end
$function$;

REVOKE ALL ON FUNCTION public.gridex_mirror_invoice_provider_portal_status(uuid,uuid,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gridex_mirror_invoice_provider_portal_status(uuid,uuid,text,jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_mirror_invoice_provider_portal_status(uuid,uuid,text,jsonb) TO service_role;
