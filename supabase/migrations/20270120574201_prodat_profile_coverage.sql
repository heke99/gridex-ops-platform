-- r4456: 4.2b, J10, J11, V03, AV05
-- Field order and presence are projections of canonicalProdat26AFieldRules
-- for 2027-04-01, checked per variant in the coverage test. X is excluded.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';
CREATE TEMP TABLE p27_fields (pos int PRIMARY KEY, number text UNIQUE, field_key text, path text) ON COMMIT DROP;
INSERT INTO p27_fields VALUES
 (1,'311','application_reference','UNB/S005/0026'),
 (2,'312','association_assigned_code','UNH/S009/0057'),
 (3,'202','message_code','BGM/C002/1001'),
 (4,'203','message_id','BGM/1004'),
 (5,'204','message_function','BGM/1225'),
 (6,'313','request_for_acknowledgement','BGM/4343'),
 (7,'205','document_date','DTM+137'),
 (8,'206','timezone','DTM+ZZZ'),
 (9,'301','free_text_header','FTX'),
 (10,'207','sender_ediel_id','NAD+FR/C082/3039 + NAD+FR/3207'),
 (11,'315','sender_organisation_no','RFF+XA'),
 (12,'208','receiver_ediel_id','NAD+DO/C082/3039 + NAD+DO/3207'),
 (13,'314','sequence_number','LIN'),
 (14,'209','line_item','LIN'),
 (15,'258','sub_line_number','LIN'),
 (16,'210','contract_start_date','DTM+92'),
 (17,'211','contract_stop_date','DTM+93'),
 (18,'302','report_start_date','DTM+90'),
 (19,'321','report_end_date','DTM+91'),
 (20,'216','validity_start_date','DTM+157'),
 (21,'212','first_meter_reading_date','DTM+51'),
 (22,'249','date_of_birth','DTM+329'),
 (23,'508','observation_length','DTM+354'),
 (24,'326','permission_creation_timestamp','DTM+693'),
 (25,'327','processing_end_timestamp','DTM+164'),
 (26,'303','free_text_item_level','FTX'),
 (27,'213','estimated_annual_volume','QTY+31'),
 (28,'214','constant','CCI++Z02/CAV'),
 (29,'215','old_constant','CCI++Z03/CAV'),
 (30,'217','measure_method','CCI++Z04/CAV'),
 (31,'218','number_of_digits','CCI++Z05/CAV'),
 (32,'219','old_number_of_digits','CCI++Z06/CAV'),
 (33,'306','installation_status','CCI++Z07/CAV'),
 (34,'307','tariff_code','CCI++Z08/CAV'),
 (35,'220','priority','CCI++Z09/CAV'),
 (36,'222','reporting_frequency','CCI++Z12/CAV'),
 (37,'223','reason_for_transaction','CCI++Z13/CAV'),
 (38,'259','meter_time_frame','CCI++Z16/CAV'),
 (39,'254','balance_settlement_method','CCI++Z15/CAV'),
 (40,'242','product_code','CCI++Z14/CAV'),
 (41,'506','energy_product','CCI++Z14/CAV'),
 (42,'310','party_connected_to_grid_status','CCI++Z17/CAV'),
 (43,'513','installation_direction','CCI++Z22/CAV'),
 (44,'322','permission_status','CCI++Z23/CAV'),
 (45,'323','permission_purpose','CCI++Z24/CAV'),
 (46,'324','permission_end_reason','CCI++Z25/CAV'),
 (47,'224','meter_number','RFF+MG'),
 (48,'225','old_meter_number','RFF+Z02'),
 (49,'308','supplier_contract_no','RFF+VC'),
 (50,'260','net_area','RFF+Z05'),
 (51,'320','calorific_value_area','RFF+Z08'),
 (52,'240','serial_id','RFF+Z06'),
 (53,'319','reference_to_metering_point','RFF+Z07'),
 (54,'261','agreement_reference','RFF+ANJ'),
 (55,'226','line_reference','RFF+LI'),
 (56,'325','permission_id','RFF+Z09'),
 (57,'END_USER_GROUP','end_user_group','NAD+UD'),
 (58,'227','end_user_id','NAD+UD/C082/3039'),
 (59,'228','end_user_name','NAD+UD/C080/3036[1..2]'),
 (60,'229','end_user_address','NAD+UD/C059/3042[1..3]'),
 (61,'231','end_user_postcode','NAD+UD/3251'),
 (62,'232','end_user_city','NAD+UD/3164'),
 (63,'316','end_user_country','NAD+UD/3207'),
 (64,'INSTALLATION_GROUP','installation_group','NAD+IT'),
 (65,'233','installation_id','NAD+IT/C082/3039'),
 (66,'234','installation_address','NAD+IT/C059/3042[1..3]'),
 (67,'235','installation_postcode','NAD+IT/3251'),
 (68,'236','installation_city','NAD+IT/3164'),
 (69,'237','installation_country','NAD+IT/3207'),
 (70,'INVOICEE_GROUP','invoicee_group','NAD+IV'),
 (71,'250','invoicee_id','NAD+IV/C082/3039'),
 (72,'251','invoicee_name','NAD+IV/C080/3036[1..2]'),
 (73,'252','invoicee_address','NAD+IV/C059/3042[1..3]'),
 (74,'253','invoicee_postcode','NAD+IV/3251'),
 (75,'317','invoicee_city','NAD+IV/3164'),
 (76,'318','invoicee_country','NAD+IV/3207'),
 (77,'262','balance_responsible','NAD+Z02/C082/3039');
