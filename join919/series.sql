alter table gridex_missing_values.verified_answer add unique(inbound_id,row_index,company_id,environment,reviewer_id);
create table gridex_missing_values.series_review (
 inbound_id uuid not null, row_index integer not null, company_id uuid not null, environment text not null,
 reviewer_id uuid not null, decision_id uuid primary key,
 display_digest text not null check(display_digest ~ '^[0-9a-f]{64}$'),
 series_digest text not null check(series_digest ~ '^[0-9a-f]{64}$'),
 recorded_at timestamptz not null default clock_timestamp(), unique(inbound_id,row_index),
 foreign key(inbound_id,row_index,company_id,environment,reviewer_id)
 references gridex_missing_values.verified_answer(inbound_id,row_index,company_id,environment,reviewer_id)
);
revoke all on gridex_missing_values.series_review from public;
-- An answered row on its own cannot advance the trial. A complete approval must cover
-- the specific series for every row of the message, under a single human decision.
create view gridex_missing_values.whole_review with (security_invoker=true) as
 select r.company_id,r.environment,r.inbound_id,r.answer_ordinal
 from gridex_missing_values.receipt r
 join gridex_missing_values.review h on h.inbound_id=r.inbound_id and h.reason=r.reason
 join gridex_missing_values.answer_row a on a.inbound_id=r.inbound_id
 left join gridex_missing_values.verified_answer v
   on (v.inbound_id,v.row_index,v.company_id,v.environment)=(a.inbound_id,a.row_index,a.company_id,a.environment)
 left join gridex_missing_values.series_review s
   on (v.inbound_id,v.row_index,v.company_id,v.environment,v.reviewer_id)=(s.inbound_id,s.row_index,s.company_id,s.environment,s.reviewer_id)
 where r.environment='production' and r.decision='manual' and r.reason='initial_review'
   and r.answer_ordinal>0 and not exists(select from gridex_missing_values.rejected_initial_review x where x.inbound_id=r.inbound_id)
 group by r.inbound_id
 having count(*)=r.expected_rows and count(v.reviewer_id)=r.expected_rows
    and min(v.approved_at)>=r.recorded_at and count(s.decision_id)=r.expected_rows
    and count(distinct s.display_digest)=1 and count(distinct s.reviewer_id)=1;
create or replace view gridex_missing_values.complete_initial_review with (security_invoker=true) as
 select w.* from gridex_missing_values.whole_review w
 join gridex_missing_values.review_slots s using (inbound_id,company_id,environment,answer_ordinal)
 where s.slot between 1 and 20;

-- A review queued before the cutover stays manual, even beyond position 20.
-- Do not release new messages while a previously queued initial review is unresolved.
create or replace view gridex_missing_values.eligible_initial_review with (security_invoker=true) as
 select c.* from gridex_missing_values.complete_initial_review c where not exists(
    select from gridex_missing_values.review_slots pending
    where pending.company_id=c.company_id and pending.environment=c.environment
      and not exists(select from gridex_missing_values.whole_review w where w.inbound_id=pending.inbound_id)
 );
revoke all on gridex_missing_values.whole_review from public;
create trigger preserve_reviewed_series before update on gridex_missing_values.series_review
 for each row execute function gridex_missing_values.keep_review_source();

-- Private staging of question-time proof. No public grants, backfill, outbound work or automatic approvals.
create table gridex_missing_values.question_evidence (
 question_id uuid primary key references gridex_missing_values.question(id),
 captured_at timestamptz not null default clock_timestamp(),
 proof jsonb not null check(jsonb_typeof(proof)='object')
);
create table gridex_missing_values.original_receipt (
 question_id uuid primary key references gridex_missing_values.question_evidence(question_id),
 captured_at timestamptz not null default clock_timestamp(),
 delivery_digest bytea not null check(octet_length(delivery_digest)=32)
);
create trigger keep_question_evidence before update on gridex_missing_values.question_evidence
 for each row execute function gridex_missing_values.keep_review_source();
create trigger keep_original_receipt before update on gridex_missing_values.original_receipt
 for each row execute function gridex_missing_values.keep_review_source();
revoke all on gridex_missing_values.question_evidence,gridex_missing_values.original_receipt from public;

-- Derive the proof from stored records only. One qualified active supply period,
-- one signed contract and an explicit resolution. No fallback to today's contract.
create function gridex_missing_values.question_basis_v1(k uuid, company uuid) returns jsonb
language plpgsql set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare q gridex_missing_values.question%rowtype; supply_id uuid; legal jsonb;
        p public.metering_points%rowtype; c public.customer_contracts%rowtype;
        s public.customer_supply_periods%rowtype; resolution text;
