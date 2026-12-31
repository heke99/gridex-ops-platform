// Endast syntetiska mottagningar i den lokala provdatabasen. Original, mottagning,
// bedömning och anläggningsbeslut delar meddelandets identitet och kontrollsumma.
export const annualProdatEvidence = (where: string, accepted = true) => `
  with proof as (
    select e.*, gen_random_uuid() assessment, encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex') digest,
      '{"syntaxDecision":"accepted","functionalDecision":"accepted"}' facts,
      jsonb_build_object('headerDecision','accepted','objects',jsonb_build_array(jsonb_build_object(
        'objectId',p.metering_point_id,'applicationDecision','${accepted ? 'accepted' : 'rejected'}')))::text app
    from public.ediel_messages e join public.metering_points p on p.company_id=e.company_id and p.id=e.metering_point_id where ${where}
  ), original as (
    insert into gridex_received_sources.sources(source_message_id,company_id,environment,origin,message_code,source_received_at,raw_payload,payload_hash)
    select id,company_id,environment,'database_insert',message_code,message_received_at,raw_payload,digest from proof
  ), receipt as (
    insert into gridex_ediel_inbound_receptions.receptions(company_id,source_message_id,inbound_email_message_id,parse_result_id,actor_user_id,
      environment,canonical_payload_hash,received_payload_hash,received_at,classification,scope,transport_source_snapshot)
    select company_id,id,inbound_email_message_id,gen_random_uuid(),gen_random_uuid(),environment,digest,digest,message_received_at,'first_reception','{}','{}' from proof
  ), assessed as (
    insert into gridex_received_sources.validation_assessments(id,source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash)
    select assessment,id,company_id,environment,digest,facts,encode(sha256(convert_to(facts,'UTF8')),'hex') from proof
  )
  insert into gridex_received_sources.prodat_application_facets(assessment_id,source_message_id,company_id,environment,source_payload_hash,application_facts_text,application_facts_hash)
  select assessment,id,company_id,environment,digest,app,encode(sha256(convert_to(app,'UTF8')),'hex') from proof`
