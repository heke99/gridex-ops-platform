-- r4456: F2, TERM02.08. Endast i en lokal testdatabas med tomma mättabeller.
-- Tre syntetiska bolag med samma externa nummer och transaktionsreferens.
-- Huvudmånadens 31 dygn har samma timindelning som invoice-chain-native.
BEGIN;
SET LOCAL timezone='UTC';
CREATE TEMP TABLE term_days AS
WITH periods AS (
 SELECT d, d AT TIME ZONE 'Europe/Stockholm' AS utc_start, (d+interval '1 day') AT TIME ZONE 'Europe/Stockholm' AS utc_end,
   d+interval '12 hours'-((d+interval '12 hours') AT TIME ZONE 'Europe/Stockholm' AT TIME ZONE 'UTC') AS utc_offset,
   'OWN'||to_char(d,'YYYYMMDD') AS tx
 FROM generate_series(timestamp '2026-10-01',timestamp '2026-10-31',interval '1 day') d
), days AS (
 SELECT *, (extract(epoch from utc_end-utc_start)/3600)::integer AS n,utc_start+utc_offset AS m_start,utc_end+utc_offset AS m_end FROM periods
)
SELECT *,format($wire$UNA:+.? 'UNB+UNOC:3+91100:ZZ+21660:ZZ+261101:0600+I++23-DDQ-E66-T++++1'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+D+9+AB'DTM+137:202611010600:203'DTM+735:?+%s:406'MKS+23+E02::260'NAD+MS+91100:SVK:260'NAD+MR+21660:SVK:260'NAD+DDQ'IDE+24+%s'LOC+172+735999260731000007::9'LOC+239+TES:SVK:260'LIN+++8716867000030:::9'DTM+324:%s%s:719'DTM+597:%s:203'DTM+354:1:805'STS+7++E88::260'MEA+AAZ++KWH'CCI+++E12::260'CAV+E17::260'%sUNT+%s+1'UNZ+1+I'$wire$,
 to_char(utc_offset,'HH24MI'),tx,to_char(m_start,'YYYYMMDDHH24MI'),to_char(m_end,'YYYYMMDDHH24MI'),to_char(m_end,'YYYYMMDDHH24MI'),
 (SELECT string_agg(format($wire$SEQ++%s'QTY+136:0'DTM+597:%s:203'STS+7++21::260'$wire$,i+1,to_char(m_start+i*interval '1 hour','YYYYMMDDHH24MI')),'' ORDER BY i)
  FROM generate_series(0,n-1) i),20+n*4) AS raw
FROM days;
ALTER TABLE term_days ADD COLUMN tokens jsonb;
UPDATE term_days SET tokens=gridex_utilts_binding.wire_tokens_v1(raw);
CREATE TEMP TABLE term_party AS
 SELECT party,gen_random_uuid() AS company,gen_random_uuid() AS customer,gen_random_uuid() AS point
 FROM generate_series(1,3) party;
CREATE TEMP TABLE term_sources AS
SELECT d.*,p.*, gen_random_uuid() AS source,gen_random_uuid() AS series,gen_random_uuid() AS request
FROM term_days d CROSS JOIN term_party p
WHERE p.party=1 OR d.n=25;
CREATE TEMP TABLE term_bound AS
WITH details AS (
 SELECT s.*,jsonb_build_object('capability','write','reason',null,'customerId',customer,'meteringPointId',point,
   'siteId',null,'customerSiteId',null,'gridOwnerId',null,'sourceRequestId',request) AS attribution, entries.*
 FROM term_sources s
 CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('ordinal',i,'sourceOrdinal',i,'quantity','0',
    'periodStart',to_char(utc_start+i*interval '1 hour','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'periodEnd',to_char(utc_start+(i+1)*interval '1 hour','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'readAt',to_char(utc_start+(i+1)*interval '1 hour','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'resolution','hour','unit','kWh','quality',null,'readingType','consumption','direction','consumption',
    'registerCode',null,'productCode','8716867000030','sourceLineReference',i::text,'externalPoint','735999260731000007','gridArea','TES')
    ORDER BY i) AS observations,jsonb_agg(i ORDER BY i) AS ordinals,
    jsonb_agg(jsonb_build_object('qualifier','136','value','0') ORDER BY i) AS quantities
  FROM generate_series(0,s.n-1) i
 ) entries
), contracts AS (
 SELECT *,jsonb_build_object(
   'version',2,'projectionVersion','utilts-consumption-v2','attributionVersion','tenant-match-v1','companyId',company,
   'environment','test','messageCode','E66','transactionId',tx,'seriesKind','actual','profileKey',null,'profileVersion',null,'rulePackHash',null,
   'guideRevision','fixture','sourceType','ediel_utilts','interpretation',jsonb_build_object('localPeriodStart',to_char(m_start,'YYYYMMDDHH24MI'),
      'localPeriodEnd',to_char(m_end,'YYYYMMDDHH24MI'),'localRegistration',null,'resolutionValue','1','resolutionFormat','805',
      'timezoneRaw','+'||to_char(utc_offset,'HH24MI'),'timezoneFormat','406','offsetMinutes',extract(epoch from utc_offset)/60,
      'timestampPolicy','explicit-offset-v1'),'observations',observations,'metering',attribution,'billing',attribution||jsonb_build_object(
      'requestScope','billing_underlay','periodStart',observations#>>'{0,periodStart}','periodEnd',observations#>>'{-1,periodEnd}',
      'month',10,'year',2026,'status','received','sourceSystem','ediel_utilts','currency','SEK'),'billingContributionOrdinals',ordinals) AS contract
 FROM details
)
SELECT *,jsonb_build_object('transactionId',tx,'unit','KWH','quantities',quantities,'disposition','accepted','consumptionContract',contract) AS item
FROM contracts;
-- Bara fixturraderna. Inga ändringar av funktionerna som prövas.
SET LOCAL session_replication_role=replica;
INSERT INTO public.ediel_messages(id,company_id,customer_id,metering_point_id,environment,direction,message_family,message_code,status,raw_payload,message_received_at,
 sender_ediel_id,receiver_ediel_id,application_reference,interchange_reference)
 SELECT source,company,customer,point,'test','inbound','UTILTS','E66','received',raw,utc_end+interval '6 hours','91100','21660','23-DDQ-E66-T',tx
 FROM term_bound;