CREATE TEMP TABLE p27_variants (
 code text, subtype text, direction text, reason text,
 presence text NOT NULL CHECK (presence ~ '^[RDOX]{77}$'),
 PRIMARY KEY(code,subtype,direction)
) ON COMMIT DROP;
INSERT INTO p27_variants VALUES
 ('Z01','L','outbound','Z22','RRRROORRORXRRRXRXXXXXOXXXOXXXXXXXXXXRXXXXXXXXXXXXRXXXRRXRRRDRRRODDDDOXXXXXXXX'),
 ('Z01','LK','outbound','Z23','RRRROORRORXRRRXRXXXXXOXXXOXXXXXXXXXXRXXXXXXXXXXXXRXXXRRXRRRDRRRODDDDOXXXXXXXX'),
 ('Z02','L','inbound','Z22','RRRRORRRORXRRRXXXXXXXOXXXOXXXRXXXXXXRXXXXXXXXXXXXRXXXXRXRRRDRRRRRRDDOXXXXXXXX'),
 ('Z02','LK','inbound','Z23','RRRRORRRORXRRRXXXXXXXOXXXOXXXRXXXXXXRXXXXXXXXXXXXRXXXXRXRRRDRRRRRRDDOXXXXXXXX'),
 ('Z03','L','outbound','Z22','RRRRORRRORORRRXRXXXXXOXXXOOXXRXXXXXXRXXXXXXXXXXXORXXXRRXRRRDRRRODDDDODDDDDDDR'),
 ('Z03','LK','outbound','Z23','RRRRORRRORORRRXRXXXXXOXXXOOXXRXXXXXXRXXXXXXXXXXXORXXXRRXRRRDRRRODDDDODDDDDDDR'),
 ('Z03','C','outbound','Z24','RRRRORRRORORRRXRXXXXXOXXXOOXXRXXXXXXRXXXXXXXXXXXORXXXRRXRRRDRRRODDDDODDDDDDDR'),
 ('Z04','L','inbound','Z22','RRRRORRRORXRRRDRXOXXOORXXORDXRDXROORRDRRXXXXXXRXXRXXXXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z04','LK','inbound','Z23','RRRRORRRORXRRRDRXOXXOORXXORDXRDXROORRDRRXXXXXXRXXRXXXXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z04','C','inbound','Z24','RRRRORRRORXRRRDRXOXXOORXXORDXRDXROORRDRRXXXXXXRXXRXXXXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z04','A','inbound','Z26','RRRRORRRORXRRRDRXOXXOORXXORDXRDXROORRDRRXXXXXXRXXRXXXXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z04','D','inbound','Z70','RRRRORRRORXRRRDRXOXXOORXXORDXRDXROORRDRRXXXXXXRXXRXXRXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z05','L','inbound','Z22','RRRRORRRORXRRRXXRXXXXOXXXOXXXXXXXXXXRXXXXXXXXXOXORXXXXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z05','LK','inbound','Z23','RRRRORRRORXRRRXXRXXXXOXXXOXXXXXXXXXXRXXXXDXXXXOXORXXXXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z05','C','inbound','Z24','RRRRORRRORXRRRXXRXXXXOXXXOXXXXXXXXXXRXXXXXXXXXOXORXXXXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z06','E','inbound','E34','RRRRORRRORXRRRDDOXXRXOOXXOOOXOOXOOORRDOOXDXXXXOXORXXXXRXRRRDDDRRRRDDODDDDDDDR'),
 ('Z06','F','inbound','E64','RRRRORRRORXRRRDDOXXRXXRXXOODXRDXROORRDRRXXXXXXOXORXXXXRXXXXXXXXRRRDDODDDDDDDR'),
 ('Z06','G','inbound','E32','RRRRORRRORXRRRDDOXXRXXOXXOOOXOOXROORRDRRXXXXXXOXORXXXXRXXXXXXXXRRRDDODDDDDDDR'),
 ('Z08','H','outbound','Z25','RRRRORRRORXRRRXXRXXXXOXXXOXXXXXXXXXXRXXXXXXXXXOXORXXXXRXRRRDRRRODDDDODDDDDDDR'),
 ('Z09','B','outbound','Z27','RRRRORRRORXRRRXXXXXRXXXXXXXXXXXXXXXXRXXXXXXXXXXXXRXXXXRXXXXXXXXXXXXXXXXXXXXXR'),
 ('Z09','D','outbound','Z70','RRRRORRRORXRRRXDDXXXXXXXXXXXXXXXXXXXRXXXXXXXXXXXXRXXXXRXXXXXXXXXXXXXXXXXXXXXR'),
 ('Z09','E','outbound','E34','RRRRORRRORXRRRXXXXXRXXXXXXXXXXXXXXXXRXXXXDXXXXXXXRXXXXRXRRRDDDRXXXXXXDDDDDDDR'),
 ('Z09','F','outbound','E64','RRRRORRRORXRRRXXXXXRXXXXXXXXXRXXXXXXRXXXXXXXXXXXXRXXXXRXXXXXXXXXXXXXXXXXXXXXR'),
 ('Z09','G','outbound','E32','RRRRORRRORXRRRXXXXXRXXXXXXXXXRXXXXXXRXXXXXXXXXXXXRXXXXRXXXXXXXXXXXXXXXXXXXXXR'),
 ('Z10','M','inbound','E58','RRRRORRRORXRRRDDXXXRXXRXXOODORDOXXXRRDDDXXXXXXRRXRXXXXRXXXXXXXXXXXXXXXXXXXXXR'),
 ('Z13','V','outbound','S17','RRRRORRRORXRRXXXXRDXXXXXXXXXXRXXXXXRRXXXRXRXDXXXXXXXXRRXRRRXXXRXXXXXXXXXXXXXX'),
 ('Z13','VH','outbound','S18','RRRRORRRORXRRXXXXRRXXXXXXXXXXRXXXXXRRXXXRXRXDXXXXXXXXRRXRRRXXXRXXXXXXXXXXXXXX'),
 ('Z14','V','inbound','S17','RRRRORRRORXRRRXXXRDXXXRRXXXXXRXXXXXRRXXXRXRRDXXXXRXXXXRRRRRXXXRRRRDDOXXXXXXXX'),
 ('Z14','VH','inbound','S18','RRRRORRRORXRRRXXXRDXXXRRXXXXXRXXXXXRRXXXRXRRDXXXXRXXXXRRRRRXXXRRRRDDOXXXXXXXX'),
 ('Z14','N','inbound','Z96','RRRRORRRORXRRXXXXXXXXXXXXXXXXXXXXXXXRXXXXXXRXXXXXXXXXXRXXXXXXXXXXXXXXXXXXXXXX'),
 ('Z15','V','inbound','S17','RRRRORRRORXRRRXXXXXXXXXORXXXXXXXXXXXRXXXXXXRXRXXXRXXXXRRRRRXXXRXXXXXXXXXXXXXX'),
 ('Z15','VH','inbound','S18','RRRRORRRORXRRRXXXXXXXXXORXXXXXXXXXXXRXXXXXXRXRXXXRXXXXRRRRRXXXRXXXXXXXXXXXXXX'),
 ('Z15','C','inbound','Z24','RRRRORRRORXRRRXXXXXXXXXORXXXXXXXXXXXRXXXXXXRXRXXXRXXXXRRRRRXXXRXXXXXXXXXXXXXX'),
 ('Z18','V','outbound','S17','RRRRORRRORXRRRXXXXXXXXXORXXXXXXXXXXXRXXXXXXXXRXXXRXXXXRRRRRXXXRXXXXXXXXXXXXXX'),
 ('Z03','H','outbound','Z25','RRRRORRRORORRRXRXXXXXOXXXOOXXRXXXXXXRXXXXXXXXXXXORXXXRRXRRRDRRRODDDDODDDDDDDR'),
 ('Z04','H','inbound','Z25','RRRRORRRORXRRRDRXOXXOORXXORDXRDXROORRDRRXXXXXXRXXRXXXXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z05','H','inbound','Z25','RRRRORRRORXRRRXXRXXXXOXXXOXXXXXXXXXXRXXXXXXXXXOXORXXXXRXRRRDRRRRRRDDODDDDDDDR'),
 ('Z08','LK','outbound','Z23','RRRRORRRORXRRRXXRXXXXOXXXOXXXXXXXXXXRXXXXXXXXXOXORXXXXRXRRRDRRRODDDDODDDDDDDR');

