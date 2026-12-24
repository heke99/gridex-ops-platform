-- R44.5.6 SV.05, SV.06 and R5.16. Received S05, E31 and S03 are series for a grid
-- area. They have no metering point and never reach a customer or an invoice.
-- The database only knew that identity for S01 with product L359, so it stopped
-- every other area series and the whole message with it.
-- The owner decided that a supplier can work with every product in the public list.
-- That goes before SV.05 and SV.06 on these points:
--  * S05 with a listed product needs no agreement. The legal sender must be the
--    balance responsible party that is registered for the company, area and period.
--  * E31 to a supplier is stored for every resolution, also E31-T. The legal sender
--    must be the known grid owner of the area. S03 follows the same rule.
--  * S05 outside the list needs an agreement or a person's approval.
-- Every other series is stopped as before. A metering point in S05 or E31, which the
-- database accepted as proof of identity, now stops the message as well.
BEGIN;

-- The area series of the product list of 2026-09-28 (TSP20260928): code, message, own
-- process type for S05, the identity in LIN that belongs to the unit of the product,
-- the parties that are a part of the series, the values, and two areas for an exchange.
-- Values: P1 and P2 are prices, A is a quantity that can have one amount, N is a quantity
-- that can have its own number of points, Q is a quantity.
CREATE FUNCTION gridex_utilts_binding.area_product_v1(p_series text, p_message text)
RETURNS TABLE(product_code text, process_type text, product_line text, parties text, value_kind text, exchange boolean)
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT v.code,v.process,v.line,v.parties,v.kind,v.exchange FROM (VALUES
  ('Z58+Z51+Z88+Z55+Z01','5031','S05','A06','8716867000030','','P1',false),('Z58+Z01+Z88+Z55+Z03','5032','S05','A47','8716867000030','','P2',false),
  ('Z58+Z02+Z88+Z55+Z03','5033','S05','A47','8716867000030','','P2',false),('Z02+U70+X07+Z54+Z04','K120Q','E31',NULL,'8716867000030','','Q',true),
  ('Z02+U70+Z07+Z54+Z04','L120Q','E31',NULL,'8716867000030','','Q',true),('Z61+Z87+Z04+Z58+Z05','L208','S05',NULL,'8716867000030','DDK','Q',false),
  ('Z61+Z90+Z64+Z58+Z05','L209','S05',NULL,'8716867000030','BY,SE','A',false),('Z61+Z91+Z64+Z58+Z05','L210','S05',NULL,'8716867000030','BY,SE','A',false),
  ('Z04+U85+Z04+Z58+Z05','L354','S05',NULL,'8716867000030','DDK','Q',false),('Z04+Z86+Z04+Z58+Z05','L355','S05',NULL,'8716867000030','DDK','Q',false),
  ('Z04+U46+Z02+Z58+Z05','L359','S05',NULL,'8716867000030','','Q',false),('Z61+Z89+Z04+Z58+Z05','L363','S05',NULL,'8716867000030','DDK','Q',false),
  ('Z04+X90+Z14+Z54+Z05','L420Q','S05','A08','8716867000030','DDK','Q',false),('Z58+Z75+Z77+Z58+Z05','L427','S05',NULL,'8716867000030','','P1',false),
  ('Z04+U90+Z04+Z58+Z05','L479','S05',NULL,'8716867000030','DDK','Q',false),('Z04+Z91+Z04+Z58+Z05','L480','S05',NULL,'8716867000030','DDK','Q',false),
  ('Z61+Z90+Z09+Z58+Z05','L517','S05',NULL,'8716867000030','BY,SE','A',false),('Z61+Z91+Z09+Z58+Z05','L518','S05',NULL,'8716867000030','BY,SE','A',false),
  ('Z04+U90+Z04+Z54+Z05','L562Q','S05','A08','8716867000030','DDK','Q',false),('Z04+U91+Z04+Z54+Z05','L563Q','S05','A08','8716867000030','DDK','Q',false),
  ('Z01+U65+Z06+Z54+Z04','L633Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),('Z01+U04+Z06+Z54+Z04','L634Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),
  ('Z01+U02+Z06+Z54+Z04','L635Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),('Z01+U03+Z06+Z54+Z04','L636Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),
  ('Z01+U72+Z06+Z54+Z04','L637Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),('Z01+U73+Z06+Z54+Z04','L638Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),
  ('Z04+U65+Z06+Z54+Z04','L639Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),('Z04+U78+Z06+Z54+Z04','L640Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),
  ('Z01+U84+Z06+Z54+Z04','L641Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),('Z01+U05+Z06+Z54+Z04','L642Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),
  ('Z01+Z87+Z06+Z54+Z04','L651Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),('Z01+X91+Z06+Z54+Z04','L652Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),
  ('Z04+X91+Z06+Z54+Z04','L653Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),('Z04+Z02+Z06+Z54+Z04','L654Q','E31',NULL,'8716867000030','DDK,DDQ','Q',false),
  ('Z03+Z92+Z14+Z55+Z05','L768','S05','Z05','8716867000030','DDK','Q',false),('Z04+U82+Z06+Z58+Z01','L915','S03',NULL,'8716867000030','DDK,DDQ','N',false),
  ('Z04+Z83+Z05+Z58+Z01','L916','S03',NULL,'8716867000030','DDQ','Q',false),('Z04+U85+Z06+Z58+Z04','L917','E31',NULL,'8716867000030','DDK,DDQ','N',false),
  ('Z04+Z86+Z05+Z58+Z04','L918','E31',NULL,'8716867000030','DDQ','Q',false),('Z04+Z76+Z05+Z54+Z04','L919Q','E31',NULL,'8716867000030','DDQ','Q',false),
  ('Z04+Z91+Z05+Z54+Z04','L920Q','E31',NULL,'8716867000030','DDQ','Q',false),('Z04+Z51+Z02+Z54+Z05','M346Q','S05','A05','8716867000030','','Q',false),
  ('Z04+Z84+Z02+Z58+Z01','M350','S03',NULL,'8716867000030','','Q',false),('Z04+Z51+Z02+Z54+Z04','M904Q','E31',NULL,'8716867000030','','Q',false),
  ('Z04+Z79+Z04+Z55+Z04','M908','E31',NULL,'8716867000030','DDK','Q',false),('Z03+Z45+Z15+Z55+Z01','S1027_5','S05','A01','8716867000030','BY,SE','Q',false),
  ('Z03+Z46+Z15+Z55+Z01','S1027_6','S05','A40','8716867000030','BY,SE','Q',false),('Z51+Z24+Z14+Z55+Z05','S195','S05','A52','8716867000016','DDK','Q',false),
  ('Z51+Z25+Z14+Z55+Z05','S196','S05',NULL,'8716867000016','DDK','Q',false),('Z51+Z31+Z14+Z55+Z05','S197','S05','A52','8716867000016','DDK','Q',false),
  ('Z57+Z59+Z60+Z54+Z03','S307','S05','A52','7331507000051','','Q',false),('Z03+Z55+Z17+Z55+Z05','S337_1','S05','Z05','8716867000030','BY,SE','Q',false),
  ('Z03+Z76+Z17+Z55+Z05','S338_1','S05','Z05','8716867000030','BY,SE','Q',false),('Z03+Z51+X17+Z55+Z05','S342_2','S05','Z05','8716867000030','DDK','Q',false),
  ('Z54+Z69+X17+Z55+Z05','S398','S05','A51','8716867000030','DDK','A',false),('Z54+Z70+X17+Z55+Z05','S399','S05','A51','8716867000030','DDK','A',false),
  ('Z51+Z88+X17+Z55+Z05','S402','S05','A52','8716867000030','DDK','A',false),('Z51+Z89+X17+Z55+Z05','S403','S05','A52','8716867000030','DDK','A',false),
  ('Z54+Z57+X05+Z55+Z05','S427','S05','A51','8716867000016','BY,SE','A',false),('Z54+Z58+X05+Z55+Z05','S428','S05','A51','8716867000016','BY,SE','A',false),
  ('Z54+Z59+X05+Z55+Z05','S429','S05','A51','8716867000016','BY,SE','A',false),('Z54+Z60+X05+Z55+Z05','S430','S05','A51','8716867000016','BY,SE','A',false),
  ('Z51+Z07+Z14+Z55+Z05','S437','S05','A52','8716867000016','DDK','Q',false),('Z63+Z94+X05+Z55+Z05','S444','S05','A47','8716867000016','BY,SE','A',false),
  ('Z63+Z95+X05+Z55+Z05','S445','S05','A47','8716867000016','BY,SE','A',false),('Z63+Z96+X05+Z55+Z05','S446','S05','A47','8716867000016','BY,SE','A',false),
  ('Z63+Z97+X05+Z55+Z05','S447','S05','A47','8716867000016','BY,SE','A',false),('Z04+U82+Z04+Z58+Z01','U915','S03',NULL,'8716867000030','DDK','N',false),
  ('Z04+Z83+Z04+Z58+Z01','U916','S03',NULL,'8716867000030','DDK','Q',false),('Z04+U85+Z04+Z58+Z04','U917','E31',NULL,'8716867000030','DDK','N',false),
  ('Z04+Z86+Z04+Z58+Z04','U918','E31',NULL,'8716867000030','DDK','Q',false)
 ) v(series,code,message,process,line,parties,kind,exchange) WHERE v.series=p_series AND v.message=p_message
$$;

-- False for a stored E31 or S03 that is known not to be a monthly share of consumption or loss:
-- quarter and hour series, daily settlement (E31-T) and M350, the sum for a whole area.
-- A key that is not from the list stays true, so that a person still sees it.
CREATE FUNCTION gridex_utilts_binding.area_series_may_be_share_v1(p_product_id text, p_message text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 WITH key AS (SELECT split_part(split_part(p_product_id,'|',1),':',2) series)
 SELECT NOT EXISTS(SELECT FROM key, gridex_utilts_binding.area_product_v1(key.series,p_message) WHERE p_product_id LIKE '%|T'
  OR split_part(key.series,'+',4)<>'Z58' OR split_part(key.series,'+',2) NOT IN('U82','U85','Z83','Z86'))
$$;

-- The exact area identity of one transaction in the received original, or NULL.
-- `agreement` holds the code and the five PIA codes when the series needs one.
CREATE FUNCTION gridex_utilts_binding.settlement_area_identity_v1(tokens jsonb, transaction_id text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE own_start integer; own_end integer; first_seq integer; first_ide integer; n integer; steps integer;
 envelope jsonb; own jsonb; header jsonb; a jsonb; x jsonb; code text; app text; area text; receivers text[];
 series text; line text; units text[]; phase text; listed record; product jsonb; quantity text; sender text; areas text[]; lod text; resolution jsonb; reason text; method text; step interval;
 period text; start_time timestamptz; end_time timestamptz; latest_time timestamptz; parties jsonb:='{}'; agreement jsonb;
BEGIN
 IF jsonb_typeof(tokens) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 SELECT min((t->>'index')::integer) INTO first_ide FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='IDE';
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='IDE' AND t#>>'{elements,2,0}'=transaction_id;
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["24"]'::jsonb
  OR a#>'{0,elements,2}' IS DISTINCT FROM jsonb_build_array(transaction_id) THEN RETURN NULL; END IF;
 own_start:=(a#>>'{0,index}')::integer;
 SELECT min((t->>'index')::integer) INTO own_end FROM jsonb_array_elements(tokens)t WHERE (t->>'index')::integer>own_start AND t->>'tag' IN('IDE','UNT');
 SELECT jsonb_agg(t ORDER BY (t->>'index')::integer) INTO own FROM jsonb_array_elements(tokens)t WHERE (t->>'index')::integer>own_start AND (t->>'index')::integer<own_end;
 SELECT min((t->>'index')::integer) INTO first_seq FROM jsonb_array_elements(own)t WHERE t->>'tag'='SEQ';
 IF own_end IS NULL OR first_seq IS NULL THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t ORDER BY (t->>'index')::integer) INTO header FROM jsonb_array_elements(own)t WHERE (t->>'index')::integer<first_seq;
 SELECT jsonb_agg(t ORDER BY (t->>'index')::integer) INTO envelope FROM jsonb_array_elements(tokens)t WHERE (t->>'index')::integer<first_ide;
 -- Message: code, process, issuer role, time zone and receiver.
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='BGM';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
 code:=a#>>'{0,elements,1,0}';
 IF code IS NULL OR code NOT IN('S05','E31','S03') THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNB';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
 receivers:=ARRAY[nullif(btrim(a#>>'{0,elements,3,0}'),'')];
 app:=upper(btrim(coalesce(a#>>'{0,elements,7,0}','')));
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(envelope)t WHERE t->>'tag'='MKS';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["23"]'::jsonb
  OR a#>'{0,elements,2}' IS DISTINCT FROM jsonb_build_array(a#>>'{0,elements,2,0}','','260') THEN RETURN NULL; END IF;
 phase:=a#>>'{0,elements,2,0}';
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(envelope)t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='735';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["735","+0100","406"]'::jsonb THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(envelope)t WHERE t->>'tag'='NAD' AND t#>>'{elements,1,0}'='MR';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
 IF nullif(btrim(a#>>'{0,elements,2,0}'),'') IS NULL THEN RETURN NULL; END IF;
 receivers:=receivers||btrim(a#>>'{0,elements,2,0}');
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(envelope)t WHERE t->>'tag'='NAD' AND t#>>'{elements,1,0}'='MS';
 sender:=nullif(btrim(a#>>'{0,elements,2,0}'),'');
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR sender IS NULL THEN RETURN NULL; END IF;
 -- Nothing that names a point, a register or a reading time.
 IF EXISTS(SELECT FROM jsonb_array_elements(own)t WHERE (t->>'index')::integer>first_seq AND t->>'tag' IN('LOC','PIA','LIN','NAD'))
  OR EXISTS(SELECT FROM jsonb_array_elements(own)t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='597') THEN RETURN NULL; END IF;
 -- Product: the five codes of PIA in their fixed positions, together with LIN.
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='PIA';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR jsonb_array_length(a#>'{0,elements}') IS DISTINCT FROM 7 OR a#>'{0,elements,1}' IS DISTINCT FROM '["1"]'::jsonb THEN RETURN NULL; END IF;
 product:='{}';
 FOR x,n IN SELECT e.value,e.nr FROM jsonb_array_elements(a#>'{0,elements}') WITH ORDINALITY e(value,nr) WHERE e.nr>2 ORDER BY e.nr LOOP
  IF coalesce(x->>0,'') !~ '^[A-Z0-9]{1,3}$' OR x IS DISTINCT FROM jsonb_build_array(x->>0,(ARRAY['PC','PT','OT','LOD','BAP'])[n-2],'SVK','260') THEN RETURN NULL; END IF;
  product:=product||jsonb_build_object(x->>1,x->>0);
  series:=concat_ws('+',series,x->>0);
 END LOOP;
 SELECT * INTO listed FROM gridex_utilts_binding.area_product_v1(series,code);
 IF code='S05' THEN
  IF app<>'23-DDQ-S05-S' AND (listed.process_type IS NULL OR app<>'23-DDQ-S05-'||listed.process_type) THEN RETURN NULL; END IF;
  IF listed.product_code IS NULL THEN agreement:=jsonb_build_object('code',series); END IF;
 ELSIF listed.product_code IS NULL OR NOT (app='23-DDQ-'||code||'-S' OR (code='E31' AND app='23-DDQ-E31-T')) THEN RETURN NULL;
 END IF;
 -- The phase in MKS. The list has the settlement phase for L920Q, unlike the other E31.
 IF phase IS DISTINCT FROM (CASE WHEN code='S03' THEN 'E04' WHEN code='S05' OR listed.product_code='L920Q' THEN 'E03' ELSE 'E02' END) THEN RETURN NULL; END IF;
 -- One area, or the two areas of an exchange. The first of them is where the energy leaves.
 SELECT jsonb_agg(t ORDER BY t#>>'{elements,1,0}') INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='LOC';
 IF (SELECT jsonb_agg(t->'elements'->1) FROM jsonb_array_elements(a)t) IS DISTINCT FROM (CASE WHEN listed.exchange THEN '[["232"],["233"]]' ELSE '[["239"]]' END)::jsonb
  OR EXISTS(SELECT FROM jsonb_array_elements(a)t WHERE coalesce(t#>>'{elements,2,0}','') !~ '^[A-Z0-9]{1,3}$'
   OR t#>'{elements,2}' IS DISTINCT FROM jsonb_build_array(t#>>'{elements,2,0}','SVK','260')) THEN RETURN NULL; END IF;
 SELECT array_agg(t#>>'{elements,2,0}' ORDER BY t#>>'{elements,1,0}') INTO areas FROM jsonb_array_elements(a)t;
 area:=areas[1];
 IF areas[1]=areas[2] THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(own)t LEFT JOIN jsonb_array_elements(own)o
   ON (o->>'index')::integer=(t->>'index')::integer+CASE t->>'tag' WHEN 'CCI' THEN 1 ELSE -1 END
  WHERE (t->>'index')::integer>first_seq AND t->>'tag' IN('CCI','CAV')
   AND NOT coalesce(listed.value_kind='N' AND o->>'tag'=CASE t->>'tag' WHEN 'CCI' THEN 'CAV' ELSE 'CCI' END
    AND (CASE t->>'tag' WHEN 'CCI' THEN t ELSE o END)#>'{elements,3}'='["Z01","SVK","260"]'::jsonb,false)) THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='LIN';
 line:=coalesce(listed.product_line,a#>>'{0,elements,3,0}');
 -- The identity in LIN names what is measured, and with it the units.
 units:=CASE line WHEN '8716867000030' THEN ARRAY['KWH','MWH','GWH'] WHEN '8716867000016' THEN ARRAY['KWT','MAW'] WHEN '7331507000051' THEN ARRAY['HTZ'] END;
 IF units IS NULL OR jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,3}' IS DISTINCT FROM jsonb_build_array(line,'','','9') THEN RETURN NULL; END IF;
 -- Resolution, reason and settlement method follow the level of detail in the list.
 lod:=product->>'LOD';
 IF lod='Z58' THEN resolution:='["354","1","802"]';reason:='E43';method:='E01';
 ELSIF lod='Z54' THEN resolution:='["354","15","806"]';reason:='E44';method:='E02';step:=interval '15 minutes';
 ELSIF lod='Z55' THEN resolution:='["354","60","806"]';reason:='E44';method:='E02';step:=interval '1 hour';
 ELSE RETURN NULL; END IF;
 quantity:='136';
 IF code='S03' THEN reason:='Z01';quantity:='135'; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='354';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM resolution THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='STS';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["7"]'::jsonb OR a#>'{0,elements,3}' IS DISTINCT FROM jsonb_build_array(reason,CASE reason WHEN 'Z01' THEN 'SVK' ELSE '' END,'260') THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(own)t WHERE t->>'tag'='MEA';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["AAZ"]'::jsonb OR (a#>>'{0,elements,3,0}'=ANY(units)) IS NOT TRUE OR jsonb_array_length(a#>'{0,elements,3}')<>1
  OR (a#>>'{0,index}')::integer>first_seq THEN RETURN NULL; END IF;
 units:=ARRAY[a#>>'{0,elements,3,0}'];
 IF (SELECT count(*) FROM jsonb_array_elements(header)t WHERE t->>'tag'='CCI' AND t#>'{elements,3}'='["E02","","260"]'::jsonb)<>1
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(header)c JOIN jsonb_array_elements(header)v ON (v->>'index')::integer=(c->>'index')::integer+1
   WHERE c->>'tag'='CCI' AND c#>'{elements,3}'='["E02","","260"]'::jsonb AND v->>'tag'='CAV' AND v#>'{elements,1}'=jsonb_build_array(method,'','260')) THEN RETURN NULL; END IF;
 -- Period and version.
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='324';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>>'{0,elements,1,2}' IS DISTINCT FROM '719' THEN RETURN NULL; END IF;
 period:=a#>>'{0,elements,1,1}';
 IF period IS NULL OR period !~ '^[0-9]{24}$' THEN RETURN NULL; END IF;
 start_time:=gridex_utilts_binding.esco_local_time_v1(left(period,12),'+0100');end_time:=gridex_utilts_binding.esco_local_time_v1(right(period,12),'+0100');
 IF start_time IS NULL OR end_time IS NULL OR end_time<=start_time THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='368';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>>'{0,elements,1,2}' IS DISTINCT FROM '203' THEN RETURN NULL; END IF;
 latest_time:=gridex_utilts_binding.esco_local_time_v1(a#>>'{0,elements,1,1}','+0100');
 IF latest_time IS NULL THEN RETURN NULL; END IF;
 IF step IS NULL THEN
  IF substring(period,7,6)<>'010000' OR substring(period,19,6)<>'010000'
   OR end_time IS DISTINCT FROM (start_time+interval '1 hour'+interval '1 month'-interval '1 hour') THEN RETURN NULL; END IF;
  steps:=1;
 ELSE
  IF mod(extract(epoch FROM start_time),extract(epoch FROM step))<>0 OR mod(extract(epoch FROM end_time-start_time),extract(epoch FROM step))<>0 THEN RETURN NULL; END IF;
  steps:=extract(epoch FROM end_time-start_time)/extract(epoch FROM step);
 END IF;
 -- Exactly one value for each part of the period. No status is sent for shares.
 IF lod='Z58' AND EXISTS(SELECT FROM jsonb_array_elements(own)t WHERE t->>'tag'='STS' AND (t->>'index')::integer>first_seq) THEN RETURN NULL; END IF;
 SELECT count(*) INTO n FROM jsonb_array_elements(own)t WHERE t->>'tag'='SEQ';
 IF n<>steps THEN RETURN NULL; END IF;
 SELECT count(*) INTO n FROM (
  SELECT s.nr FROM (SELECT t,max((t->>'index')::integer) FILTER(WHERE t->>'tag'='SEQ') OVER(ORDER BY (t->>'index')::integer) nr FROM jsonb_array_elements(own)t) s
  WHERE s.nr IS NOT NULL AND s.t->>'tag' IN('QTY','PRI','MOA')
  GROUP BY s.nr HAVING CASE WHEN listed.value_kind IN('P1','P2') THEN count(*)=count(*) FILTER(WHERE s.t->>'tag'='PRI') AND count(*)<=right(listed.value_kind,1)::integer
   WHEN listed.product_code IS NULL THEN bool_and(s.t->>'tag'<>'QTY' OR s.t#>>'{elements,1,0}'='136')
   ELSE count(*) FILTER(WHERE s.t->>'tag'='QTY' AND s.t#>>'{elements,1,0}'=quantity)=1
    AND count(*)<=CASE listed.value_kind WHEN 'A' THEN 2 ELSE 1 END AND bool_and(s.t->>'tag'='QTY' OR (listed.value_kind='A' AND s.t->>'tag'='MOA')) END) v;
 IF n<>steps THEN RETURN NULL; END IF;
 -- Named parties are a part of the series, and the list says which ones it needs.
 -- A supplier in E31 or S03 is the receiver, in the interchange or in the message.
 FOR x IN SELECT t FROM jsonb_array_elements(header)t WHERE t->>'tag'='NAD' LOOP
  IF x#>>'{elements,1,0}' IS NULL OR parties ? (x#>>'{elements,1,0}') OR coalesce(x#>>'{elements,2,0}','') !~ '^[A-Z0-9]{1,17}$'
   OR x#>'{elements,2}' IS DISTINCT FROM jsonb_build_array(x#>>'{elements,2,0}','SVK','260') THEN RETURN NULL; END IF;
  parties:=parties||jsonb_build_object(x#>>'{elements,1,0}',x#>>'{elements,2,0}');
 END LOOP;
 IF EXISTS(SELECT FROM unnest(string_to_array(listed.parties,','))r WHERE NOT parties ? r) THEN RETURN NULL; END IF;
 IF code<>'S05' AND (parties-string_to_array(listed.parties,',')<>'{}'::jsonb
  OR (parties ? 'DDQ' AND (parties->>'DDQ'=ANY(receivers)) IS NOT TRUE)) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('gridAreaId',area,'timeSeriesProduct',product,'periodStart',start_time,'periodEnd',end_time,'latestUpdateDate',latest_time,
  'resolutionValue',resolution->>1,'resolutionFormat',resolution->>2,'reason',reason,'productLine',line,'agreement',agreement,
  'unit',units[1],'sender',sender,'areas',to_jsonb(areas),
  -- LIN is the same for many products. PIA and the parties keep them apart as versions.
  -- Daily settlement has its own versions, so that it never replaces the final monthly shares.
  'productId',line||':'||series||coalesce((SELECT string_agg('|'||e.key||':'||e.value,'' ORDER BY e.key) FROM jsonb_each_text(parties)e),'')||coalesce('|233:'||areas[2],'')||CASE WHEN app LIKE '%-T' THEN '|T' ELSE '' END);
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- The prepared item says exactly what the original says, and names no customer or point.
CREATE FUNCTION gridex_utilts_binding.settlement_area_item_matches_v1(tokens jsonb, item jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE identity jsonb; c jsonb:=item->'consumptionContract'; code text; sink text; field text;
BEGIN
 identity:=gridex_utilts_binding.settlement_area_identity_v1(tokens,item->>'transactionId');
 SELECT t#>>'{elements,1,0}' INTO code FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='BGM';
 IF identity IS NULL OR item->>'seriesKind' IS DISTINCT FROM 'aggregate' OR item->>'disposition' IS DISTINCT FROM 'accepted'
  OR item->>'responseType' IS DISTINCT FROM 'positive_aperak'
  OR (item->>'productId' IN(identity->>'productLine',identity->>'productId')) IS NOT TRUE
  OR (item->>'gridAreaId' IS DISTINCT FROM identity->>'gridAreaId' AND NOT (jsonb_array_length(identity->'areas')=2 AND item->>'gridAreaId' IS NULL))
  OR item->'meteringPointId' IS DISTINCT FROM 'null'::jsonb OR item->'externalMeteringPointId' IS DISTINCT FROM 'null'::jsonb
  OR (item ? 'timeSeriesProduct' AND item->'timeSeriesProduct' IS DISTINCT FROM identity->'timeSeriesProduct')
  OR (item ? 'actorContext' AND item->'actorContext' IS DISTINCT FROM '{}'::jsonb)
  OR (item->>'periodStart')::timestamptz IS DISTINCT FROM (identity->>'periodStart')::timestamptz
  OR (item->>'periodEnd')::timestamptz IS DISTINCT FROM (identity->>'periodEnd')::timestamptz
  OR (item->>'latestUpdateDate')::timestamptz IS DISTINCT FROM (identity->>'latestUpdateDate')::timestamptz
  OR item->>'registrationDate' IS NOT NULL OR item->>'resolution' IS DISTINCT FROM identity->>'resolutionValue'
  OR item->>'unit' IS DISTINCT FROM identity->>'unit' OR item->>'reasonForTransaction' IS DISTINCT FROM identity->>'reason'
  OR c->'version' IS DISTINCT FROM '2'::jsonb OR c->>'messageCode' IS DISTINCT FROM code
  OR c->>'transactionId' IS DISTINCT FROM item->>'transactionId' OR c->>'seriesKind' IS DISTINCT FROM 'aggregate'
  OR c->'observations' IS DISTINCT FROM '[]'::jsonb OR c->'billingContributionOrdinals' IS DISTINCT FROM '[]'::jsonb
  OR c#>>'{interpretation,timestampPolicy}' IS DISTINCT FROM 'no-consumption-v1'
  OR c->>'guideRevision' IS DISTINCT FROM '25-A-5'
  OR c#>>'{interpretation,resolutionValue}' IS DISTINCT FROM identity->>'resolutionValue'
  OR c#>>'{interpretation,resolutionFormat}' IS DISTINCT FROM identity->>'resolutionFormat'
  OR c#>>'{interpretation,timezoneRaw}' IS DISTINCT FROM '+0100'
  OR c#>>'{interpretation,timezoneFormat}' IS DISTINCT FROM '406'
  OR c#>'{interpretation,offsetMinutes}' IS DISTINCT FROM '60'::jsonb
  OR c#>'{interpretation,localRegistration}' IS DISTINCT FROM 'null'::jsonb
  OR (c#>>'{interpretation,localPeriodStart}')::timestamp IS DISTINCT FROM ((identity->>'periodStart')::timestamptz AT TIME ZONE 'UTC')+interval '1 hour'
  OR (c#>>'{interpretation,localPeriodEnd}')::timestamp IS DISTINCT FROM ((identity->>'periodEnd')::timestamptz AT TIME ZONE 'UTC')+interval '1 hour' THEN RETURN false; END IF;
 FOREACH sink IN ARRAY ARRAY['metering','billing'] LOOP
  IF c#>>ARRAY[sink,'capability'] IS DISTINCT FROM 'skip' THEN RETURN false; END IF;
  FOREACH field IN ARRAY ARRAY['customerId','siteId','customerSiteId','meteringPointId','gridOwnerId','sourceRequestId'] LOOP
   IF c#>ARRAY[sink,field] IS DISTINCT FROM 'null'::jsonb THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

-- A series outside the product list. The company's own agreement with the sender,
-- valid when the message came, names the five PIA codes.
CREATE FUNCTION gridex_utilts_binding.s05_product_agreed_v1(p_source public.ediel_messages, p_code text) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 WITH received AS (SELECT coalesce(p_source.message_received_at,p_source.created_at) at),
 actors AS (SELECT DISTINCT i.actor_id FROM public.platform_actor_identifiers i, received r
  WHERE i.identifier_type IN('EdielId','ediel_id','edielid') AND i.identifier_value=btrim(p_source.sender_ediel_id) AND i.is_verified
   AND (i.valid_from IS NULL OR i.valid_from<=r.at) AND (i.valid_to IS NULL OR r.at<i.valid_to))
 SELECT (SELECT count(*) FROM actors)=1 AND EXISTS(SELECT FROM public.tenant_bilateral_agreements b, actors a, received r
  WHERE b.company_id=p_source.company_id AND b.environment=p_source.environment AND b.capability_code='utilts_s05'
   AND b.is_enabled AND b.counterparty_actor_id=a.actor_id AND b.valid_from<=r.at AND (b.valid_to IS NULL OR r.at<b.valid_to)
   AND jsonb_typeof(b.terms->'productCodes')='array' AND (b.terms->'productCodes') @> jsonb_build_array(p_code))
$$;

-- A person can approve one series outside the product list in one received original.
CREATE TABLE gridex_utilts_binding.area_series_approvals(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 environment text NOT NULL CHECK(environment IN('test','production')),
 source_message_id uuid NOT NULL REFERENCES public.ediel_messages(id),
 transaction_id text NOT NULL CHECK(length(transaction_id)>0),
 raw_hash text NOT NULL CHECK(raw_hash~'^[a-f0-9]{64}$'),
 series text NOT NULL CHECK(length(series)>0),
 reason text NOT NULL CHECK(reason=btrim(reason) AND length(reason) BETWEEN 1 AND 500),
 approved_by uuid NOT NULL REFERENCES auth.users(id),
 approved_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(source_message_id,transaction_id));
ALTER TABLE gridex_utilts_binding.area_series_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_utilts_binding.area_series_approvals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_utilts_binding.area_series_approvals FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER area_series_approvals_immutable BEFORE UPDATE OR DELETE ON gridex_utilts_binding.area_series_approvals
 FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();
CREATE TRIGGER area_series_approvals_no_truncate BEFORE TRUNCATE ON gridex_utilts_binding.area_series_approvals
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();

-- The balance responsible party that is registered for the company during the whole
-- period. A registration for the area itself goes first. The default flag is never used.
CREATE FUNCTION gridex_utilts_binding.s05_sender_registered_v1(p_company uuid, p_environment text, p_identity jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
 WITH period AS (SELECT (p_identity->>'periodStart')::timestamptz a,(p_identity->>'periodEnd')::timestamptz z),
 area AS (SELECT g.brp_ediel_id,g.valid_from<=period.a AND (g.valid_to IS NULL OR g.valid_to>=period.z) whole
   FROM gridex_brp_changes.registry_grounds g, period
  WHERE g.company_id=p_company AND g.environment=p_environment AND g.grid_area_code=p_identity->>'gridAreaId'
   AND g.valid_from<period.z AND (g.valid_to IS NULL OR g.valid_to>period.a)
   AND NOT EXISTS(SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind='registry' AND r.target_id=g.id))
 SELECT CASE WHEN EXISTS(SELECT FROM area) THEN (SELECT bool_and(btrim(area.brp_ediel_id)=p_identity->>'sender') AND bool_or(area.whole) FROM area)
  ELSE EXISTS(SELECT FROM public.ediel_brp_settings b, period
   WHERE b.company_id=p_company AND b.environment=p_environment AND btrim(b.brp_ediel_id)=p_identity->>'sender'
    AND (b.is_active OR b.valid_to<current_date)
    AND (b.valid_from IS NULL OR b.valid_from<=(period.a AT TIME ZONE interval '1 hour')::date)
    AND (b.valid_to IS NULL OR b.valid_to>=((period.z-interval '1 minute') AT TIME ZONE interval '1 hour')::date)) END
$$;

-- The legal ids that own one of the areas during the whole period. The platform's area register
-- is dated and decides when it knows the area in any part of the period. The company's own row
-- has no dates, so it only counts when the platform says nothing. Empty when nobody is known.
CREATE FUNCTION gridex_utilts_binding.area_owner_ids_v1(p_company uuid, p_environment text, p_identity jsonb) RETURNS text[]
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
 WITH period AS (SELECT ((p_identity->>'periodStart')::timestamptz AT TIME ZONE interval '1 hour')::date a,
  (((p_identity->>'periodEnd')::timestamptz-interval '1 minute') AT TIME ZONE interval '1 hour')::date z),
 platform AS (SELECT g.grid_area_code code,g.grid_owner_id owner,
   (g.valid_from IS NULL OR g.valid_from<=period.a) AND (g.valid_to IS NULL OR g.valid_to>=period.z) whole
  FROM period, public.platform_grid_areas g WHERE g.is_active AND g.grid_owner_id IS NOT NULL AND p_identity->'areas' ? g.grid_area_code
   AND (g.valid_from IS NULL OR g.valid_from<=period.z) AND (g.valid_to IS NULL OR g.valid_to>=period.a)),
 owners AS (
  SELECT o.ediel_id id FROM public.grid_owners o WHERE o.company_id=p_company AND o.environment=p_environment AND o.is_active
   AND p_identity->'areas' ? o.owner_code AND NOT EXISTS(SELECT FROM platform WHERE platform.code=o.owner_code)
  UNION SELECT coalesce(nullif(btrim(p.ediel_id),''),o.ediel_id) FROM platform
   JOIN public.platform_grid_owners p ON p.id=platform.owner AND p.is_active
   LEFT JOIN public.grid_owners o ON o.id=p.ops_grid_owner_id AND o.is_active AND (o.company_id IS NULL OR o.company_id=p_company)
   WHERE platform.whole)
 SELECT coalesce(array_agg(DISTINCT btrim(id)) FILTER(WHERE nullif(btrim(id),'') IS NOT NULL),'{}') FROM owners
$$;

-- What the database can do with one series in S05, E31 or S03. The app asks before it
-- answers the sender, and the storage asks again.
CREATE FUNCTION gridex_utilts_binding.area_series_state_v1(p_source public.ediel_messages, p_tokens jsonb, p_transaction text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE identity jsonb; owners text[];
BEGIN
 -- An answer that is already saved does not depend on later changes.
 IF EXISTS(SELECT FROM public.ediel_ack_transaction_results a WHERE a.company_id=p_source.company_id AND a.environment=p_source.environment
   AND a.source_message_id=p_source.id AND a.source_transaction_id=p_transaction AND a.disposition='accepted' AND a.persistence_status='persisted') THEN RETURN 'saved'; END IF;
 IF p_source.customer_id IS NOT NULL OR p_source.site_id IS NOT NULL OR p_source.metering_point_id IS NOT NULL THEN RETURN 'unstorable'; END IF;
 identity:=gridex_utilts_binding.settlement_area_identity_v1(p_tokens,p_transaction);
 IF identity IS NULL THEN RETURN 'unstorable'; END IF;
 IF p_source.message_code='S05' THEN
  IF gridex_utilts_binding.s05_sender_registered_v1(p_source.company_id,p_source.environment,identity) IS NOT TRUE THEN RETURN 'sender_unknown'; END IF;
 ELSE
  owners:=gridex_utilts_binding.area_owner_ids_v1(p_source.company_id,p_source.environment,identity);
  IF cardinality(owners)=0 THEN RETURN 'area_unknown'; END IF;
  IF (identity->>'sender'=ANY(owners)) IS NOT TRUE THEN RETURN 'sender_unknown'; END IF;
 END IF;
 IF identity->'agreement'<>'null'::jsonb AND NOT coalesce(gridex_utilts_binding.s05_product_agreed_v1(p_source,identity#>>'{agreement,code}'),false)
  AND NOT EXISTS(SELECT FROM gridex_utilts_binding.area_series_approvals a WHERE a.company_id=p_source.company_id AND a.environment=p_source.environment
   AND a.source_message_id=p_source.id AND a.transaction_id=p_transaction AND a.series=identity#>>'{agreement,code}'
   AND a.raw_hash=encode(sha256(convert_to(p_source.raw_payload,'UTF8')),'hex')) THEN RETURN 'not_listed'; END IF;
 RETURN 'ready';
END $$;

CREATE FUNCTION public.gridex_read_utilts_area_series_v1(p_company_id uuid, p_environment text, p_source_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE source public.ediel_messages%rowtype; tokens jsonb;
BEGIN
 SELECT * INTO source FROM public.ediel_messages WHERE id=p_source_id AND company_id=p_company_id AND environment=p_environment
  AND direction='inbound' AND message_family='UTILTS' AND message_code IN('S05','E31','S03');
 IF NOT FOUND THEN RAISE EXCEPTION 'utilts_area_series_not_found' USING ERRCODE='P0002'; END IF;
 tokens:=gridex_utilts_binding.wire_tokens_v1(source.raw_payload);
 RETURN (SELECT coalesce(jsonb_object_agg(t#>>'{elements,2,0}',gridex_utilts_binding.area_series_state_v1(source,tokens,t#>>'{elements,2,0}')),'{}')
  FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='IDE' AND nullif(t#>>'{elements,2,0}','') IS NOT NULL);
END $$;

CREATE FUNCTION public.gridex_approve_utilts_area_series_v1(p_company_id uuid, p_environment text, p_actor_user_id uuid, p_source_id uuid, p_transaction_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE source public.ediel_messages%rowtype; tokens jsonb; state text; own_series text; own_hash text; saved uuid; receipt jsonb;
BEGIN
 IF p_company_id IS NULL OR p_actor_user_id IS NULL OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'utilts_area_series_operator_required' USING ERRCODE='42501'; END IF;
 IF p_reason IS NULL OR p_reason<>btrim(p_reason) OR length(p_reason) NOT BETWEEN 1 AND 500 OR p_reason ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'utilts_area_series_reason_invalid' USING ERRCODE='22023'; END IF;
 -- The same lock as the storage, so two people cannot decide at the same time.
 SELECT * INTO source FROM public.ediel_messages WHERE id=p_source_id AND company_id=p_company_id AND environment=p_environment
  AND direction='inbound' AND message_family='UTILTS' AND message_code='S05' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'utilts_area_series_not_found' USING ERRCODE='P0002'; END IF;
 SELECT id INTO saved FROM gridex_utilts_binding.area_series_approvals WHERE source_message_id=p_source_id AND transaction_id=p_transaction_id;
 IF FOUND THEN RETURN jsonb_build_object('approvalId',saved,'replayed',true); END IF;
 tokens:=gridex_utilts_binding.wire_tokens_v1(source.raw_payload);
 state:=gridex_utilts_binding.area_series_state_v1(source,tokens,p_transaction_id);
 IF state<>'not_listed' THEN RAISE EXCEPTION 'utilts_area_series_not_approvable:%',state USING ERRCODE='55000'; END IF;
 own_series:=gridex_utilts_binding.settlement_area_identity_v1(tokens,p_transaction_id)#>>'{agreement,code}';
 own_hash:=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex');
 INSERT INTO gridex_utilts_binding.area_series_approvals(company_id,environment,source_message_id,transaction_id,raw_hash,series,reason,approved_by)
  VALUES(p_company_id,p_environment,p_source_id,p_transaction_id,own_hash,own_series,p_reason,p_actor_user_id) RETURNING id INTO saved;
 receipt:=jsonb_build_object('kind','utilts_area_series_approved','approvalId',saved,'transactionId',p_transaction_id,'series',own_series);
 INSERT INTO public.ediel_message_events(company_id,ediel_message_id,message_id,event_type,event_status,message,payload,event_payload,created_by)
  VALUES(p_company_id,p_source_id,p_source_id,'manual_note','success','Serien utanför produktlistan är godkänd. Meddelandet kan köras igen.',receipt,receipt,p_actor_user_id);
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
  VALUES(p_company_id,p_actor_user_id,'utilts_area_series_approval',saved::text,'utilts_area_series_approved',receipt||jsonb_build_object('reason',p_reason),jsonb_build_object('sourceMessageId',p_source_id));
 RETURN jsonb_build_object('approvalId',saved,'replayed',false);
END $$;

REVOKE ALL ON FUNCTION gridex_utilts_binding.s05_sender_registered_v1(uuid,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.area_owner_ids_v1(uuid,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.area_series_state_v1(public.ediel_messages,jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_read_utilts_area_series_v1(uuid,text,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_approve_utilts_area_series_v1(uuid,text,uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_utilts_area_series_v1(uuid,text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_approve_utilts_area_series_v1(uuid,text,uuid,uuid,text,text) TO service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.area_product_v1(text,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.area_series_may_be_share_v1(text,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.settlement_area_identity_v1(jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.settlement_area_item_matches_v1(jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.s05_product_agreed_v1(public.ediel_messages,text) FROM PUBLIC, anon, authenticated, service_role;

-- Only the quoted texts change in the four owners. Everything else in them stays.
CREATE FUNCTION pg_temp.r4456_patch(p_function regprocedure, p_hash text, p_old text, p_new text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE body text; profile text;
BEGIN
 SELECT prosrc,concat_ws('|',proowner,proacl,prosecdef,proconfig,provolatile) INTO STRICT body,profile FROM pg_catalog.pg_proc WHERE oid=p_function;
 IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM p_hash OR (length(body)-length(replace(body,p_old,'')))<>length(p_old) THEN
  RAISE EXCEPTION 'settlement_area_predecessor_unqualified: %',p_function; END IF;
 EXECUTE replace(pg_catalog.pg_get_functiondef(p_function),p_old,p_new);
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=p_function AND prosrc=replace(body,p_old,p_new)
  AND concat_ws('|',proowner,proacl,prosecdef,proconfig,provolatile)=profile) THEN
  RAISE EXCEPTION 'settlement_area_postcondition_failed: %',p_function; END IF;
END $f$;

SELECT pg_temp.r4456_patch('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
 '347be38f343292dc1993b506b9d30fc359e8688f5a9103cc411f524538c72f4a',
 $old$  enriched:=enriched||jsonb_build_array(item);
$old$, $new$  -- S05, E31 and S03 for a grid area. The stored series names its product and parties.
  IF p_message_code IN('S05','E31','S03') AND item->>'disposition'='accepted' THEN
   area_identity:=gridex_utilts_binding.settlement_area_identity_v1(tokens,item->>'transactionId');
   IF area_identity IS NOT NULL THEN
    PERFORM gridex_utilts_binding.require_s01_l359_basis_v1(p_company_id,p_source_message_id);
    IF source.customer_id IS NOT NULL OR source.site_id IS NOT NULL OR source.metering_point_id IS NOT NULL
     OR NOT coalesce(gridex_utilts_binding.settlement_area_item_matches_v1(tokens,item),false) THEN
     RAISE EXCEPTION 'utilts_settlement_area_identity_conflict' USING ERRCODE='P0U01'; END IF;
    CASE gridex_utilts_binding.area_series_state_v1(source,tokens,item->>'transactionId') WHEN 'saved','ready' THEN NULL;
     WHEN 'not_listed' THEN RAISE EXCEPTION 'utilts_settlement_area_agreement_missing' USING ERRCODE='P0U01';
     WHEN 'sender_unknown','area_unknown' THEN RAISE EXCEPTION 'utilts_settlement_area_sender_unknown' USING ERRCODE='P0U01';
     ELSE RAISE EXCEPTION 'utilts_consumption_identity_unsupported' USING ERRCODE='P0U01'; END CASE;
    item:=item||jsonb_build_object('gridAreaId',area_identity->'gridAreaId','productId',area_identity->'productId','timeSeriesProduct',area_identity->'timeSeriesProduct');
   -- A metering point is never a reason to accept these. Only an answer that is already saved can be run again.
   ELSIF NOT EXISTS(SELECT FROM public.ediel_ack_transaction_results a
      WHERE a.company_id=p_company_id AND a.environment=p_environment AND a.source_message_id=p_source_message_id
       AND a.source_transaction_id=item->>'transactionId' AND a.disposition='accepted' AND a.persistence_status='persisted') THEN
    RAISE EXCEPTION 'utilts_consumption_identity_unsupported' USING ERRCODE='P0U01';
   END IF;
  END IF;
  enriched:=enriched||jsonb_build_array(item);
$new$);

SELECT pg_temp.r4456_patch('gridex_utilts_binding.stored_contract_v1(uuid,uuid,text)',
 '741c06ad69d76bf639390bbeb4f78507cccbf39c3f0869d54e4db2032c5154d1',
 $old$   RAISE EXCEPTION 'utilts_s01_area_identity_conflict' USING ERRCODE='P0U01'; END IF;
 ELSE
$old$, $new$   RAISE EXCEPTION 'utilts_s01_area_identity_conflict' USING ERRCODE='P0U01'; END IF;
 ELSIF v_source.message_code IN('S05','E31','S03') AND gridex_utilts_binding.settlement_area_identity_v1(v_tokens,p_transaction) IS NOT NULL THEN
  area_identity:=gridex_utilts_binding.settlement_area_identity_v1(v_tokens,p_transaction);
  PERFORM gridex_utilts_binding.require_s01_l359_basis_v1(p_company,p_source);
  IF v_source.customer_id IS NOT NULL OR v_source.site_id IS NOT NULL OR v_source.metering_point_id IS NOT NULL
   OR NOT coalesce(gridex_utilts_binding.settlement_area_item_matches_v1(v_tokens,v_series.raw_transaction),false)
   OR v_series.time_series_product IS DISTINCT FROM area_identity->'timeSeriesProduct'
   OR v_series.raw_transaction->'timeSeriesProduct' IS DISTINCT FROM area_identity->'timeSeriesProduct'
   OR v_series.metering_point_id IS NOT NULL OR v_series.external_metering_point_id IS NOT NULL
   OR v_series.grid_area_id IS DISTINCT FROM area_identity->>'gridAreaId'
   OR v_series.series_kind IS DISTINCT FROM 'aggregate' OR v_series.product_id IS DISTINCT FROM area_identity->>'productId'
   OR v_series.resolution IS DISTINCT FROM area_identity->>'resolutionValue' OR v_series.unit IS DISTINCT FROM area_identity->>'unit'
   OR v_series.period_start IS DISTINCT FROM (area_identity->>'periodStart')::timestamptz
   OR v_series.period_end IS DISTINCT FROM (area_identity->>'periodEnd')::timestamptz
   OR v_series.latest_update_date IS DISTINCT FROM (area_identity->>'latestUpdateDate')::timestamptz
   OR v_series.registration_date IS NOT NULL THEN
   RAISE EXCEPTION 'utilts_settlement_area_identity_conflict' USING ERRCODE='P0U01'; END IF;
 ELSE
$new$);

-- E16. Daily settlement (E31-T) is not sent to suppliers since 1 August 2017 (UTILTS 25.A-5,
-- page 20, note 8). That says what grid owners send, not that a receiver must stop it. The
-- owner wants it received. Only a message whose receiver role is the supplier and nothing
-- else passes. A balance responsible party and mixed roles give E16 or E33 as before.
SELECT pg_temp.r4456_patch('gridex_utilts_binding.settlement_recipient_review_v1(text,text)',
 '30ae80f16d8654ad27e58d62d2b1ae68d88816459f4be8aa25cc5278579df753',
 $old$right(app,2)='-T' AND roles && ARRAY['DDQ','DDK'] THEN$old$,
 $new$right(app,2)='-T' AND roles && ARRAY['DDQ','DDK']
     AND NOT (split_part(app,'-',2)='DDQ' AND array_remove(array_remove(roles,'MS'),'MR')=ARRAY['DDQ','DDQ']) THEN$new$);

-- M11, M12 and M13 are deadlines for monthly shares. The other received series never enter the queue.
SELECT pg_temp.r4456_patch('public.gridex_metering_series_candidates_v1(timestamptz,integer,uuid,uuid)',
 'ddeecd2f50fbe0db4c2615527b03def89d23f9ffcd7d902187d75cf123c42ec3',
 $old$WHERE (s.message_code IN ('S03', 'E31') OR$old$,
 $new$WHERE ((s.message_code IN ('S03', 'E31') AND gridex_utilts_binding.area_series_may_be_share_v1(s.product_id, s.message_code)) OR$new$);

-- Keys are unchanged; the ledger is inspected again after the replaced definition.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();

COMMIT;
