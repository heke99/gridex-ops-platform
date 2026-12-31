set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
