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
-- A person must review every proposed row. Nothing partial or unmatched is counted.
-- Count the first twenty eligible messages, even if a later review finishes sooner.
create view gridex_missing_values.complete_initial_review with (security_invoker=true) as
 select r.company_id,r.environment,r.inbound_id,r.answer_ordinal
 from gridex_missing_values.receipt r
 join gridex_missing_values.review h on h.inbound_id=r.inbound_id and h.reason=r.reason
 join gridex_missing_values.answer_row a on a.inbound_id=r.inbound_id
 left join gridex_missing_values.verified_answer v
   on (v.inbound_id,v.row_index,v.company_id,v.environment)=(a.inbound_id,a.row_index,a.company_id,a.environment)
 where r.environment='production' and r.decision='manual' and r.reason='initial_review'
   and r.answer_ordinal between 1 and 20
 group by r.inbound_id
 having count(*)=r.expected_rows and count(v.reviewer_id)=r.expected_rows
    and min(v.approved_at)>=r.recorded_at;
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
   (select count(distinct answer_ordinal) from gridex_missing_values.complete_initial_review
    where company_id=new.company_id and environment='production' and answer_ordinal between 1 and 20) <> 20 then
    raise exception 'missing_values_reviews_incomplete' using errcode='23514';
 end if;
 return new;
end $$;
create trigger require_initial_reviews before insert or update on gridex_missing_values.receipt
 for each row execute function gridex_missing_values.require_initial_reviews();
