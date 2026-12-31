-- Private test of a future migration. No public grants or transport.
create schema gridex_missing_values;
revoke all on schema gridex_missing_values from public;
create table gridex_missing_values.question (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null, grid_owner_id uuid not null, customer_id uuid not null,
 environment text not null check (environment in ('production','test')),
 point_id uuid not null, facility_id text not null,
 case_number text not null check (case_number ~ '^GX-MV-[A-P]{32}$'),
 period_start timestamptz not null, period_end timestamptz not null,
 closed_at timestamptz, check (period_end>period_start),
 unique (environment,company_id,grid_owner_id,customer_id,point_id,period_start,period_end),
 unique (id,environment,company_id,grid_owner_id,customer_id)
);
create index question_reference on gridex_missing_values.question(environment,case_number);
create table gridex_missing_values.delivery (
 question_id uuid not null references gridex_missing_values.question(id),
 step text not null check(step in ('email','reminder','e73')),
 operation_key text not null unique check (btrim(operation_key)<>''), decision_id uuid not null,
 sent_at timestamptz, mailbox_id text, message_id text, recipient text,
 primary key(question_id,step),
 check(sent_at is null or step='e73' or
   (nullif(mailbox_id,'') is not null and nullif(message_id,'') is not null and nullif(recipient,'') is not null))
);
create index delivery_thread on gridex_missing_values.delivery(message_id) where sent_at is not null;
create table gridex_missing_values.receipt (
 inbound_id uuid primary key,
 environment text not null check(environment in ('production','test')),
 source_digest text not null check(source_digest ~ '^[0-9a-f]{64}$'),
 initial_rows jsonb,
 check ((initial_rows is null)=(review_digest is null)),
 check (initial_rows is null or (jsonb_typeof(initial_rows)='array' and jsonb_array_length(initial_rows)=expected_rows)),
 review_digest text check(review_digest ~ '^[0-9a-f]{64}$'),
 check ((review_digest is not null)=coalesce(reason='initial_review',false)),
 decision text not null check(decision in ('ignored','manual','matched','duplicate')),
 company_id uuid, grid_owner_id uuid, answer_ordinal integer,
 expected_rows integer not null check(expected_rows>=0),
 check ((company_id is null)=(grid_owner_id is null)),
 check ((expected_rows>0)=(company_id is not null)),
 check ((decision='matched' or coalesce(reason='initial_review',false))=(answer_ordinal is not null)),
 check (answer_ordinal is null or (expected_rows>0 and answer_ordinal>0)),
 check (decision<>'matched' or environment<>'production' or answer_ordinal>20),
 unique(environment,company_id,answer_ordinal),
 unique(inbound_id,environment,company_id,grid_owner_id),
 reason text, recorded_at timestamptz not null default clock_timestamp(),
 check ((decision='manual')=(reason is not null)), unique (inbound_id,environment)
);
-- A new linkage must go through review. No in-place changes to the first evidence.
create function gridex_missing_values.keep_review_source() returns trigger
 language plpgsql set search_path=pg_catalog as $$
begin
 raise exception 'missing_values_review_evidence_locked' using errcode='23514';
end $$;
create trigger keep_review_source before update on gridex_missing_values.receipt
 for each row when (old.review_digest is not null or new.review_digest is not null)
 execute function gridex_missing_values.keep_review_source();
create table gridex_missing_values.claim (
 digest text primary key check(digest ~ '^[0-9a-f]{64}$'),
 inbound_id uuid not null references gridex_missing_values.receipt
);
create table gridex_missing_values.answer_row (
 inbound_id uuid not null, environment text not null,
 row_index integer not null check(row_index>=0),
 question_id uuid not null, company_id uuid not null, grid_owner_id uuid not null, customer_id uuid not null,
 primary key (inbound_id,row_index), unique(inbound_id,question_id),
 foreign key(inbound_id,environment,company_id,grid_owner_id)
    references gridex_missing_values.receipt(inbound_id,environment,company_id,grid_owner_id),
 foreign key(question_id,environment,company_id,grid_owner_id,customer_id) references
    gridex_missing_values.question(id,environment,company_id,grid_owner_id,customer_id),
 unique(inbound_id,row_index,company_id,environment)
);
-- One review per message. A message without safe matches is platform-only.
create table gridex_missing_values.review (
 inbound_id uuid primary key references gridex_missing_values.receipt,
 reason text not null, created_at timestamptz not null default clock_timestamp()
);
create table gridex_missing_values.verified_answer (
 inbound_id uuid not null, row_index integer not null, company_id uuid not null, environment text not null,
 approved_at timestamptz not null default clock_timestamp(), reviewer_id uuid not null,
 primary key(inbound_id,row_index),
 foreign key(inbound_id,row_index,company_id,environment)
   references gridex_missing_values.answer_row(inbound_id,row_index,company_id,environment)
);
-- A refusal ends review of the particular reply, never of the outstanding question.
-- Preserve the receipt, its signed source and the original ordinal. No decision is copied.
create table gridex_missing_values.rejected_initial_review (
 inbound_id uuid primary key, company_id uuid not null, grid_owner_id uuid not null,
 environment text not null check(environment='production'),
 source_digest text not null check(source_digest ~ '^[0-9a-f]{64}$'),
 review_digest text not null check(review_digest ~ '^[0-9a-f]{64}$'),
 display_digest text not null check(display_digest ~ '^[0-9a-f]{64}$'),
 decision_id uuid not null unique, reviewer_id uuid not null,
 reason text not null check(reason in ('question_history_unverified','source_incomplete','invalid_series')),
 rejected_at timestamptz not null default clock_timestamp(),
 foreign key(inbound_id,environment,company_id,grid_owner_id)
  references gridex_missing_values.receipt(inbound_id,environment,company_id,grid_owner_id)
);
create trigger keep_rejected_initial before update on gridex_missing_values.rejected_initial_review
 for each row execute function gridex_missing_values.keep_review_source();

