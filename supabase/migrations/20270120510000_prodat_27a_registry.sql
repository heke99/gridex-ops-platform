-- r4456: 4.2b. Ett nytt underlag får eget versionsbevis. Äldre rader ingår i
-- redan signerade underlag, även deras öppna slutdatum och ändringstid.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $register$
DECLARE
 pack uuid;
 first_day CONSTANT timestamptz := TIMESTAMP '2027-04-01' AT TIME ZONE 'Europe/Stockholm';
 versions CONSTANT jsonb := gridex_ediel_rules.param('PRODAT-VERSION-SAND','versioner',first_day);
 association_code CONSTANT text := versions->>0;
 source_digest CONSTANT text := 'ef2e066f307bce0ece2190cade990ea19bacb2f58b56f0cf8071edceebd4376e';
BEGIN
 IF gridex_ediel_rules.param('PRODAT-VERSION-SAND','anvisning',first_day) IS DISTINCT FROM '"27-A"'::jsonb
    OR gridex_ediel_rules.param('PRODAT-VERSION-SAND','revision',first_day) IS DISTINCT FROM '1'::jsonb
    OR versions IS DISTINCT FROM jsonb_build_array(association_code)
    OR association_code IS NULL OR association_code ~ '[[:space:][:cntrl:]]' OR association_code='' THEN
  RAISE EXCEPTION 'prodat_27a_edition_invalid';
 END IF;
 IF EXISTS (SELECT FROM public.ediel_rule_packs WHERE market='electricity' AND family='PRODAT'
   AND guide_version='27.A' AND guide_revision='1') THEN
  RAISE EXCEPTION 'prodat_27a_registry_already_present';
 END IF;
 INSERT INTO public.ediel_rule_packs(market,family,guide_version,guide_revision,unh_association_code,
  valid_from,status,source_document,source_hash,field_matrix_version,metadata)
 VALUES ('electricity','PRODAT','27.A','1',association_code,'2027-04-01','active','PRODAT 27.A revision 1',
  source_digest,'27A-r1','{"sourceId":"P27","market":"Sweden"}')
 RETURNING id INTO pack;
 INSERT INTO public.ediel_rule_pack_sources(rule_pack_id,source_type,priority,title,revision,valid_from,source_hash,metadata)
 VALUES(pack,'technical_guide',3,'PRODAT 27.A revision 1','1','2027-04-01',source_digest,
  '{"sourceId":"P27","family":"PRODAT","guideVersion":"27.A"}');

 -- H för start, svar och avslut är endast bärare för det bilaterala
 -- förfarandet. Ingen avtalsrad, granskning eller aktivering görs här.
 WITH profiles(code,subtype,direction,reason,process,event,kind) AS (VALUES
  ('Z03','H','outbound','Z25','bilateral_supply_start_h','bilateral_supply_start_h_requested','normal_start_h'),
  ('Z04','H','inbound','Z25','bilateral_supply_start_h_response','bilateral_supply_start_h_confirmed','normal_start_h'),
  ('Z05','H','inbound','Z25','bilateral_supply_end_h','bilateral_supply_end_h_notified','own_end_h'),
  ('Z08','H','outbound','Z25','supplier_termination','supplier_termination_requested',NULL),
  ('Z05','L','inbound','Z22','supply_termination','supply_termination_notified',NULL),
  ('Z08','LK','outbound','Z23','bilateral_closure_request_lk','bilateral_closure_lk_requested','closure_request_lk'),
  ('Z05','LK','inbound','Z23','supply_termination','supply_termination_notified',NULL)
 )
 INSERT INTO public.ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile)
 SELECT pack,code,subtype,direction,process,'PRODAT:'||code||':'||subtype||':27.A:r1',
  jsonb_build_object('family','PRODAT','messageCode',code,'transactionSubtype',subtype,
   'guideVersion','27.A','guideRevision','1','source','canonical-db-rule-pack','canonicalDirection',direction,
   'senderRole',CASE direction WHEN 'outbound' THEN 'supplier' ELSE 'grid_owner' END,
   'receiverRole',CASE direction WHEN 'outbound' THEN 'grid_owner' ELSE 'supplier' END,
   'businessProcess',process,'businessEvent',event,'reasonForTransaction',reason)
  || CASE WHEN kind IS NOT NULL THEN jsonb_build_object('bilateralCarrierOnly',true,'bilateralKind',kind)
     ELSE '{}'::jsonb END
 FROM profiles;

 -- Begränsa befintligt motorstöd till samma riktning. Avsaknad av verifierat
 -- stöd, avstängda profiler och spärrade funktioner ger ingen ny behörighet.
 INSERT INTO public.ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,
  parser_ready,builder_ready,validator_ready,ack_ready,state_machine_ready,route_required,certificate_required,verification)
 SELECT pack,n.message_code,n.transaction_subtype,n.direction,c.parser_ready,n.direction='outbound' AND c.builder_ready,
  c.validator_ready,c.ack_ready,c.state_machine_ready,c.route_required,c.certificate_required,
  jsonb_build_object('source','canonical-prodat-profile-registry','previousCapabilityId',c.id,'sourceId','P27')
 FROM public.ediel_message_profiles n
 JOIN public.ediel_message_profiles o ON o.profile_key='PRODAT:'||n.message_code||':'||n.transaction_subtype||':26.A:r3'
  AND o.message_code=n.message_code AND o.transaction_subtype=n.transaction_subtype AND o.direction=n.direction AND o.is_enabled
 JOIN public.ediel_rule_packs r ON r.id=o.rule_pack_id AND r.family='PRODAT' AND r.market='electricity'
  AND r.guide_version='26.A' AND r.guide_revision='3' AND r.status='active'
 JOIN public.ediel_runtime_capabilities c ON c.rule_pack_id=r.id AND c.message_code=o.message_code
  AND c.transaction_subtype=o.transaction_subtype AND c.direction IN(n.direction,'both')
 WHERE n.rule_pack_id=pack;

 -- Endast dessa profiler. Beslut om en positiv APERAK tas i kvittenskedjan.
 INSERT INTO public.ediel_ack_rules(rule_pack_id,inbound_family,message_code,transaction_subtype,
  syntax_response,application_response,business_response,deadline_minutes,policy)
 SELECT pack,'PRODAT',message_code,transaction_subtype,'CONTRL','APERAK',CASE WHEN message_code='Z03' THEN 'PRODAT' END,30,
  '{"no_ack_loop":true,"source":"canonical-rule-pack"}'
 FROM public.ediel_message_profiles WHERE rule_pack_id=pack;

 -- Versions- och objektsfält för registrerade profiler. Ange bara styrkta krav
 -- på de ingående fälten. Villkor för grupper prövas i ordinarie validering.
 WITH shared_fields(number,key,label,path) AS (VALUES
  ('312','association_assigned_code','Version','UNH/S009/0057'),
  ('202','message_code','Meddelande','BGM/C002/1001'),
  ('203','message_id','Meddelande-id','BGM/1004'),
  ('313','ack_request','Kvittensval','BGM/4343'),
  ('206','timezone','Tidszon','DTM+ZZZ'),
  ('207','sender_ediel_id','Avsändare','SG4/NAD+FR'),
  ('208','receiver_ediel_id','Mottagare','SG4/NAD+DO'),
  ('205','document_date','Datum','DTM+137'),
  ('314','sequence_number','Radnummer','SG8/LIN'),
  ('209','line_item','Anläggnings-id','SG8/LIN'),
  ('223','reason_for_transaction','Transaktionsorsak','SG8/SG14/CCI/CAV'),
  ('260','net_area','Nätområde','SG8/SG16/RFF+Z05'),
  ('227','customer_id','Kundidentitet','SG8/SG17/NAD+UD/C082/3039'),
  ('228','customer_name','Kundnamn','SG8/SG17/NAD+UD/C080/3036'),
  ('231','customer_postcode','Kundens postnummer','SG8/SG17/NAD+UD/3251'),
  ('232','customer_town','Kundens postort','SG8/SG17/NAD+UD/3164'),
  ('316','customer_country','Kundens land','SG8/SG17/NAD+UD/3207'),
  ('262','brp','Balansansvarig','SG8/SG17/NAD+Z02/C082/3039'),
  ('233','site_id','Anläggningsidentitet','SG8/SG17/NAD+IT/C082/3039'),
  ('234','site_address','Anläggningsadress','SG8/SG17/NAD+IT/C059/3042'),
  ('226','line_reference','Ärende','SG8/SG16/RFF+LI')
 ), fields(number,key,label,path,codes) AS (
  SELECT f.*,NULL::text[] FROM shared_fields f
  UNION ALL VALUES
   ('210','contract_start_date','Startdag','SG8/DTM+92',ARRAY['Z03','Z04']),
   ('211','contract_stop_date','Slutdag','SG8/DTM+93',ARRAY['Z05','Z08']),
   ('217','metering_method','Mätmetod','SG8/SG14/CCI++Z04/CAV',ARRAY['Z03','Z04']),
   ('261','agreement_reference','Avtalsreferens','SG8/SG16/RFF+ANJ',ARRAY['Z03']),
   ('508','duration','Periodlängd','SG8/DTM+354',ARRAY['Z04']),
   ('213','annual_energy','Beräknad årsenergi','SG8/SG12/QTY+31',ARRAY['Z04']),
   ('306','installation_status','Anläggningsstatus','SG8/SG14/CCI++Z07/CAV',ARRAY['Z04']),
   ('222','report_frequency','Rapporteringsfrekvens','SG8/SG14/CCI++Z12/CAV',ARRAY['Z04']),
   ('254','settlement_method','Avräkningsmetod','SG8/SG14/CCI++Z15/CAV',ARRAY['Z04']),
   ('242','product_code','Produkt','SG8/SG14/CCI++Z14/CAV',ARRAY['Z04']),
   ('224','meter_number','Mätarnummer','SG8/SG16/RFF+MG',ARRAY['Z04'])
 )
 INSERT INTO public.ediel_field_rules(rule_key,message_family,message_code,subtype,direction,version,
  field_number,field_code,field_key,field_label,segment_path,requirement,allowed_values,valid_from,source_document)
 SELECT concat_ws('_','prodat_27a',lower(p.message_code),lower(p.transaction_subtype),f.number),
  'PRODAT',p.message_code,p.transaction_subtype,p.direction,'27A',f.number,f.number,f.key,f.label,f.path,
  CASE WHEN p.message_code IN ('Z03','Z08') AND f.number IN ('233','234') THEN 'D' ELSE 'R' END,
  CASE f.number WHEN '312' THEN ARRAY[association_code] WHEN '202' THEN ARRAY[p.message_code]
   WHEN '223' THEN ARRAY[p.profile->>'reasonForTransaction'] ELSE '{}'::text[] END,
  '2027-04-01','PRODAT 27.A revision 1'
 FROM public.ediel_message_profiles p JOIN fields f ON f.codes IS NULL OR p.message_code=ANY(f.codes)
 WHERE p.rule_pack_id=pack;
