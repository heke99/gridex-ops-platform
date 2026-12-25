-- NY.66. Record the human decision separately from the evidence locator.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

ALTER TABLE gridex_production_settings.energy_sharing_pair_reviews
 ADD COLUMN decision_reason text,
 ADD CONSTRAINT sharing_review_reason_required CHECK (
   decision_reason IS NOT NULL AND decision_reason ~ '[^[:space:]]'
 ) NOT VALID;

DO $migration$
DECLARE
 writer text:=pg_get_functiondef('public.gridex_record_energy_sharing_pair_v1(uuid,uuid,uuid,uuid,jsonb)'::regprocedure);
 reader text:=pg_get_functiondef('public.gridex_energy_sharing_pair_overview_v1(uuid,uuid[])'::regprocedure);
 patch record;
 field text:=$a$'evidenceReference',r.evidence_reference,$a$;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
   ($a$OR evidence IS NULL$a$, $a$OR evidence IS NULL
    OR jsonb_typeof(p_review->'decisionReason') IS DISTINCT FROM 'string'
    OR (p_review->>'decisionReason') !~ '[^[:space:]]'$a$),
   ($a$'checks','revoked','reviewId'$a$, $a$'checks','revoked','reviewId','decisionReason'$a$),
   ($a$revoked,evidence_reference,created_by)$a$,$a$revoked,evidence_reference,created_by,decision_reason)$a$),
   ($a$revoke_pair,evidence,actor)$a$,$a$revoke_pair,evidence,actor,btrim(p_review->>'decisionReason'))$a$)
 ) changes(needle,replacement) LOOP
   IF cardinality(string_to_array(writer,patch.needle))<>2 THEN RAISE EXCEPTION 'sharing_decision_writer_changed'; END IF;
   writer:=replace(writer,patch.needle,patch.replacement);
 END LOOP;
 IF cardinality(string_to_array(reader,field))<>2 THEN RAISE EXCEPTION 'sharing_decision_reader_changed'; END IF;
 EXECUTE writer;
 EXECUTE replace(reader,field,field||$a$
    'decisionReason',r.decision_reason,'decidedBy',r.created_by,'decidedAt',r.created_at,$a$);
END $migration$;

COMMIT;