INSERT INTO gridex_ediel_source_rules.receipts(source_message_id,company_id,environment,direction,payload_sha256,evidence)
 SELECT source,company,'test','inbound',encode(sha256(convert_to(raw,'UTF8')),'hex'),'{}' FROM term_bound;
INSERT INTO public.meter_reading_series(id,company_id,dedupe_key,raw_transaction,immutable_hash,source_ediel_message_id,source_transaction_reference)
 SELECT series,company,company::text||tx,item,encode(sha256(convert_to(item::text,'UTF8')),'hex'),source,tx FROM term_bound;
INSERT INTO public.ediel_ack_transaction_results(company_id,environment,source_message_id,source_transaction_id,syntax_result,guide_validation_result,
 processability_result,disposition,planned_response_type,persistence_status,persisted_series_id)
 SELECT company,'test',source,tx,'positive','positive','positive','accepted','positive_aperak','persisted',series FROM term_bound;
INSERT INTO gridex_utilts_binding.receipts(source_message_id,company_id,environment,message_code,raw_hash,source_context,membership,contract_version)
 SELECT source,company,'test','E66',encode(sha256(convert_to(raw,'UTF8')),'hex'),gridex_utilts_binding.source_context_v1(m),jsonb_build_array(tx),2
 FROM term_bound b JOIN public.ediel_messages m ON m.id=b.source AND m.company_id=b.company;
INSERT INTO gridex_utilts_binding.contracts
 SELECT series,company,'test',source,tx,2,contract,encode(sha256(convert_to(contract::text,'UTF8')),'hex') FROM term_bound;
INSERT INTO public.metering_values(company_id,customer_id,metering_point_id,source_ediel_message_id,source_transaction_reference,
 value_kwh,unit,direction,product_code,period_start,period_end,read_at,source_system,raw_payload)
 SELECT company,customer,point,source,tx,0,'kWh','consumption','8716867000030',(o->>'periodStart')::timestamptz,(o->>'periodEnd')::timestamptz,
 (o->>'readAt')::timestamptz,'ediel_utilts',jsonb_build_object('consumptionContract',contract,'sourceOrdinal',o->'sourceOrdinal','edielMessageId',source)
 FROM term_bound CROSS JOIN LATERAL jsonb_array_elements(observations) o;
INSERT INTO public.normalized_metering_values(company_id,customer_id,metering_point_id,source_message_id,source_transaction_reference,source_metering_value_id,
  quantity_kwh,unit,direction,product_code,period_start,period_end,source_type,raw_payload)
 SELECT company_id,customer_id,metering_point_id,source_ediel_message_id,source_transaction_reference,id,value_kwh,unit,direction,product_code,
 period_start,period_end,source_system,raw_payload FROM public.metering_values JOIN term_party ON company_id=company;
SET LOCAL session_replication_role=origin;
CREATE TEMP TABLE term_args AS SELECT party,company, array_agg(id ORDER BY period_start) ids
 FROM term_party JOIN public.normalized_metering_values ON company_id=company GROUP BY company,party;
GRANT SELECT ON term_args TO service_role;
COMMIT;