-- Both choices take the same receipt lock first. There can be no approval
-- after a refusal or a refusal of a reply already approved in whole or part.
create function gridex_missing_values.review_exclusion_v1() returns trigger
 language plpgsql set search_path=pg_catalog as $$
declare item gridex_missing_values.receipt%rowtype;
begin
 select * into item from gridex_missing_values.receipt where inbound_id=new.inbound_id
   and company_id=new.company_id and environment=new.environment for update;
 -- Keep the original composite foreign-key failure for a different tenant.
 if not found then return new; end if;
 if tg_table_name='rejected_initial_review' then
   if (item.decision='manual' and item.reason='initial_review' and item.answer_ordinal>0
     and item.grid_owner_id=new.grid_owner_id and item.source_digest=new.source_digest
     and item.review_digest=new.review_digest and item.recorded_at<=new.rejected_at
     and exists(select from gridex_missing_values.review where inbound_id=item.inbound_id and reason=item.reason)
     and not exists(select from gridex_missing_values.verified_answer where inbound_id=item.inbound_id)
   ) is not true then raise exception 'missing_values_rejection_not_current' using errcode='23514'; end if;
 elsif exists(select from gridex_missing_values.rejected_initial_review where inbound_id=item.inbound_id) then
    raise exception 'missing_values_already_rejected' using errcode='23514';
 end if;
 return new;
end $$;
create trigger reject_only_pending before insert on gridex_missing_values.rejected_initial_review
 for each row execute function gridex_missing_values.review_exclusion_v1();
create trigger no_rejected_approval before insert or update on gridex_missing_values.verified_answer
 for each row execute function gridex_missing_values.review_exclusion_v1();

-- A waiting receipt retains its place. Only a separate, final human rejection
-- frees that place. Missing ordinals stay missing, even if later rows exist.
create view gridex_missing_values.review_slots with (security_invoker=true) as
 select r.company_id,r.environment,r.inbound_id,r.answer_ordinal,
  r.answer_ordinal-(select count(*)::int from gridex_missing_values.rejected_initial_review x
     join gridex_missing_values.receipt prior using(inbound_id,company_id,environment,grid_owner_id)
     where x.company_id=r.company_id and x.environment=r.environment
       and prior.answer_ordinal<r.answer_ordinal) as slot
 from gridex_missing_values.receipt r
 where r.environment='production' and r.decision='manual' and r.reason='initial_review'
   and r.answer_ordinal>0 and not exists(
     select from gridex_missing_values.rejected_initial_review d where d.inbound_id=r.inbound_id);

-- A person must review every proposed row. Nothing partial or unmatched is counted.
-- The series extension adds the mandatory whole-message and waiting-row gate.
create view gridex_missing_values.complete_initial_review with (security_invoker=true) as
 select r.company_id,r.environment,r.inbound_id,r.answer_ordinal
 from gridex_missing_values.receipt r
 join gridex_missing_values.review h on h.inbound_id=r.inbound_id and h.reason=r.reason
 join gridex_missing_values.review_slots slots on slots.inbound_id=r.inbound_id
 join gridex_missing_values.answer_row a on a.inbound_id=r.inbound_id
 left join gridex_missing_values.verified_answer v
   on (v.inbound_id,v.row_index,v.company_id,v.environment)=(a.inbound_id,a.row_index,a.company_id,a.environment)
 where r.environment='production' and r.decision='manual' and r.reason='initial_review'
   and slots.slot between 1 and 20
 group by r.inbound_id
 having count(*)=r.expected_rows and count(v.reviewer_id)=r.expected_rows
    and min(v.approved_at)>=r.recorded_at;
create view gridex_missing_values.eligible_initial_review with (security_invoker=true) as
 select * from gridex_missing_values.complete_initial_review;
revoke all on all tables in schema gridex_missing_values from public;

-- A duplicate source cannot become a second eligible message. The normal
-- claim table also protects identical attachments across threads and tenants.
create unique index eligible_source_once on gridex_missing_values.receipt(environment,source_digest)
 where answer_ordinal is not null;

-- The ordinal alone proves nothing when earlier replies still await a human.
-- The series migration replaces the view with the stricter per-series check.
create function gridex_missing_values.require_initial_reviews() returns trigger
 language plpgsql set search_path=pg_catalog as $$
begin
 if new.environment='production' and new.decision='matched' and
   (select count(distinct answer_ordinal) from gridex_missing_values.eligible_initial_review
    where company_id=new.company_id and environment='production' and answer_ordinal<new.answer_ordinal) <> 20 then
    raise exception 'missing_values_reviews_incomplete' using errcode='23514';
 end if;
 return new;
end $$;
create trigger require_initial_reviews before insert or update on gridex_missing_values.receipt
 for each row execute function gridex_missing_values.require_initial_reviews();
