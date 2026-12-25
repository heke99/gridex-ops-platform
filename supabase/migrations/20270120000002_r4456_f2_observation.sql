BEGIN;
SET LOCAL check_function_bodies = on;

-- F2: count earlier energy quantities without looking up their sequence
-- and register again for every preceding quantity.
CREATE OR REPLACE FUNCTION gridex_billing_source.observation_v1(tokens jsonb,tx text,ordinal integer,decimal_mark text DEFAULT '.') RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 prior_token jsonb; prior_register text; aes_count integer;
 start_at integer;stop_at integer;first_seq integer;sequence_at integer;quantity jsonb;next_qty integer;q text;count_q integer;product text;app text;code text;register text;
 unit text;amount numeric;period text;resolution text;format text;offset_raw text;offset_mins integer;energy_index integer;duration interval;local_start timestamp;local_end timestamp;quantity_kwh numeric;period_start timestamp;period_end timestamp;
BEGIN
 SELECT (t->>'index')::integer INTO STRICT start_at FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='IDE' AND t#>>'{elements,2,0}'=tx;
 SELECT min((t->>'index')::integer) INTO stop_at FROM jsonb_array_elements(tokens) t WHERE (t->>'index')::integer>start_at AND t->>'tag' IN ('IDE','UNT');
 SELECT min((t->>'index')::integer) INTO first_seq FROM jsonb_array_elements(tokens) t WHERE (t->>'index')::integer>start_at AND (t->>'index')::integer<stop_at AND t->>'tag'='SEQ';
 SELECT t INTO quantity FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='QTY' AND (t->>'index')::integer>start_at AND (t->>'index')::integer<stop_at ORDER BY (t->>'index')::integer OFFSET ordinal LIMIT 1;
 IF quantity IS NULL OR first_seq IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(min((t->>'index')::integer),stop_at) INTO next_qty FROM jsonb_array_elements(tokens) t WHERE (t->>'index')::integer>(quantity->>'index')::integer AND (t->>'index')::integer<stop_at AND t->>'tag' IN ('QTY','SEQ');
 SELECT count(*),min(t#>>'{elements,2,0}') INTO count_q,q FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='STS' AND t#>>'{elements,1,0}'='8' AND (t->>'index')::integer>(quantity->>'index')::integer AND (t->>'index')::integer<next_qty;
 IF count_q>1 OR (count_q=1 AND (q IS NULL OR q NOT IN ('21','46','56','113','125'))) THEN RETURN NULL; END IF;
 SELECT t#>>'{elements,3,0}' INTO product FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN' AND (t->>'index')::integer>start_at AND (t->>'index')::integer<first_seq;
 SELECT max((t->>'index')::integer) INTO sequence_at FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='SEQ' AND (t->>'index')::integer< (quantity->>'index')::integer AND (t->>'index')::integer>=first_seq;
 SELECT t#>>'{elements,1,1}' INTO register FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='RFF' AND t#>>'{elements,1,0}'='AES' AND (t->>'index')::integer>sequence_at AND (t->>'index')::integer<(quantity->>'index')::integer;
 SELECT t#>>'{elements,3,0}' INTO unit FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='MEA' AND (t->>'index')::integer>start_at AND (t->>'index')::integer<first_seq;
 amount:=gridex_utilts_binding.canonical_decimal_v2(quantity#>>'{elements,1,1}',decimal_mark)::numeric;
 quantity_kwh:=amount*CASE unit WHEN 'KWH' THEN 1 WHEN 'MWH' THEN 1000 WHEN 'GWH' THEN 1000000 END;
 SELECT t#>>'{elements,1,1}' INTO period FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='324' AND t#>>'{elements,1,2}'='719' AND (t->>'index')::integer>start_at AND (t->>'index')::integer<first_seq;
 SELECT t#>>'{elements,1,1}',t#>>'{elements,1,2}' INTO resolution,format FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='354' AND (t->>'index')::integer>start_at AND (t->>'index')::integer<first_seq;
 SELECT t#>>'{elements,1,1}' INTO STRICT offset_raw FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='735' AND t#>>'{elements,1,2}'='406' AND (t->>'index')::integer<start_at;
 IF period !~ '^[0-9]{24}$' OR offset_raw !~ '^[+-][0-9]{4}$' OR resolution !~ '^[0-9]+$' THEN RETURN NULL; END IF;
 IF substring(offset_raw,2,2)::integer>23 OR substring(offset_raw,4,2)::integer>59 THEN RETURN NULL; END IF;
 period_start:=to_timestamp(left(period,12),'YYYYMMDDHH24MI')::timestamp;period_end:=to_timestamp(right(period,12),'YYYYMMDDHH24MI')::timestamp;
 IF to_char(period_start,'YYYYMMDDHH24MI') IS DISTINCT FROM left(period,12) OR to_char(period_end,'YYYYMMDDHH24MI') IS DISTINCT FROM right(period,12) OR period_end<=period_start THEN RETURN NULL; END IF;
 offset_mins:=(substring(offset_raw,2,2)::integer*60+substring(offset_raw,4,2)::integer)*CASE left(offset_raw,1) WHEN '-' THEN -1 ELSE 1 END;
 duration:=CASE format WHEN '806' THEN make_interval(mins=>resolution::integer) WHEN '805' THEN make_interval(hours=>resolution::integer) WHEN '802' THEN make_interval(months=>resolution::integer) WHEN '801' THEN make_interval(years=>resolution::integer) END;
 IF duration IS NULL OR duration<=interval '0' THEN RETURN NULL; END IF;
 -- The tokenizer assigns an increasing index to each segment. Until
 -- the first SEQ, a QTY has no register, even if an RFF was seen.
 energy_index:=0;
 FOR prior_token IN
   SELECT t FROM jsonb_array_elements(tokens) t
   WHERE (t->>'index')::integer > start_at
     AND (t->>'index')::integer < (quantity->>'index')::integer
     AND t->>'tag' IN ('SEQ','RFF','QTY')
   ORDER BY (t->>'index')::integer
 LOOP
   CASE prior_token->>'tag'
     WHEN 'SEQ' THEN
       prior_register:=NULL;
       aes_count:=0;
     WHEN 'RFF' THEN
       IF aes_count IS NOT NULL AND prior_token#>>'{elements,1,0}'='AES' THEN
         aes_count:=aes_count+1;
         prior_register:=prior_token#>>'{elements,1,1}';
       END IF;
     WHEN 'QTY' THEN
       IF prior_token#>>'{elements,1,0}'='136' THEN
         -- Preserve the scalar subquery's error on ambiguous references.
         IF aes_count>1 THEN
           RAISE cardinality_violation USING MESSAGE='more than one row returned by a subquery used as an expression';
         END IF;
         IF prior_register IS NOT DISTINCT FROM register THEN
           energy_index:=energy_index+1;
         END IF;
       END IF;
   END CASE;
 END LOOP;
 local_start:=period_start+duration*energy_index;
 local_end:=local_start+duration;
 IF local_end>period_end THEN RETURN NULL; END IF;
 SELECT t#>>'{elements,7,0}' INTO STRICT app FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNB';
 SELECT t#>>'{elements,1,0}' INTO STRICT code FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='BGM';
 RETURN jsonb_build_object('quantityType',quantity#>>'{elements,1,0}','quantityKwh',gridex_utilts_binding.canonical_decimal_v2(quantity_kwh::text),'quality',q,'qualityEstablished',true,'productCode',nullif(product,''),'registerCode',nullif(register,''),'applicationReference',app,'messageCode',code,
  'periodStart',(local_start-make_interval(mins=>offset_mins)) AT TIME ZONE 'UTC','periodEnd',(local_end-make_interval(mins=>offset_mins)) AT TIME ZONE 'UTC');
EXCEPTION WHEN no_data_found OR too_many_rows OR invalid_parameter_value OR datetime_field_overflow THEN RETURN NULL;
END $$;

-- Keep the existing private entry point used by bases_v1. The same
-- quantity/quality windows also apply to hourly E66 transactions.
-- If any precondition fails, bases_v1 uses the scalar decoder above.
CREATE OR REPLACE FUNCTION gridex_billing_source.observations_e66_quarter_v1(tokens jsonb, tx text, decimal_mark text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE register_at integer; register_code text; sample_step interval; start_at integer; stop_at integer; first_seq integer; period text; offset_raw text;
  p_start timestamp; p_end timestamp; offset_minutes integer; product text; app text;
  requested_count integer; output_count integer; decoded jsonb; raw_qty_count integer;
BEGIN
 IF jsonb_typeof(tokens) IS DISTINCT FROM 'array' OR tx IS NULL OR decimal_mark NOT IN ('.',',')
 THEN RETURN NULL; END IF;
 SELECT (t->>'index')::integer INTO STRICT start_at FROM jsonb_array_elements(tokens) t
 WHERE t->>'tag'='IDE' AND t#>>'{elements,2,0}'=tx;
 SELECT min((t->>'index')::integer) INTO stop_at FROM jsonb_array_elements(tokens) t
 WHERE t->>'tag' IN ('IDE','UNT') AND (t->>'index')::integer>start_at;
 SELECT min((t->>'index')::integer) INTO first_seq FROM jsonb_array_elements(tokens) t
 WHERE t->>'tag'='SEQ' AND (t->>'index')::integer>start_at AND (t->>'index')::integer<stop_at;
 IF first_seq IS NULL THEN RETURN NULL; END IF;
 SELECT t#>>'{elements,7,0}' INTO STRICT app FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNB';
 IF app IS NULL OR app NOT IN ('23-DDQ-E66-S','23-DDQ-E66-T') OR
   (SELECT t#>>'{elements,1,0}' FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='BGM') IS DISTINCT FROM 'E66'
 THEN RETURN NULL; END IF;
 SELECT t#>>'{elements,3,0}' INTO STRICT product FROM jsonb_array_elements(tokens) t
 WHERE t->>'tag'='LIN' AND (t->>'index')::integer BETWEEN start_at+1 AND first_seq-1;
 IF (SELECT t#>>'{elements,3,0}' FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag'='MEA' AND (t->>'index')::integer BETWEEN start_at+1 AND first_seq-1)
      IS DISTINCT FROM 'KWH' THEN RETURN NULL; END IF;
 SELECT CASE t->'elements'->1
   WHEN '["354","15","806"]'::jsonb THEN interval '15 minutes'
   WHEN '["354","60","806"]'::jsonb THEN interval '60 minutes'
 END INTO STRICT sample_step
 FROM jsonb_array_elements(tokens) t
 WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='354' AND (t->>'index')::integer BETWEEN start_at+1 AND first_seq-1;
 IF sample_step IS NULL THEN RETURN NULL; END IF;
 -- The ordinal equals the energy index only for a single register.
 -- More than one AES raises too_many_rows and falls back to observation_v1.
 BEGIN
   SELECT (t->>'index')::integer,t#>>'{elements,1,1}' INTO STRICT register_at,register_code
   FROM jsonb_array_elements(tokens) t
   WHERE t->>'tag'='RFF' AND t#>>'{elements,1,0}'='AES';
   IF sample_step <> interval '60 minutes' OR nullif(register_code,'') IS NULL
     OR register_at <= first_seq OR register_at >= stop_at
     OR EXISTS(SELECT FROM jsonb_array_elements(tokens) t
       WHERE (t->>'index')::integer BETWEEN first_seq+1 AND stop_at-1
         AND (t->>'tag'='SEQ' OR (t->>'tag'='QTY' AND (t->>'index')::integer < register_at)))
   THEN RETURN NULL; END IF;
 EXCEPTION WHEN no_data_found THEN
   register_code:=NULL;
 END;
 SELECT t#>>'{elements,1,1}' INTO STRICT period FROM jsonb_array_elements(tokens) t
 WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='324' AND t#>>'{elements,1,2}'='719'
   AND (t->>'index')::integer BETWEEN start_at+1 AND first_seq-1;
 SELECT t#>>'{elements,1,1}' INTO STRICT offset_raw FROM jsonb_array_elements(tokens) t
 WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='735' AND t#>>'{elements,1,2}'='406' AND (t->>'index')::integer<start_at;
 IF period IS NULL OR period !~ '^[0-9]{24}$' OR offset_raw IS NULL OR offset_raw !~ '^[+-][0-9]{4}$'
   OR substring(offset_raw,2,2)::integer>23 OR substring(offset_raw,4,2)::integer>59 THEN RETURN NULL; END IF;
 p_start:=to_timestamp(left(period,12),'YYYYMMDDHH24MI')::timestamp;
 p_end:=to_timestamp(right(period,12),'YYYYMMDDHH24MI')::timestamp;
 IF to_char(p_start,'YYYYMMDDHH24MI') IS DISTINCT FROM left(period,12)
   OR to_char(p_end,'YYYYMMDDHH24MI') IS DISTINCT FROM right(period,12) OR p_end<=p_start THEN RETURN NULL; END IF;
 offset_minutes:=(substring(offset_raw,2,2)::integer*60+substring(offset_raw,4,2)::integer)
    *CASE left(offset_raw,1) WHEN '-' THEN -1 ELSE 1 END;
 SELECT count(*) INTO requested_count FROM jsonb_array_elements(tokens) t
 WHERE t->>'tag'='QTY' AND (t->>'index')::integer BETWEEN start_at+1 AND stop_at-1;
 WITH selected AS (
   SELECT (t->>'index')::integer AS idx,t->>'tag' AS tag,t->'elements' AS elements
   FROM jsonb_array_elements(tokens) t
   WHERE (t->>'index')::integer BETWEEN first_seq AND stop_at-1
 ), segmented AS (
   SELECT *,sum(CASE WHEN tag IN ('QTY','SEQ') THEN 1 ELSE 0 END) OVER (ORDER BY idx) AS bucket
   FROM selected
 ), measurements AS (
   SELECT bucket,min(idx) FILTER(WHERE tag='QTY') AS qty_index,
     min(elements#>>'{1,0}') FILTER(WHERE tag='QTY') AS qualifier,
     min(elements#>>'{1,1}') FILTER(WHERE tag='QTY') AS textual_quantity,
     count(*) FILTER(WHERE tag='STS' AND elements#>>'{1,0}'='8') AS quality_count,
     min(elements#>>'{2,0}') FILTER(WHERE tag='STS' AND elements#>>'{1,0}'='8') AS quality
   FROM segmented GROUP BY bucket HAVING count(*) FILTER(WHERE tag='QTY')=1
 ), consecutive AS (
   SELECT *,row_number() OVER(ORDER BY qty_index)-1 AS ordinal FROM measurements
 ), candidate AS (
   SELECT ordinal,jsonb_build_object('quantityType','136','quantityKwh',
       gridex_utilts_binding.canonical_decimal_v2(textual_quantity,decimal_mark),
       'quality',quality,'qualityEstablished',true,'productCode',nullif(product,''),'registerCode',register_code,
       'applicationReference',app,'messageCode','E66',
       'periodStart',(p_start+sample_step*ordinal-make_interval(mins=>offset_minutes)) AT TIME ZONE 'UTC',
       'periodEnd',(p_start+sample_step*(ordinal+1)-make_interval(mins=>offset_minutes)) AT TIME ZONE 'UTC') AS proof
   FROM consecutive
   WHERE qualifier='136' AND textual_quantity IS NOT NULL AND textual_quantity<>'NULL'
     AND (quality_count=0 OR (quality_count=1 AND quality IN ('21','46','56','113','125')))
     AND p_start+sample_step*(ordinal+1)<=p_end
 )
 SELECT (SELECT count(*) FROM measurements),count(*),jsonb_agg(proof ORDER BY ordinal)
 INTO raw_qty_count,output_count,decoded FROM candidate;
 IF requested_count<1 OR raw_qty_count<>requested_count OR output_count<>requested_count THEN RETURN NULL; END IF;
 RETURN decoded;
EXCEPTION WHEN no_data_found OR too_many_rows OR cardinality_violation OR invalid_parameter_value
  OR invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow THEN RETURN NULL;
END $$;

COMMIT;