END $register$;

-- Välj utgåva utan att skriva om föregångaren. Ordinarie uppslag tar
-- affärsdagen, inklusive sista dagen i mars för äldre inkommande original.
-- Giltighetskontrollen av ett redan valt original tillåter två mottagningsveckor.
DO $bind$
DECLARE
 change record;
 routine record;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ('public.resolve_canonical_ediel_rule_pack(text,text,text,text,text,date)'::regprocedure,
   $old$and p_business_date >= rp.valid_from$old$,
   $new$and not (rp.family='PRODAT' and rp.guide_version='26.A' and p_business_date>=date '2027-04-01')
    and p_business_date >= rp.valid_from$new$,2),
  ('gridex_ediel_source_rules.pack_effective_v1(uuid,text,date)'::regprocedure,
   $old$WHERE r.id=p_pack_id AND NOT$old$,
   $new$WHERE r.id=p_pack_id
   AND NOT (r.family='PRODAT' AND r.guide_version='26.A' AND p_date>=DATE '2027-04-01'
    AND NOT (p_direction='inbound' AND p_date<=DATE '2027-04-14'))
   AND NOT$new$,1),
  ('gridex_supply_rescission.scope_v1(uuid,jsonb)'::regprocedure,
   $old$f.message_family='PRODAT' AND coalesce(f.is_active,true) AND coalesce(f.enabled,true)$old$,
   $new$f.message_family='PRODAT' AND coalesce(f.is_active,true) AND coalesce(f.enabled,true)
   AND (coalesce(f.version,'')='27A' AND f.valid_from IS NOT DISTINCT FROM DATE '2027-04-01'
    AND starts_with(coalesce(f.rule_key,''),'prodat_27a_'))=(pack.guide_version='27.A')$new$,1)
 ) AS edits(target,needle,replacement,occurrences)
 LOOP
  SELECT p.oid,p.prosrc,pg_get_functiondef(p.oid) definition,to_jsonb(p)-'prosrc' metadata
   INTO STRICT routine FROM pg_proc p WHERE p.oid=change.target;
  IF length(routine.prosrc)-length(replace(routine.prosrc,change.needle,''))<>length(change.needle)*change.occurrences THEN
   RAISE EXCEPTION 'prodat_27a_predecessor_mismatch:%',change.target;
  END IF;
  EXECUTE replace(routine.definition,routine.prosrc,replace(routine.prosrc,change.needle,change.replacement));
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=routine.oid) IS DISTINCT FROM routine.metadata THEN
   RAISE EXCEPTION 'prodat_27a_function_metadata_changed:%',change.target;
  END IF;
 END LOOP;
END $bind$;
COMMIT;
