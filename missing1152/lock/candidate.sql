-- Private PG17 design for meter915, after both model files. No API grant, DML or delivery.
-- This does not establish authorization, consent, a complete legacy search or a delivery receipt.
-- All writers must acquire this transaction lock BEFORE any business rows (including a new question).
-- One facility per transaction. Opposite directions share the short lock because legacy rows may lack direction.
begin;
create function gridex_missing_values.lock_facility_v2(p_company uuid,p_facility text) returns void
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if current_setting('transaction_isolation') <> 'read committed'
   or p_company is null or (p_facility ~ '^735999[0-9]{12}$') is not true then
  raise exception 'missing_values_scope_unavailable' using errcode='23514';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(
   'gridex/missing-values/lock/v2/production/'||p_company::text||'/'||p_facility,0));
end $$;
revoke all on function gridex_missing_values.lock_facility_v2(uuid,text) from public,anon,authenticated,service_role;

-- Verify exactly one durable question under the same lock. No client-supplied direction or contract.
-- No "legacyClear" returned. The server still needs authoritative legacy and channel checks.
create function gridex_missing_values.locked_inquiry_v2(
 p_company uuid,p_facility text,p_question uuid,p_binding_sha256 text,p_step text
) returns jsonb language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare
 q gridex_missing_values.question%rowtype;
 delivery_row gridex_missing_values.delivery%rowtype;
 evidence jsonb; current_basis jsonb; energy text; other_energy text;
 scope_key text; case_hash text; case_no text; basis text; from_us text; until_us text;
 has_prior boolean:=false; has_mail boolean:=false;
begin
 perform gridex_missing_values.lock_facility_v2(p_company,p_facility);
 if p_question is null or (p_step in ('e73','email','reminder')) is not true or
    (p_binding_sha256 ~ '^[0-9a-f]{64}$') is not true then
   raise exception 'missing_values_invalid_booking' using errcode='23514';
 end if;
 -- Read the existing question only. No repair, upsert or retroactive history creation.
 select * into strict q from gridex_missing_values.question
  where id=p_question and company_id=p_company and facility_id=p_facility and environment='production'
    and closed_at is null and isfinite(period_start) and isfinite(period_end) for update;
 -- Respect existing replyRecord order (question, delivery, then sources).
 for delivery_row in select d.* from gridex_missing_values.delivery d
   where d.question_id=q.id order by d.step for update
 loop
   if delivery_row.operation_key is distinct from q.case_number||'/'||delivery_row.step
      or delivery_row.step=p_step or delivery_row.sent_at is null
      or not isfinite(delivery_row.sent_at) or delivery_row.sent_at>clock_timestamp() then
     raise exception 'missing_values_existing_or_uncertain_step' using errcode='23514';
   end if;
   has_prior:=true;
   has_mail:=has_mail or delivery_row.step='email';
 end loop;
 if (p_step='e73' and has_prior) or (p_step='reminder' and not has_mail) then
   raise exception 'missing_values_step_order' using errcode='23514';
 end if;
 select proof into strict evidence from gridex_missing_values.question_evidence
  where question_id=q.id for share;
 current_basis:=gridex_missing_values.question_basis_v1(q.id,q.company_id);
 energy:=evidence->>'direction';
 if current_basis is distinct from evidence or (energy in ('consumption','production')) is not true
    or (evidence->>'resolution' in ('hour','quarter_hour')) is not true then
   raise exception 'missing_values_original_basis_changed' using errcode='23514';
 end if;
 other_energy:=case energy when 'consumption' then 'production' else 'consumption' end;
 -- Do not narrow by actor, point, contract, open status or owner. The original source must
 -- positively distinguish the opposite direction. A missing or ambiguous legacy proof blocks both.
 if exists (
   select from gridex_missing_values.question x
   left join gridex_missing_values.question_evidence h on h.question_id=x.id
   where x.id<>q.id and x.company_id=q.company_id and x.environment=q.environment
     and x.facility_id=q.facility_id and x.period_start<q.period_end and x.period_end>q.period_start
     and (h.proof @> jsonb_build_object('version',1,'question',x.id,'company',x.company_id,
         'customer',x.customer_id,'environment',x.environment,'caseNumber',x.case_number,'facility',x.facility_id,
         'gridOwner',x.grid_owner_id,'point',x.point_id,'start',x.period_start,'end',x.period_end,
         'direction',other_energy)) is not true
 ) then
   raise exception 'missing_values_overlapping_history' using errcode='23514';
 end if;

 -- array_to_json(text[]) gives a compact UTF-8 array. jsonb::text adds spaces.
 from_us:=((extract(epoch from q.period_start)*1000000)::bigint)::text;
 until_us:=((extract(epoch from q.period_end)*1000000)::bigint)::text;
 scope_key:=encode(sha256(convert_to(array_to_json(array['missing-values/scope/2',q.environment,
    q.company_id::text,q.facility_id,energy])::text,'UTF8')),'hex');
 case_hash:=encode(sha256(convert_to(array_to_json(array['missing-values/case/2',scope_key,
    q.grid_owner_id::text,q.customer_id::text,from_us,until_us])::text,'UTF8')),'hex');
 case_no:='GX-MV-'||translate(left(case_hash,32),'0123456789abcdef','GHIJKLMNOPABCDEF');
 basis:=encode(sha256(convert_to(array_to_json(array['missing-values/basis/2',case_hash,
    q.point_id::text,evidence->>'supply',evidence->>'contract',evidence->>'contractVersion',
    evidence->>'signedVersion',evidence->>'resolution'])::text,'UTF8')),'hex');
 if q.case_number is distinct from case_no or p_binding_sha256 is distinct from basis then
   raise exception 'missing_values_binding_changed' using errcode='23514';
 end if;
 return jsonb_build_object('scopeKey',scope_key,'caseNumber',case_no,'bindingSha256',basis,
   'startMicros',from_us,'endMicros',until_us);
end $$;
revoke all on function gridex_missing_values.locked_inquiry_v2(uuid,text,uuid,text,text)
 from public,anon,authenticated,service_role;
commit;
