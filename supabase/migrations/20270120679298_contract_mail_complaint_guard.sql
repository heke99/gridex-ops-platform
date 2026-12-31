-- Only three customer contract notices. Keep 79294 and existing privileges intact.
begin;
do $guard$
begin
 if not exists (
   select from pg_catalog.pg_proc p
   where p.oid='gridex_first_mail.lock_mail_v1(uuid,text,uuid)'::regprocedure
    and not p.prosecdef and p.provolatile='v' and p.prorettype='jsonb'::regtype
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='74d53476b6e5f7e375e30c75b50588019c03287206ba2b8dd77f829c50296b69'
 ) then raise exception 'contract_mail_lock_source_changed'; end if;
end $guard$;
create or replace function gridex_first_mail.lock_mail_v1(c uuid,ch text,k uuid) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare m jsonb;
begin
 if ch='customer_email' then
  select to_jsonb(x) into m from public.tenant_email_outbox x
   where company_id=c and id=k and email_type not in ('ops.alarm','withdrawal_received','password_reset','company_invite')
     and sent_at is null and provider_message_id is null and delivery_uncertain_at is null for update nowait;
  -- Recheck the exact communication log under a shared lock, including
  -- after a first receipt. Queue retries lock the log first. Never wait here.
  if m->>'email_type' in ('contract.signature_requested','contract.confirmation_sent','contract.cooling_off_sent') then
   begin
    perform 1 from public.communication_logs l
     where l.company_id=c and l.id=(m->>'communication_log_id')::uuid
       and l.customer_id=(m->>'customer_id')::uuid
       and coalesce(l.event_key,l.template_key)=m->>'email_type'
       and l.complained_at is null and l.status<>'complained'
     for share nowait;
    if not found then return null; end if;
   exception when lock_not_available then return null;
   end;
  end if;
 elsif ch='manual_email' then
  select to_jsonb(x) into m from public.manual_email_outbox x
   where company_id=c and id=k and external_delivery and actual_recipient_email=to_email
     and sent_at is null and provider_message_id is null and delivery_uncertain_at is null for update nowait;
  if m is not null then
   perform 1 from public.grid_owner_information_requests r
     join public.customers u on u.company_id=c and u.id=r.customer_id
     join public.customer_sites s on s.company_id=c and s.customer_id=u.id and s.id=r.customer_site_id
     where r.company_id=c and r.id=(m->>'request_id')::uuid for share of r,u,s nowait;
  end if;
 end if;
 return m;
end $$;
commit;
