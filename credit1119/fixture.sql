-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
