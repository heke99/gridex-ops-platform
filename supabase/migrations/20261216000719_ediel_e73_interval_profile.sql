-- U 25.A-5 F311, T 24.A rev 7. Range evidence alone confers no right to send.
BEGIN;
SET LOCAL lock_timeout='3s';

CREATE OR REPLACE FUNCTION gridex_utilts_binding.e73_request_wire_range_v1(raw text, environment text, expected_point text)
RETURNS tstzrange
LANGUAGE plpgsql IMMUTABLE SET search_path TO pg_catalog
AS $request$
DECLARE
  tokens jsonb:=gridex_utilts_binding.wire_tokens_v1(raw);
  wire jsonb;
  period_segments jsonb;
  compact text;
  lower_bound timestamptz;
  upper_bound timestamptz;
  ide_index integer;
  unt_index integer;
BEGIN
  IF tokens IS NULL OR expected_point IS NULL OR environment IS NULL
     OR environment NOT IN ('test','production') THEN RETURN NULL; END IF;
  wire:=gridex_ack_authority.wire_v1(raw);
  IF wire->>'code' IS DISTINCT FROM 'E73' OR wire->>'family' IS DISTINCT FROM 'UTILTS'
     OR wire->>'environment' IS DISTINCT FROM environment
     -- F311 is a series profile. UNB 0035 establishes the environment.
     -- Require the exact E66 profile, subordinate role and two legal parties
     -- even for private callers that do not project a reply binding.
     OR wire->>'app' IS NULL
     OR gridex_utilts_binding.e73_reply_parties_v1(raw,environment)->>'applicationReference'
        IS DISTINCT FROM wire->>'app'
     OR jsonb_array_length(wire->'ide') IS DISTINCT FROM 1
     OR wire->'ideQualifierInvalid'='true'::jsonb
     OR jsonb_array_length(wire#>'{refs,E66}') IS DISTINCT FROM 1
     OR gridex_utilts_binding.supported_point_v1(tokens,wire#>>'{ide,0}') IS DISTINCT FROM expected_point
    THEN RETURN NULL; END IF;
  SELECT (t->>'index')::integer INTO STRICT ide_index
  FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='IDE';
  unt_index:=(wire->>'untIndex')::integer;
  SELECT jsonb_agg(t) INTO period_segments FROM jsonb_array_elements(tokens) t
  WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='324';
  -- F503 applies to one requested type after the object's DTM+324.
  IF (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='RFF')<>1
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t
      WHERE t->'elements'='[["RFF"],["E66"]]'::jsonb
        AND (t->>'index')::integer > (period_segments#>>'{0,index}')::integer
        AND (t->>'index')::integer BETWEEN ide_index+1 AND unt_index-1)
    OR (SELECT count(*) FROM jsonb_array_elements(tokens) t
        WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='735')<>1
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='DTM'
         AND t->'elements'='[["DTM"],["735","+0100","406"]]'::jsonb
         AND (t->>'index')::integer BETWEEN (wire->>'unhIndex')::integer+1 AND ide_index-1)
    THEN RETURN NULL; END IF;
  IF jsonb_array_length(period_segments) IS DISTINCT FROM 1
     OR (period_segments#>>'{0,index}')::integer NOT BETWEEN ide_index+1 AND unt_index-1
     OR jsonb_array_length(period_segments#>'{0,elements}') IS DISTINCT FROM 2
     OR jsonb_array_length(period_segments#>'{0,elements,1}') IS DISTINCT FROM 3
     OR period_segments#>>'{0,elements,1,2}' IS DISTINCT FROM '719' THEN RETURN NULL; END IF;
  compact:=period_segments#>>'{0,elements,1,1}';
  IF NOT coalesce(compact ~ '^[0-9]{24}$',false) THEN RETURN NULL; END IF;
  lower_bound:=make_timestamp(substr(compact,1,4)::integer,substr(compact,5,2)::integer,
      substr(compact,7,2)::integer,substr(compact,9,2)::integer,substr(compact,11,2)::integer,0)
      AT TIME ZONE interval '+01:00';
  upper_bound:=make_timestamp(substr(compact,13,4)::integer,substr(compact,17,2)::integer,
      substr(compact,19,2)::integer,substr(compact,21,2)::integer,substr(compact,23,2)::integer,0)
      AT TIME ZONE interval '+01:00';
  IF lower_bound>=upper_bound OR
      to_char(lower_bound AT TIME ZONE interval '+01:00','YYYYMMDDHH24MI')||
      to_char(upper_bound AT TIME ZONE interval '+01:00','YYYYMMDDHH24MI') IS DISTINCT FROM compact
    THEN RETURN NULL; END IF;
  RETURN tstzrange(lower_bound,upper_bound,'[)');
EXCEPTION WHEN datetime_field_overflow THEN RETURN NULL;
END
$request$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.e73_request_wire_range_v1(text,text,text)
FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
