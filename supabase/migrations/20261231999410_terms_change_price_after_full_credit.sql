-- A lower price after a notice about changed terms, when the time after the day in the notice was already invoiced.
--
-- The refusal told staff to credit those invoices and then approve the price, but a fully credited invoice still counted:
-- the invoice row by its status, and its billing underlay by the lock that gridex_sync_underlay_invoice_projection_v1 keeps
-- (rightly: a credited underlay must not be invoiced again by itself). The customer never got the lower price.
-- A fully credited invoice no longer counts. A partly credited one does, and so does any other invoice for the same time.
--
-- A raised price also starts after time that has a finished billing underlay which is not invoiced yet: that underlay is
-- bound to the earlier price and can no longer be changed, so the month could otherwise never be invoiced.
begin;
set local lock_timeout = '5s';

-- Status 'credited' is only set when nothing is left of the invoice (single and consolidated invoices alike).
create function gridex_billing_source.underlay_is_fully_credited_v1(p_company uuid, p_underlay uuid) returns boolean
language sql stable set search_path = pg_catalog, pg_temp as $body$
  select coalesce(bool_and(i.status = 'credited'), false)
    from public.customer_invoices i
   where i.company_id = p_company and i.status is distinct from 'cancelled'
     and (i.billing_underlay_id = p_underlay
       or i.id in (select s.invoice_id from gridex_invoice_groups.sources s where s.company_id = p_company and s.billing_underlay_id = p_underlay))
$body$;
revoke all on function gridex_billing_source.underlay_is_fully_credited_v1(uuid, uuid) from public, anon, authenticated, service_role;

do $patch$
declare
  v_signature constant regprocedure := 'public.gridex_apply_terms_change_price_v1(uuid,uuid,uuid)';
  v_body text := pg_get_functiondef(v_signature);
  v_edit record;
begin
  for v_edit in select * from (values
    ('and (u.invoice_export_locked_at is not null or u.exported_at is not null or u.invoice_export_run_id is not null)',
     'and (u.invoice_export_locked_at is not null or u.exported_at is not null or u.invoice_export_run_id is not null
            or (not v_lower and exists (select from gridex_billing_source.underlay_bindings b where b.company_id = u.company_id and b.underlay_id = u.id)))
       and not gridex_billing_source.underlay_is_fully_credited_v1(u.company_id, u.id)'),
    ('and coalesce(i.status, '''') not in (''cancelled'', ''void'', ''voided'', ''deleted'', ''rejected'')) d;',
     'and coalesce(i.status, '''') not in (''cancelled'', ''credited'', ''void'', ''voided'', ''deleted'', ''rejected'')) d;')) t(old_text, new_text)
  loop
    if (length(v_body) - length(replace(v_body, v_edit.old_text, ''))) <> length(v_edit.old_text) then
      raise exception 'terms_change_price_source_mismatch' using errcode = '55000';
    end if;
    v_body := replace(v_body, v_edit.old_text, v_edit.new_text);
  end loop;
  execute v_body;
end
$patch$;
commit;
