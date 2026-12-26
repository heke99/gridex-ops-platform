-- r4456: D27, D43.1, D43.5 (25.21 G1)
-- P 27.A bilaga 2: Z13S och Z18S har samma krav på varje fält som Z13V och Z18V. Bara transaktionstypen
-- (fält 223) skiljer. Provet jämför alla 77 fält med regelregistret.
-- Profilen öppnar ingenting: bolagets eget bevis för energidelning krävs fortfarande vid sändningen, och
-- profilen finns bara i utgåvan som gäller från den 1 april 2027.
-- Mottagna Z14S, Z15S och Z18S har sin egen väg till en person och får ingen profil här.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Raderna kopieras från V-profilen i samma utgåva. En databas utan utgåvans rader får inga nya rader.
WITH pack AS (
 SELECT id FROM public.ediel_rule_packs WHERE market='electricity' AND family='PRODAT' AND guide_version='27.A'
  AND guide_revision='1' AND status='active' AND valid_from=DATE '2027-04-01'
)
INSERT INTO public.ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,phase,profile_key,profile)
SELECT pack.id,v.message_code,'S','outbound',v.business_process,v.phase,'PRODAT:'||v.message_code||':S:27.A:r1',
 v.profile||jsonb_build_object('transactionSubtype','S','reasonForTransaction','S19')
FROM pack JOIN public.ediel_message_profiles v ON v.rule_pack_id=pack.id AND v.is_enabled AND v.direction='outbound'
 AND v.message_code IN ('Z13','Z18') AND v.transaction_subtype='V' AND v.profile->>'reasonForTransaction'='S17';

INSERT INTO public.ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,
 parser_ready,builder_ready,validator_ready,ack_ready,state_machine_ready,route_required,certificate_required,verification)
SELECT s.rule_pack_id,s.message_code,'S','outbound',c.parser_ready,c.builder_ready,c.validator_ready,c.ack_ready,c.state_machine_ready,
 c.route_required,c.certificate_required,
 jsonb_build_object('source','canonical-prodat-profile-registry','previousCapabilityId',c.id,'sourceId','P27')
FROM public.ediel_message_profiles s JOIN public.ediel_runtime_capabilities c ON c.rule_pack_id=s.rule_pack_id
 AND c.message_code=s.message_code AND c.transaction_subtype='V' AND c.direction='outbound'
WHERE s.profile_key IN ('PRODAT:Z13:S:27.A:r1','PRODAT:Z18:S:27.A:r1');

INSERT INTO public.ediel_ack_rules(rule_pack_id,inbound_family,message_code,transaction_subtype,
 syntax_response,application_response,business_response,deadline_minutes,transaction_coverage_required,policy,
 requires_contrl,requires_aperak,send_negative_aperak_on_error,send_utilts_err_on_functional_error,
 ack_deadline_minutes,requires_utilts_err,negative_aperak_on_error)
SELECT s.rule_pack_id,r.inbound_family,s.message_code,'S',r.syntax_response,r.application_response,r.business_response,r.deadline_minutes,
 r.transaction_coverage_required,r.policy,r.requires_contrl,r.requires_aperak,r.send_negative_aperak_on_error,
 r.send_utilts_err_on_functional_error,r.ack_deadline_minutes,r.requires_utilts_err,r.negative_aperak_on_error
FROM public.ediel_message_profiles s JOIN public.ediel_ack_rules r ON r.rule_pack_id=s.rule_pack_id AND r.inbound_family='PRODAT'
 AND r.message_code=s.message_code AND r.transaction_subtype='V' AND r.is_active AND r.status='active'
WHERE s.profile_key IN ('PRODAT:Z13:S:27.A:r1','PRODAT:Z18:S:27.A:r1');

INSERT INTO public.ediel_field_rules(rule_key,message_family,message_code,subtype,direction,version,
 field_number,field_code,field_key,field_label,segment_path,requirement,allowed_values,valid_from,source_document)
SELECT concat_ws('_','prodat_27a',lower(f.message_code),'s',f.field_number),f.message_family,f.message_code,'S','outbound',f.version,
 f.field_number,f.field_code,f.field_key,f.field_label,f.segment_path,f.requirement,
 CASE WHEN f.field_number='223' THEN ARRAY['S19'] ELSE f.allowed_values END,f.valid_from,f.source_document
FROM public.ediel_message_profiles s JOIN public.ediel_field_rules f ON f.message_family='PRODAT' AND f.version='27A'
 AND f.message_code=s.message_code AND f.subtype='V' AND f.direction='outbound' AND f.enabled AND f.is_active
 AND f.valid_from=DATE '2027-04-01' AND starts_with(f.rule_key,'prodat_27a_')
WHERE s.profile_key IN ('PRODAT:Z13:S:27.A:r1','PRODAT:Z18:S:27.A:r1');

-- Finns utgåvan ska båda profilerna vara hela. Annars stoppas migreringen.
DO $complete$
DECLARE missing text;
BEGIN
 SELECT string_agg(c.code,',' ORDER BY c.code) INTO missing FROM public.ediel_rule_packs p CROSS JOIN unnest(ARRAY['Z13','Z18']) c(code)
 WHERE p.market='electricity' AND p.family='PRODAT' AND p.guide_version='27.A' AND (
  (SELECT count(*) FROM public.ediel_message_profiles s WHERE s.rule_pack_id=p.id AND s.is_enabled AND s.message_code=c.code AND s.transaction_subtype='S')<>1
  OR (SELECT count(*) FROM public.ediel_runtime_capabilities s WHERE s.rule_pack_id=p.id AND s.message_code=c.code AND s.transaction_subtype='S')<>1
  OR (SELECT count(*) FROM public.ediel_ack_rules s WHERE s.rule_pack_id=p.id AND s.message_code=c.code AND s.transaction_subtype='S')<>1
  OR (SELECT count(*) FROM public.ediel_field_rules s WHERE s.message_family='PRODAT' AND s.version='27A' AND s.message_code=c.code AND s.subtype='S'
   AND s.direction='outbound' AND s.valid_from=DATE '2027-04-01' AND starts_with(s.rule_key,'prodat_27a_'))<>77);
 IF missing IS NOT NULL THEN RAISE EXCEPTION 'sharing_send_profiles_incomplete:%',missing; END IF;
END $complete$;
COMMIT;