begin
 select * into strict q from gridex_missing_values.question
  where id=k and company_id=company and environment='production' and closed_at is null for share;
 -- Use the same evidence and lock ordering as billing. Qualify again after it acquires source locks.
 select id into strict supply_id from public.customer_supply_periods
  where company_id=company and customer_id=q.customer_id and metering_point_id=q.point_id
    and market_start_at<q.period_end and (market_end_at is null or market_end_at>q.period_start);
 legal:=gridex_received_sources.billing_supply_basis_v1(company,supply_id,q.period_start,q.period_end);
 select * into strict s from public.customer_supply_periods
  where id=supply_id and company_id=company and customer_id=q.customer_id and metering_point_id=q.point_id
    and source='ediel_qualified_source' and contract_id is not null
    and (customer_contract_id is null or customer_contract_id=contract_id)
    and market_start_at<=q.period_start and (market_end_at is null or market_end_at>=q.period_end) for share;
 select x.* into strict p from public.metering_points x
  join public.customer_sites t on t.id=x.site_id and t.customer_id=x.customer_id and t.company_id=x.company_id
  join public.grid_owners g on g.id=x.grid_owner_id and (g.company_id is null or g.company_id=x.company_id)
    and g.ediel_id=x.grid_owner_ediel_id and g.ediel_id ~ '^[0-9]{5}$'
  where x.id=q.point_id and x.company_id=company and x.customer_id=q.customer_id
    and x.grid_owner_id=q.grid_owner_id and x.normalized_metering_point_id=q.facility_id
    and x.status='active' and not x.is_test_data and x.product_direction in ('consumption','production')
    and (x.customer_site_id is null or x.customer_site_id=t.id)
    and (x.site_facility_id is null or public.gridex_normalize_facility_id(x.site_facility_id)=q.facility_id)
    and t.normalized_facility_id=q.facility_id and t.grid_owner_id=q.grid_owner_id for share of x,t,g;
 select * into strict c from public.customer_contracts
  where company_id=company and customer_id=q.customer_id and metering_point_id=q.point_id
    and status='active' and signed_at is not null
    and (starts_at is null or starts_at<=((q.period_end-interval '1 microsecond') at time zone 'Europe/Stockholm')::date)
    and (ends_at is null or ends_at>=(q.period_start at time zone 'Europe/Stockholm')::date) for share;
 resolution:=coalesce(c.price_snapshot->>'interval_resolution', c.price_snapshot#>>'{pricing,interval_resolution}');
 if (c.id=s.contract_id and c.site_id=p.site_id and (c.customer_site_id is null or c.customer_site_id=p.site_id)
    and c.signed_at<=clock_timestamp() and btrim(c.contract_version)<>'' and btrim(c.signed_version)<>''
    and c.starts_at<=(q.period_start at time zone 'Europe/Stockholm')::date
    and (c.ends_at is null or c.ends_at>=((q.period_end-interval '1 microsecond') at time zone 'Europe/Stockholm')::date)
    and c.energy_direction=p.product_direction and resolution in ('hour','quarter_hour')
    and coalesce(c.price_snapshot#>>'{pricing,interval_resolution}',resolution)=resolution
    and legal @> jsonb_build_object('qualified',true,'activated',true,'periodId',s.id,'companyId',company,
      'customerId',q.customer_id,'meteringPointId',p.id,'siteId',p.site_id,'dsoEdielId',p.grid_owner_ediel_id,
      'marketStateVersion',s.market_state_version,'marketStartAt',s.market_start_at,'marketEndAt',s.market_end_at)
    and btrim(legal->>'legalActorId')<>'' and btrim(legal->>'sourceMessageId')<>''
    and legal->>'payloadHash' ~ '^[a-f0-9]{64}$') is not true then return null;end if;
 return jsonb_build_object('version',1,'question',q.id,'company',q.company_id,'customer',q.customer_id,
   'environment',q.environment,'caseNumber',q.case_number,'facility',q.facility_id,'site',p.site_id,
   'gridOwner',q.grid_owner_id,'ediel',p.grid_owner_ediel_id,'point',p.id,'start',q.period_start,'end',q.period_end,
   'direction',p.product_direction,'resolution',resolution,'contract',c.id,'contractVersion',c.contract_version,
   'signedAt',c.signed_at,'signedVersion',c.signed_version,'starts',c.starts_at,'ends',c.ends_at,
   'priceDigest',encode(sha256(convert_to(c.price_snapshot::text,'UTF8')),'hex'),
   'supply',s.id,'customerContract',s.customer_contract_id,'marketVersion',s.market_state_version,'actor',legal->>'legalActorId',
   'message',legal->>'sourceMessageId','legalDigest',encode(sha256(convert_to(legal::text,'UTF8')),'hex'));
exception when no_data_found or too_many_rows then return null;
end $$;

-- Only the initial INSERT can establish the question proof. A later receipt,
-- reminder or contract change can never backfill a missing link.
create function gridex_missing_values.capture_question_v1() returns trigger
 language plpgsql set search_path=pg_catalog as $$
declare evidence jsonb;
begin
 if new.environment='production' then
   evidence:=gridex_missing_values.question_basis_v1(new.id,new.company_id);
   if evidence is not null then
     insert into gridex_missing_values.question_evidence(question_id,proof) values(new.id,evidence);
   end if;
 end if;
 return new;
end $$;
create trigger capture_question after insert on gridex_missing_values.question
 for each row execute function gridex_missing_values.capture_question_v1();

create function gridex_missing_values.delivery_digest_v1(d gridex_missing_values.delivery)
 returns bytea language sql stable set search_path=pg_catalog set timezone='UTC' as $$
 select sha256(convert_to(to_jsonb(d)::text,'UTF8'))
$$;
create function gridex_missing_values.capture_delivery_v1() returns trigger
 language plpgsql set search_path=pg_catalog as $$
declare company uuid; initial jsonb;
begin
 if new.step<>'email' or new.sent_at is null or
    (tg_op='UPDATE' and (old.sent_at is not null or old.step<>new.step or old.question_id<>new.question_id
      or old.operation_key<>new.operation_key or old.decision_id<>new.decision_id)) then return new; end if;
 select q.company_id,h.proof into company,initial from gridex_missing_values.question q
   join gridex_missing_values.question_evidence h on h.question_id=q.id
   where q.id=new.question_id and q.environment='production' and q.closed_at is null for share of q,h;
 if found and initial=gridex_missing_values.question_basis_v1(new.question_id,company) then
    insert into gridex_missing_values.original_receipt(question_id,delivery_digest)
     values(new.question_id,gridex_missing_values.delivery_digest_v1(new)) on conflict do nothing;
 end if;
 return new;
end $$;
create trigger capture_delivery after insert or update on gridex_missing_values.delivery
 for each row execute function gridex_missing_values.capture_delivery_v1();

create function gridex_missing_values.history_valid_v1(k uuid, company uuid) returns boolean
 language plpgsql set search_path=pg_catalog as $$
declare original jsonb;
begin
 select h.proof into original from gridex_missing_values.question_evidence h
  join gridex_missing_values.original_receipt r using(question_id)
  join gridex_missing_values.delivery d using(question_id)
  where h.question_id=k and d.step='email' and d.sent_at is not null
    and r.delivery_digest=gridex_missing_values.delivery_digest_v1(d) for share of h,r,d;
 return found and (original=gridex_missing_values.question_basis_v1(k,company)) is true;
end $$;
revoke all on all functions in schema gridex_missing_values from public;

-- Hold a matched answer before any reading can become a billing basis.
-- A single unresolved row holds all proposed series from this message.
create function gridex_missing_values.verify_history_v1(inbound uuid, company uuid, digest text)
 returns boolean language plpgsql set search_path=pg_catalog as $$
declare expected integer; linked record; actual integer:=0; valid boolean:=true;
begin
 select expected_rows into expected from gridex_missing_values.receipt
   where inbound_id=inbound and company_id=company and environment='production' and source_digest=digest
     and decision='matched' and reason is null for update;
 if not found or exists(select from gridex_missing_values.review where inbound_id=inbound) then return false; end if;
 for linked in select question_id from gridex_missing_values.answer_row where inbound_id=inbound
   and company_id=company and environment='production' order by question_id for share loop
   actual:=actual+1;
   if gridex_missing_values.history_valid_v1(linked.question_id,company) is not true then valid:=false; end if;
 end loop;
 if not valid or actual<>expected or actual=0 then
    insert into gridex_missing_values.review(inbound_id,reason)
     values(inbound,'question_history_unverified') on conflict do nothing;
    return false;
 end if;
 return true;
end $$;

create function gridex_missing_values.link_history_v1() returns trigger
 language plpgsql set search_path=pg_catalog as $$
begin
 if new.environment='production' and exists(
   select from gridex_missing_values.receipt r where r.inbound_id=new.inbound_id and r.decision='matched'
     and r.company_id=new.company_id and r.environment=new.environment)
    and gridex_missing_values.history_valid_v1(new.question_id,new.company_id) is not true then
   insert into gridex_missing_values.review(inbound_id,reason)
     values(new.inbound_id,'question_history_unverified') on conflict do nothing;
 end if;
 return new;
end $$;
create trigger link_history after insert on gridex_missing_values.answer_row
 for each row execute function gridex_missing_values.link_history_v1();
revoke all on all functions in schema gridex_missing_values from public;
