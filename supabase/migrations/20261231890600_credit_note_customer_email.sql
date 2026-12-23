-- The customer gets a mail with the credit note when one is issued (lib/billing/creditNoteEmail.ts).
--
-- * Every existing company gets the default template and event rule, with the text of lib/email/creditNoteEmails.ts. A
--   template or rule the company has already saved, also a switched-off one, is never overwritten.
-- * The list function gives the daily job the issued credit notes that never got a communication log, so that a note whose
--   mail was interrupted between issuing and queueing is still sent. The mail itself is idempotent per credit note.
begin;
set local lock_timeout = '3s';

insert into public.company_email_templates (company_id, template_key, name, subject, body_html, body_text, language, is_active)
select c.id, $tpl$invoice.credit_note_issued$tpl$, $tpl$Kreditnota utfärdad$tpl$, $tpl$Kreditnota {{credit_note_number}} från {{company_name}}$tpl$,
  $tpl$<p>Hej {{customer_name}},</p><p>Vi har utfärdat kreditnota <strong>{{credit_note_number}}</strong> den {{credit_note_date}}. Den minskar faktura {{credited_invoice_number}} med {{credit_amount}} inklusive moms.</p><p>Kreditnotan är bifogad som PDF. När beloppet dras av på en faktura står kreditnotans nummer på den fakturan.</p><p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>$tpl$,
  $tpl$Hej {{customer_name}},

Vi har utfärdat kreditnota {{credit_note_number}} den {{credit_note_date}}. Den minskar faktura {{credited_invoice_number}} med {{credit_amount}} inklusive moms.

Kreditnotan är bifogad som PDF. När beloppet dras av på en faktura står kreditnotans nummer på den fakturan.

Har du frågor når du oss på {{customer_service_contact}}.

Med vänlig hälsning
{{company_name}}$tpl$, 'sv', true
  from public.companies c
on conflict (company_id, template_key, language) do nothing;

insert into public.email_event_rules (company_id, event_key, template_key, enabled, is_active)
select c.id, 'invoice.credit_note_issued', 'invoice.credit_note_issued', true, true from public.companies c
on conflict (company_id, event_key, template_key) do nothing;

create function public.gridex_list_credit_notes_without_customer_email_v1(p_company_id uuid, p_issued_after timestamptz, p_issued_before timestamptz)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'credit_note_email_forbidden' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('creditNoteId', n.id, 'invoiceId', n.original_invoice_id) order by n.issued_at, n.id)
    from (select x.id, x.original_invoice_id, x.issued_at from gridex_invoice_groups.single_credit_notes x
      where x.company_id = p_company_id and x.issued_at > p_issued_after and x.issued_at < p_issued_before
        and not exists (select from public.communication_logs l where l.company_id = x.company_id
          and l.event_key = 'invoice.credit_note_issued' and l.metadata->>'credit_note_id' = x.id::text)
      order by x.issued_at, x.id limit 200) n), '[]'::jsonb);
end;
$body$;
revoke all on function public.gridex_list_credit_notes_without_customer_email_v1(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.gridex_list_credit_notes_without_customer_email_v1(uuid, timestamptz, timestamptz) to service_role;

commit;
