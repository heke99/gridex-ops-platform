-- Private isolated PostgreSQL 17 only. Caller must abort on first error and close the session.
begin isolation level read committed;
set local statement_timeout = '15s';
set local lock_timeout = '2s';
do $guard$
begin
 if current_setting('server_version_num')::int not between 170000 and 179999
 or current_setting('listen_addresses')<>'' or inet_client_addr() is not null
 or current_setting('session_replication_role')<>'origin' or current_setting('role')<>'none'
 or exists (select from public.companies)
 or exists (select from public.customer_invoices)
 or exists (select from public.webhook_subscriptions where status='active')
 or exists (select from public.ediel_outbox)
 or exists (select from public.outbound_requests)
 then raise exception 'isolated_empty_credit1119_scope_required'; end if;
 if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc
     where oid='public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text)'::regprocedure)
      is distinct from 'e9ed225fb188216e8ec39735833426fe671cec2e7f12cd9e2ffe82dfeb4309f2'
 then raise exception '79284_required'; end if;
end $guard$;
