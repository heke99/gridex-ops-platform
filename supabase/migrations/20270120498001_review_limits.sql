-- r4456: NY.32, R5.25, NY.24. Technical work limit per preview, never truncate a file.
BEGIN;
SET LOCAL lock_timeout='5s';
DROP FUNCTION public.gridex_bi_reconciliation_role_v1(uuid,uuid,text,text,text,timestamptz);
DO $patch$
DECLARE target regprocedure := 'public.gridex_bi_reconciliation_role_v2(uuid,uuid,text,text,text,timestamptz,text,jsonb)';
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM '4b5f0eb9dbdf0f6c5e91b3f620f67040affcdfa00bb761728937b4f183b44722'
 THEN RAISE EXCEPTION 'bi_limit_predecessor'; END IF;
 EXECUTE replace(pg_get_functiondef(target),'jsonb_array_length(p_points)>0','jsonb_array_length(p_points) BETWEEN 1 AND 500');
END $patch$;

-- Search key only. Keep the original decoder, digest and scope checks on all hits.
-- The common unescaped format needs just LIN. Use the actual decoder for escapes
-- and custom advice. Bound key size also for malformed input and local IDs.
CREATE FUNCTION gridex_received_sources.review_point_keys_v1(c uuid, env text, raw text)
RETURNS bigint[] LANGUAGE plpgsql IMMUTABLE STRICT SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE body text:=raw; seed bigint:=hashtextextended(c::text||env,0);
BEGIN
 IF octet_length(raw)>262144 THEN RETURN '{}'::bigint[]; END IF;
 IF left(body,9) IN ('UNA:+.? ''','UNA:+,? ''') THEN body:=substr(body,10); END IF;
 IF left(body,3)='UNA' OR strpos(body,'?')>0 THEN
   RETURN ARRAY(SELECT hashtextextended(point,seed) FROM gridex_received_sources.review_lines_v1(raw) WHERE point IS NOT NULL);
 END IF;
 RETURN ARRAY(
   SELECT hashtextextended(split_part(split_part(segment,'+',4),':',1),seed)
   FROM string_to_table(translate(body,E'\r\n',''),'''') segment
   WHERE ltrim(segment,E' \t') LIKE 'LIN+%'
 );
END $$;
REVOKE ALL ON FUNCTION gridex_received_sources.review_point_keys_v1(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Index maintenance runs as the writer. Only the private, data-free key
-- calculation is callable, not the decoder or any historical message.
GRANT EXECUTE ON FUNCTION gridex_received_sources.review_point_keys_v1(uuid,text,text) TO service_role,gridex_ediel_retention_owner;

CREATE INDEX ediel_prodat_review_points ON public.ediel_messages USING gin
 (gridex_received_sources.review_point_keys_v1(company_id,environment,raw_payload))
 WHERE message_family='PRODAT' AND message_standard='edifact';

DO $patch$
DECLARE target regprocedure:='public.gridex_prodat_received_value_reviews_v1(uuid,uuid,text,uuid[])';
 anchor text:='AND (CASE WHEN m.direction=''outbound'' THEN m.message_sent_at ELSE m.message_received_at END)';
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM 'b092670174fd4a16dbaa028408ffc4bac608800ed7735bff6e554c135b1708ae'
   OR position(anchor IN pg_get_functiondef(target))=0 THEN RAISE EXCEPTION 'prodat_history_predecessor'; END IF;
 EXECUTE replace(pg_get_functiondef(target),anchor,$filter$AND gridex_received_sources.review_point_keys_v1(m.company_id,m.environment,m.raw_payload) && ARRAY(
        SELECT DISTINCT hashtextextended(k,hashtextextended(p_company_id::text||p_environment,0))
        FROM incoming i CROSS JOIN LATERAL (VALUES (i.point),(i.consumption)) keys(k) WHERE k IS NOT NULL)
      $filter$||anchor);
END $patch$;

-- Keys are unchanged; the ledger is inspected again after the replaced definition.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();

COMMIT;
