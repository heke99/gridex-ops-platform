-- R44.5.6 SV.05, SV.06 and R5.16. Received S05 and monthly E31 are series for a
-- grid area (LOC+239). They have no metering point and never reach a customer.
-- The database only knew that identity for S01 with product L359, so it stopped
-- every other area series and the whole message with it.
-- This adds the exact area identity for S05 with 5031 or M346Q, S05 with a series
-- in the company's agreement with the sender, and E31 with L917 or L918 to the supplier.
-- Every other series is stopped as before. A metering point in S05 or E31, which the
-- database accepted as proof of identity, now stops the message as well.
BEGIN;

-- The S05 series that the product list of 2026-09-28 (TSP20260928) names for a grid
-- area: product code, own process type and the identity in LIN. Codes without an
-- identity in LIN are left out. A series outside the list has no row here.
CREATE FUNCTION gridex_utilts_binding.s05_area_product_v1(p_series text)
RETURNS TABLE(product_code text, process_type text, product_line text)
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT v.code,v.process,v.line FROM (VALUES
  ('Z58+Z51+Z88+Z55+Z01','5031','A06','8716867000030'),('Z58+Z01+Z88+Z55+Z03','5032','A47','8716867000030'),
  ('Z58+Z02+Z88+Z55+Z03','5033','A47','8716867000030'),('Z61+Z87+Z04+Z58+Z05','L208',NULL,'8716867000030'),
  ('Z61+Z90+Z64+Z58+Z05','L209',NULL,'8716867000030'),('Z61+Z91+Z64+Z58+Z05','L210',NULL,'8716867000030'),
  ('Z04+U85+Z04+Z58+Z05','L354',NULL,'8716867000030'),('Z04+Z86+Z04+Z58+Z05','L355',NULL,'8716867000030'),
  ('Z04+U46+Z02+Z58+Z05','L359',NULL,'8716867000030'),('Z61+Z89+Z04+Z58+Z05','L363',NULL,'8716867000030'),
  ('Z04+X90+Z14+Z54+Z05','L420Q','A08','8716867000030'),('Z58+Z75+Z77+Z58+Z05','L427',NULL,'8716867000030'),
  ('Z04+U90+Z04+Z58+Z05','L479',NULL,'8716867000030'),('Z04+Z91+Z04+Z58+Z05','L480',NULL,'8716867000030'),
  ('Z61+Z90+Z09+Z58+Z05','L517',NULL,'8716867000030'),('Z61+Z91+Z09+Z58+Z05','L518',NULL,'8716867000030'),
  ('Z04+U90+Z04+Z54+Z05','L562Q','A08','8716867000030'),('Z04+U91+Z04+Z54+Z05','L563Q','A08','8716867000030'),
  ('Z03+Z92+Z14+Z55+Z05','L768','Z05','8716867000030'),('Z04+Z51+Z02+Z54+Z05','M346Q','A05','8716867000030'),
  ('Z03+Z45+Z15+Z55+Z01','S1027_5','A01','8716867000030'),('Z03+Z46+Z15+Z55+Z01','S1027_6','A40','8716867000030'),
  ('Z51+Z24+Z14+Z55+Z05','S195','A52','8716867000016'),('Z51+Z25+Z14+Z55+Z05','S196',NULL,'8716867000016'),
  ('Z51+Z31+Z14+Z55+Z05','S197','A52','8716867000016'),('Z57+Z59+Z60+Z54+Z03','S307','A52','7331507000051'),
  ('Z03+Z55+Z17+Z55+Z05','S337_1','Z05','8716867000030'),('Z03+Z76+Z17+Z55+Z05','S338_1','Z05','8716867000030'),
  ('Z03+Z51+X17+Z55+Z05','S342_2','Z05','8716867000030'),('Z54+Z57+X05+Z55+Z05','S427','A51','8716867000016'),
  ('Z54+Z58+X05+Z55+Z05','S428','A51','8716867000016'),('Z54+Z59+X05+Z55+Z05','S429','A51','8716867000016'),
  ('Z54+Z60+X05+Z55+Z05','S430','A51','8716867000016'),('Z51+Z07+Z14+Z55+Z05','S437','A52','8716867000016'),
  ('Z63+Z94+X05+Z55+Z05','S444','A47','8716867000016'),('Z63+Z95+X05+Z55+Z05','S445','A47','8716867000016'),
  ('Z63+Z96+X05+Z55+Z05','S446','A47','8716867000016'),('Z63+Z97+X05+Z55+Z05','S447','A47','8716867000016'),
  -- No identity in LIN in the list. The row says so, and the series is never stored.
  ('Z54+Z69+X17+Z55+Z05','S398','A51',NULL),('Z54+Z70+X17+Z55+Z05','S399','A51',NULL),
  ('Z51+Z88+X17+Z55+Z05','S402','A52',NULL),('Z51+Z89+X17+Z55+Z05','S403','A52',NULL)
 ) v(series,code,process,line) WHERE v.series=p_series
