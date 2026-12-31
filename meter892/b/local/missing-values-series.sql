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
create or replace view gridex_missing_values.complete_initial_review with (security_invoker=true) as
 select r.company_id,r.environment,r.inbound_id,r.answer_ordinal
 from gridex_missing_values.receipt r
 join gridex_missing_values.review h on h.inbound_id=r.inbound_id and h.reason=r.reason
 join gridex_missing_values.answer_row a on a.inbound_id=r.inbound_id
 left join gridex_missing_values.verified_answer v
   on (v.inbound_id,v.row_index,v.company_id,v.environment)=(a.inbound_id,a.row_index,a.company_id,a.environment)
 left join gridex_missing_values.series_review s
   on (v.inbound_id,v.row_index,v.company_id,v.environment,v.reviewer_id)=(s.inbound_id,s.row_index,s.company_id,s.environment,s.reviewer_id)
 where r.environment='production' and r.decision='manual' and r.reason='initial_review'
   and r.answer_ordinal between 1 and 20
 group by r.inbound_id
 having count(*)=r.expected_rows and count(v.reviewer_id)=r.expected_rows
    and min(v.approved_at)>=r.recorded_at and count(s.decision_id)=r.expected_rows
    and count(distinct s.display_digest)=1 and count(distinct s.reviewer_id)=1;
create trigger preserve_reviewed_series before update on gridex_missing_values.series_review
 for each row execute function gridex_missing_values.keep_review_source();