DO $coverage$
DECLARE
 prior uuid;
 next_pack uuid;
 association text;
BEGIN
 SELECT id INTO STRICT prior FROM public.ediel_rule_packs
 WHERE market='electricity' AND family='PRODAT' AND guide_version='26.A' AND guide_revision='3' AND status='active';
 SELECT id,unh_association_code INTO STRICT next_pack,association FROM public.ediel_rule_packs
 WHERE market='electricity' AND family='PRODAT' AND guide_version='27.A' AND guide_revision='1'
   AND status='active' AND valid_from=DATE '2027-04-01';

 -- Keep the seven already registered profiles. Register only enabled,
 -- direction-specific predecessors with matching reasons and known roles.
 IF EXISTS (
   SELECT FROM public.ediel_message_profiles o WHERE o.rule_pack_id=prior AND o.is_enabled
   AND (NOT EXISTS (SELECT FROM p27_variants v WHERE (v.code,v.subtype,v.direction,v.reason)=
     (o.message_code,o.transaction_subtype,o.direction,o.profile->>'reasonForTransaction'))
     OR o.profile->>'canonicalDirection' IS DISTINCT FROM o.direction
     OR o.profile_key IS DISTINCT FROM 'PRODAT:'||o.message_code||':'||o.transaction_subtype||':26.A:r3'
     OR nullif(o.profile->>'senderRole','') IS NULL OR nullif(o.profile->>'receiverRole','') IS NULL)
 ) THEN RAISE EXCEPTION 'prodat_27a_unmapped_predecessor'; END IF;

 WITH added AS (
  INSERT INTO public.ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,
    business_process,phase,profile_key,profile)
  SELECT next_pack,o.message_code,o.transaction_subtype,o.direction,o.business_process,o.phase,
    'PRODAT:'||o.message_code||':'||o.transaction_subtype||':27.A:r1',
    jsonb_build_object('family','PRODAT','messageCode',o.message_code,'transactionSubtype',o.transaction_subtype,
      'guideVersion','27.A','guideRevision','1','source','canonical-db-rule-pack','canonicalDirection',o.direction,
      'senderRole',o.profile->>'senderRole','receiverRole',o.profile->>'receiverRole',
      'businessProcess',o.business_process,'businessEvent',o.profile->>'businessEvent',
      'reasonForTransaction',o.profile->>'reasonForTransaction')
  FROM public.ediel_message_profiles o WHERE o.rule_pack_id=prior AND o.is_enabled
   AND NOT EXISTS (SELECT FROM public.ediel_message_profiles n WHERE n.rule_pack_id=next_pack
     AND (n.message_code,n.transaction_subtype,n.direction)=(o.message_code,o.transaction_subtype,o.direction))
  RETURNING *
 )
 INSERT INTO public.ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,
   parser_ready,builder_ready,validator_ready,ack_ready,state_machine_ready,route_required,certificate_required,verification)
 SELECT next_pack,a.message_code,a.transaction_subtype,a.direction,c.parser_ready,a.direction='outbound' AND c.builder_ready,
   c.validator_ready,c.ack_ready,c.state_machine_ready,c.route_required,c.certificate_required,
   jsonb_build_object('source','canonical-prodat-profile-registry','previousCapabilityId',c.id,'sourceId','P27')
 FROM added a JOIN public.ediel_runtime_capabilities c ON c.rule_pack_id=prior
  AND (c.message_code,c.transaction_subtype)=(a.message_code,a.transaction_subtype) AND c.direction IN(a.direction,'both');

 -- Resolve the previously active policy for each new profile. Leave
 -- the seven specific decisions intact and never publish a wildcard.
 INSERT INTO public.ediel_ack_rules(rule_pack_id,inbound_family,message_code,transaction_subtype,
   syntax_response,application_response,business_response,deadline_minutes,transaction_coverage_required,policy,
   requires_contrl,requires_aperak,send_negative_aperak_on_error,send_utilts_err_on_functional_error,
   ack_deadline_minutes,requires_utilts_err,negative_aperak_on_error)
 SELECT next_pack,r.inbound_family,n.message_code,n.transaction_subtype,
   r.syntax_response,r.application_response,r.business_response,r.deadline_minutes,r.transaction_coverage_required,r.policy,
   r.requires_contrl,r.requires_aperak,r.send_negative_aperak_on_error,r.send_utilts_err_on_functional_error,
   r.ack_deadline_minutes,r.requires_utilts_err,r.negative_aperak_on_error
 FROM public.ediel_message_profiles n CROSS JOIN LATERAL (
   SELECT a.* FROM public.ediel_ack_rules a WHERE a.rule_pack_id=prior AND a.inbound_family='PRODAT'
     AND a.is_active AND a.status='active'
     AND (a.message_code,a.transaction_subtype) IN ((n.message_code,n.transaction_subtype),('*','*'))
   ORDER BY (a.message_code='*') LIMIT 1
 ) r WHERE n.rule_pack_id=next_pack AND n.is_enabled
   AND NOT EXISTS (SELECT FROM public.ediel_ack_rules t WHERE t.rule_pack_id=next_pack
     AND (t.inbound_family,t.message_code,t.transaction_subtype)=('PRODAT',n.message_code,n.transaction_subtype));

 INSERT INTO public.ediel_field_rules(rule_key,message_family,message_code,subtype,direction,version,
   field_number,field_code,field_key,field_label,segment_path,requirement,allowed_values,valid_from,source_document)
 SELECT concat_ws('_','prodat_27a',lower(v.code),lower(v.subtype),f.number),
   'PRODAT',v.code,v.subtype,v.direction,'27A',f.number,f.number,f.field_key,f.field_key,f.path,
   substr(v.presence,f.pos,1),
   CASE f.number WHEN '312' THEN ARRAY[association] WHEN '202' THEN ARRAY[v.code]
     WHEN '223' THEN ARRAY[v.reason] ELSE '{}'::text[] END,
   DATE '2027-04-01','PRODAT 27.A revision 1'
 FROM p27_variants v JOIN public.ediel_message_profiles n ON n.rule_pack_id=next_pack AND n.is_enabled
    AND (n.message_code,n.transaction_subtype,n.direction)=(v.code,v.subtype,v.direction)
 CROSS JOIN p27_fields f
 WHERE NOT EXISTS (SELECT FROM public.ediel_field_rules old WHERE old.message_family='PRODAT' AND old.version='27A'
   AND (old.message_code,old.subtype,old.direction,old.field_number)=(v.code,v.subtype,v.direction,f.number)
   AND starts_with(old.rule_key,'prodat_27a_'));

 IF EXISTS (
   SELECT FROM public.ediel_message_profiles o
   LEFT JOIN public.ediel_message_profiles n ON n.rule_pack_id=next_pack AND n.is_enabled
     AND (n.message_code,n.transaction_subtype,n.direction)=(o.message_code,o.transaction_subtype,o.direction)
   WHERE o.rule_pack_id=prior AND o.is_enabled AND (n.id IS NULL
     OR n.profile->>'reasonForTransaction' IS DISTINCT FROM o.profile->>'reasonForTransaction'
     OR (SELECT count(*) FROM public.ediel_field_rules f
       WHERE f.message_family='PRODAT' AND f.version='27A' AND f.enabled AND f.is_active
       AND starts_with(f.rule_key,'prodat_27a_') AND f.valid_from=DATE '2027-04-01'
       AND (f.message_code,f.subtype,f.direction)=(n.message_code,n.transaction_subtype,n.direction))<>77)
 ) THEN RAISE EXCEPTION 'prodat_27a_profile_incomplete'; END IF;
END $coverage$;
COMMIT;
