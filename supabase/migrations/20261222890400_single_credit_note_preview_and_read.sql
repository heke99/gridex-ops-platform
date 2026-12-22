-- N8: a credit note on a single invoice can be reviewed before it is issued, and read afterwards.
--
-- * The preview runs the issuing function itself and rolls everything back, so what staff see is exactly what will be issued:
--   the same lines, VAT, caps and refusals. No number is used, no note, event or status change remains.
-- * The read function returns the issued notes of one invoice in one company, with the reason and the reference to the
--   original invoice (ML 17 kap.), for the staff view and the credit note's PDF. The tables stay unreadable for every role.
begin;
set local lock_timeout = '3s';

create function public.gridex_preview_single_invoice_credit_v1(
  p_company_id uuid, p_original_invoice_id uuid, p_actor_user_id uuid, p_lines jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
declare
  receipt jsonb;
  previewed text;
begin
  begin
    receipt := public.gridex_issue_single_invoice_credit_v1(p_company_id, p_original_invoice_id, p_actor_user_id,
      'preview:' || gen_random_uuid()::text, 'Förhandsvisning', p_lines);
    -- The totals guard runs at commit when a note is issued; run it here as well.
    set constraints all immediate;
    raise exception using errcode = 'GX894', message = 'single_invoice_credit_preview',
      detail = (receipt - array['creditNoteId', 'creditNumber', 'issuedAt', 'issuedBy', 'existing'])::text;
  exception when sqlstate 'GX894' then
    get stacked diagnostics previewed = pg_exception_detail;
  end;
  return previewed::jsonb;
end;
$body$;

create function public.gridex_read_single_invoice_credit_notes_v1(p_company_id uuid, p_original_invoice_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'single_invoice_credit_forbidden' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(gridex_invoice_groups.single_credit_receipt_v1(n, true)
      || jsonb_build_object('reason', n.reason) order by n.issued_at, n.credit_number)
    from gridex_invoice_groups.single_credit_notes n
    where n.company_id = p_company_id and n.original_invoice_id = p_original_invoice_id), '[]'::jsonb);
end;
$body$;

revoke all on function public.gridex_preview_single_invoice_credit_v1(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.gridex_read_single_invoice_credit_notes_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_preview_single_invoice_credit_v1(uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.gridex_read_single_invoice_credit_notes_v1(uuid, uuid) to service_role;

commit;