$$;

-- The exact area identity of one transaction in the received original, or NULL.
-- `agreement` holds the code and the five PIA codes when the series needs one.
CREATE FUNCTION gridex_utilts_binding.settlement_area_identity_v1(tokens jsonb, transaction_id text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE own_start integer; own_end integer; first_seq integer; first_ide integer; n integer; steps integer;
 envelope jsonb; own jsonb; header jsonb; a jsonb; x jsonb; code text; app text; area text; receivers text[];
 series text; line text; listed record; product jsonb; lod text; resolution jsonb; reason text; method text; step interval;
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
 IF code IS NULL OR code NOT IN('S05','E31') THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNB';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
 receivers:=ARRAY[nullif(btrim(a#>>'{0,elements,3,0}'),'')];
 app:=upper(btrim(coalesce(a#>>'{0,elements,7,0}','')));
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(envelope)t WHERE t->>'tag'='MKS';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["23"]'::jsonb
  OR a#>'{0,elements,2}' IS DISTINCT FROM jsonb_build_array(CASE code WHEN 'S05' THEN 'E03' ELSE 'E02' END,'','260') THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(envelope)t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='735';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["735","+0100","406"]'::jsonb THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(envelope)t WHERE t->>'tag'='NAD' AND t#>>'{elements,1,0}'='MR';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
 IF nullif(btrim(a#>>'{0,elements,2,0}'),'') IS NULL THEN RETURN NULL; END IF;
 receivers:=receivers||btrim(a#>>'{0,elements,2,0}');
 -- One area and nothing that names a point, a register or a reading time.
 IF EXISTS(SELECT FROM jsonb_array_elements(own)t WHERE (t->>'index')::integer>first_seq AND t->>'tag' IN('LOC','PIA','LIN','NAD'))
  OR EXISTS(SELECT FROM jsonb_array_elements(own)t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='597') THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='LOC';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["239"]'::jsonb
  OR jsonb_array_length(a#>'{0,elements,2}') IS DISTINCT FROM 3 OR a#>>'{0,elements,2,1}' IS DISTINCT FROM 'SVK' OR a#>>'{0,elements,2,2}' IS DISTINCT FROM '260' THEN RETURN NULL; END IF;
 area:=a#>>'{0,elements,2,0}';
 IF area IS NULL OR area !~ '^[A-Z0-9]{1,3}$' THEN RETURN NULL; END IF;
 -- Product: the five codes of PIA in their fixed positions, together with LIN.
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='PIA';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR jsonb_array_length(a#>'{0,elements}') IS DISTINCT FROM 7 OR a#>'{0,elements,1}' IS DISTINCT FROM '["1"]'::jsonb THEN RETURN NULL; END IF;
 product:='{}';
 FOR x,n IN SELECT e.value,e.nr FROM jsonb_array_elements(a#>'{0,elements}') WITH ORDINALITY e(value,nr) WHERE e.nr>2 ORDER BY e.nr LOOP
  IF coalesce(x->>0,'') !~ '^[A-Z0-9]{1,3}$' OR x IS DISTINCT FROM jsonb_build_array(x->>0,(ARRAY['PC','PT','OT','LOD','BAP'])[n-2],'SVK','260') THEN RETURN NULL; END IF;
  product:=product||jsonb_build_object(x->>1,x->>0);
  series:=concat_ws('+',series,x->>0);
 END LOOP;
 SELECT * INTO listed FROM gridex_utilts_binding.s05_area_product_v1(series);
 IF code='E31' THEN
  -- L917, the final monthly shares per area, balance responsible party and supplier,
  -- and L918, the final monthly losses per area and supplier. L917 can carry its own
  -- number of points after the value. Nothing else is described there.
  IF app<>'23-DDQ-E31-S' OR series NOT IN('Z04+U85+Z06+Z58+Z04','Z04+Z86+Z05+Z58+Z04') THEN RETURN NULL; END IF;
  line:='8716867000030';
 ELSE
  IF app<>'23-DDQ-S05-S' AND (listed.process_type IS NULL OR app<>'23-DDQ-S05-'||listed.process_type) THEN RETURN NULL; END IF;
  line:=CASE WHEN listed.product_code IS NULL THEN '8716867000030' ELSE listed.product_line END;
  IF listed.product_code IS NULL OR listed.product_code NOT IN('5031','M346Q') THEN
   agreement:=jsonb_build_object('code',coalesce(listed.product_code,series)); END IF;
 END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(own)t LEFT JOIN jsonb_array_elements(own)o
   ON (o->>'index')::integer=(t->>'index')::integer+CASE t->>'tag' WHEN 'CCI' THEN 1 ELSE -1 END
  WHERE (t->>'index')::integer>first_seq AND t->>'tag' IN('CCI','CAV')
   AND NOT coalesce(code='E31' AND series='Z04+U85+Z06+Z58+Z04' AND o->>'tag'=CASE t->>'tag' WHEN 'CCI' THEN 'CAV' ELSE 'CCI' END
    AND (CASE t->>'tag' WHEN 'CCI' THEN t ELSE o END)#>'{elements,3}'='["Z01","SVK","260"]'::jsonb,false)) THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='LIN';
 IF line IS NULL OR jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,3}' IS DISTINCT FROM jsonb_build_array(line,'','','9') THEN RETURN NULL; END IF;
 -- Resolution, reason and settlement method follow the level of detail in the list.
 lod:=product->>'LOD';
 IF lod='Z58' THEN resolution:='["354","1","802"]';reason:='E43';method:='E01';
 ELSIF lod='Z54' THEN resolution:='["354","15","806"]';reason:='E44';method:='E02';step:=interval '15 minutes';
 ELSIF lod='Z55' THEN resolution:='["354","60","806"]';reason:='E44';method:='E02';step:=interval '1 hour';
 ELSE RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='354';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM resolution THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(header)t WHERE t->>'tag'='STS';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["7"]'::jsonb OR a#>'{0,elements,3}' IS DISTINCT FROM jsonb_build_array(reason,'','260') THEN RETURN NULL; END IF;
 SELECT jsonb_agg(t) INTO a FROM jsonb_array_elements(own)t WHERE t->>'tag'='MEA';
 IF jsonb_array_length(a) IS DISTINCT FROM 1 OR a#>'{0,elements,1}' IS DISTINCT FROM '["AAZ"]'::jsonb OR a#>'{0,elements,3}' IS DISTINCT FROM '["KWH"]'::jsonb
  OR (a#>>'{0,index}')::integer>first_seq THEN RETURN NULL; END IF;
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
  WHERE s.nr IS NOT NULL AND CASE WHEN series='Z58+Z51+Z88+Z55+Z01' THEN s.t->>'tag'='PRI'
   WHEN agreement IS NULL THEN s.t->>'tag'='QTY' AND s.t#>>'{elements,1,0}'='136'
   ELSE s.t->>'tag'='PRI' OR s.t->>'tag'='MOA' OR (s.t->>'tag'='QTY' AND s.t#>>'{elements,1,0}'='136') END
  GROUP BY s.nr HAVING agreement IS NOT NULL OR count(*)=1) v;
 IF n<>steps THEN RETURN NULL; END IF;
 -- Named parties are a part of the series. The supplier in E31 is the receiver,
 -- in the interchange or in the message.
 FOR x IN SELECT t FROM jsonb_array_elements(header)t WHERE t->>'tag'='NAD' LOOP
  IF x#>>'{elements,1,0}' IS NULL OR parties ? (x#>>'{elements,1,0}') OR coalesce(x#>>'{elements,2,0}','') !~ '^[A-Z0-9]{1,17}$'
   OR x#>'{elements,2}' IS DISTINCT FROM jsonb_build_array(x#>>'{elements,2,0}','SVK','260') THEN RETURN NULL; END IF;
  parties:=parties||jsonb_build_object(x#>>'{elements,1,0}',x#>>'{elements,2,0}');
 END LOOP;
 IF code='E31' AND ((parties ? 'DDK') IS DISTINCT FROM (series='Z04+U85+Z06+Z58+Z04') OR parties-'DDK'-'DDQ'<>'{}'::jsonb
  OR (parties->>'DDQ'=ANY(receivers)) IS NOT TRUE) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('gridAreaId',area,'timeSeriesProduct',product,'periodStart',start_time,'periodEnd',end_time,'latestUpdateDate',latest_time,
  'resolutionValue',resolution->>1,'resolutionFormat',resolution->>2,'reason',reason,'productLine',line,'agreement',agreement,
  -- LIN is the same for many products. PIA and the parties keep them apart as versions.
  'productId',line||':'||series||coalesce((SELECT string_agg('|'||e.key||':'||e.value,'' ORDER BY e.key) FROM jsonb_each_text(parties)e),''));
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
  OR item->>'gridAreaId' IS DISTINCT FROM identity->>'gridAreaId'
  OR item->'meteringPointId' IS DISTINCT FROM 'null'::jsonb OR item->'externalMeteringPointId' IS DISTINCT FROM 'null'::jsonb
  OR (item ? 'timeSeriesProduct' AND item->'timeSeriesProduct' IS DISTINCT FROM identity->'timeSeriesProduct')
  OR (item ? 'actorContext' AND item->'actorContext' IS DISTINCT FROM '{}'::jsonb)
  OR (item->>'periodStart')::timestamptz IS DISTINCT FROM (identity->>'periodStart')::timestamptz
  OR (item->>'periodEnd')::timestamptz IS DISTINCT FROM (identity->>'periodEnd')::timestamptz
  OR (item->>'latestUpdateDate')::timestamptz IS DISTINCT FROM (identity->>'latestUpdateDate')::timestamptz
  OR item->>'registrationDate' IS NOT NULL OR item->>'resolution' IS DISTINCT FROM identity->>'resolutionValue'
  OR item->>'unit' IS DISTINCT FROM 'KWH' OR item->>'reasonForTransaction' IS DISTINCT FROM identity->>'reason'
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

-- SV.05. The company's own agreement with the sender, valid when the message came,
-- names the product code or, outside the product list, the five PIA codes.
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

REVOKE ALL ON FUNCTION gridex_utilts_binding.s05_area_product_v1(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.settlement_area_identity_v1(jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.settlement_area_item_matches_v1(jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_utilts_binding.s05_product_agreed_v1(public.ediel_messages,text) FROM PUBLIC, anon, authenticated, service_role;

-- Only these two texts change in the two owners. Everything else in them stays.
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
$old$, $new$  -- S05 and E31 for a grid area. The stored series names its product and parties.
  IF p_message_code IN('S05','E31') AND item->>'disposition'='accepted' THEN
   area_identity:=gridex_utilts_binding.settlement_area_identity_v1(tokens,item->>'transactionId');
   IF area_identity IS NOT NULL THEN
    PERFORM gridex_utilts_binding.require_s01_l359_basis_v1(p_company_id,p_source_message_id);
    IF source.customer_id IS NOT NULL OR source.site_id IS NOT NULL OR source.metering_point_id IS NOT NULL
     OR NOT coalesce(gridex_utilts_binding.settlement_area_item_matches_v1(tokens,item),false) THEN
     RAISE EXCEPTION 'utilts_settlement_area_identity_conflict' USING ERRCODE='P0U01'; END IF;
    -- An answer that is already saved does not depend on later changes of the agreement.
    IF area_identity->'agreement'<>'null'::jsonb AND NOT EXISTS(SELECT FROM public.ediel_ack_transaction_results a
      WHERE a.company_id=p_company_id AND a.environment=p_environment AND a.source_message_id=p_source_message_id
       AND a.source_transaction_id=item->>'transactionId' AND a.disposition='accepted' AND a.persistence_status='persisted')
     AND NOT coalesce(gridex_utilts_binding.s05_product_agreed_v1(source,area_identity#>>'{agreement,code}'),false) THEN
     RAISE EXCEPTION 'utilts_settlement_area_agreement_missing' USING ERRCODE='P0U01'; END IF;
    item:=item||jsonb_build_object('productId',area_identity->'productId','timeSeriesProduct',area_identity->'timeSeriesProduct');
   -- A metering point is never a reason to accept S05 or E31. Only an answer that is already saved can be run again.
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
 ELSIF v_source.message_code IN('S05','E31') AND gridex_utilts_binding.settlement_area_identity_v1(v_tokens,p_transaction) IS NOT NULL THEN
  area_identity:=gridex_utilts_binding.settlement_area_identity_v1(v_tokens,p_transaction);
  PERFORM gridex_utilts_binding.require_s01_l359_basis_v1(p_company,p_source);
  IF v_source.customer_id IS NOT NULL OR v_source.site_id IS NOT NULL OR v_source.metering_point_id IS NOT NULL
   OR NOT coalesce(gridex_utilts_binding.settlement_area_item_matches_v1(v_tokens,v_series.raw_transaction),false)
   OR v_series.time_series_product IS DISTINCT FROM area_identity->'timeSeriesProduct'
   OR v_series.raw_transaction->'timeSeriesProduct' IS DISTINCT FROM area_identity->'timeSeriesProduct'
   OR v_series.metering_point_id IS NOT NULL OR v_series.external_metering_point_id IS NOT NULL
   OR v_series.grid_area_id IS DISTINCT FROM area_identity->>'gridAreaId'
   OR v_series.series_kind IS DISTINCT FROM 'aggregate' OR v_series.product_id IS DISTINCT FROM area_identity->>'productId'
   OR v_series.resolution IS DISTINCT FROM area_identity->>'resolutionValue' OR v_series.unit IS DISTINCT FROM 'KWH'
   OR v_series.period_start IS DISTINCT FROM (area_identity->>'periodStart')::timestamptz
   OR v_series.period_end IS DISTINCT FROM (area_identity->>'periodEnd')::timestamptz
   OR v_series.latest_update_date IS DISTINCT FROM (area_identity->>'latestUpdateDate')::timestamptz
   OR v_series.registration_date IS NOT NULL THEN
   RAISE EXCEPTION 'utilts_settlement_area_identity_conflict' USING ERRCODE='P0U01'; END IF;
 ELSE
$new$);

COMMIT;
