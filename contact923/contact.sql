-- Private forward model. No permission grants, contact edits or queue writes.
-- The gate must be installed inside the same transaction as the caller changes.
create function gridex_first_mail.signature_contact_v1(c uuid,u uuid,recipient text)
 returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if recipient is null or length(recipient)>254
   or recipient !~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+[.][^[:space:]@<>;,]+$'
 then return false; end if;
 perform 1 from public.customers x
  where x.company_id=c and x.id=u and x.merged_into_customer_id is null
    and x.archived_at is null and x.anonymized_at is null
    and x.normalized_email=recipient and public.gridex_normalize_email(x.email)=recipient
  for share nowait;
 return found;
exception when lock_not_available then return false;
end $$;

-- Existing command creates log, request and queue in one transaction. Reject
-- the insert if the customer changed even after a successful server preflight.
create function gridex_first_mail.check_signature_insert_v1()
 returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if gridex_first_mail.signature_contact_v1(new.company_id,new.customer_id,new.to_email) is not true then
   raise exception 'signature_contact_unavailable' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function gridex_first_mail.signature_contact_v1(uuid,uuid,text),
 gridex_first_mail.check_signature_insert_v1() from public,anon,authenticated,service_role;
create trigger first_mail_signature_contact before insert on public.tenant_email_outbox
 for each row when (new.email_type='contract.signature_requested')
 execute function gridex_first_mail.check_signature_insert_v1();
