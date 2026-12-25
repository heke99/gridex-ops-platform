-- Synthetic directory, mailbox and three customers of the platform.
-- Only mock upstream sources. Admission and observation triggers run normally.
BEGIN;
SET LOCAL session_replication_role=replica;
CREATE FUNCTION public.probe_issuer_uid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('24100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
INSERT INTO public.companies(id,name,status,is_active)
 SELECT probe_issuer_uid(n),'Provbolag '||n,'active',true FROM generate_series(1,3)n;
INSERT INTO auth.users(id,email) VALUES(probe_issuer_uid(4),'prov@prov.invalid');
INSERT INTO public.user_profiles(id,user_status) VALUES(probe_issuer_uid(4),'active');
INSERT INTO public.permissions(key,name,is_active) VALUES('communication.send','Skicka',true) ON CONFLICT DO NOTHING;
INSERT INTO public.admin_users(user_id,role,is_active) VALUES(probe_issuer_uid(4),'super_admin',true);
INSERT INTO public.company_memberships(company_id,user_id,status,is_active,accepted_at)
 SELECT probe_issuer_uid(n),probe_issuer_uid(4),'active',true,now() FROM generate_series(1,3)n;
INSERT INTO public.platform_market_actors(id,name,status,match_status)
 VALUES(probe_issuer_uid(5),'Provnät','active','verified');
INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
 VALUES(probe_issuer_uid(5),'EdielId','54321',true);
INSERT INTO public.platform_actor_roles(actor_id,actor_role,is_active)
 VALUES(probe_issuer_uid(5),'grid_owner',true);
INSERT INTO public.platform_actor_routes(actor_id,message_family,environment,communication_address,is_verified,status,
  party_id,interchange_party_id,communication_type,registry_market)
 SELECT probe_issuer_uid(5),'UTILTS',e,'nat@prov.invalid',true,'active','54321','54321','smtp','EL'
 FROM unnest(ARRAY['production','test'])e;
INSERT INTO public.platform_actor_certificates(actor_id,environment,status,purpose,ediel_id,valid_from,valid_to,fingerprint_sha256,raw_certificate_pem)
 SELECT probe_issuer_uid(5),e,'valid','encryption','54321',now()-interval '1 day',now()+interval '1 day',repeat('C',64),'synthetic'
 FROM unnest(ARRAY['production','test'])e;
WITH rec AS (SELECT jsonb_build_object('edielId','54321','market','EL','countryCode','SE','name','Provnät') doc),
src AS (SELECT encode(sha256('probe'::bytea),'hex') sha,encode(sha256(convert_to(doc::text,'UTF8')),'hex') rec_sha,
  doc,jsonb_build_array(doc) docs FROM rec),
b AS (INSERT INTO gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
  SELECT sha,encode(sha256(convert_to(docs::text,'UTF8')),'hex'),'probe'::bytea,'csv',probe_issuer_uid(4),gen_random_uuid(),gen_random_uuid(),'{}' FROM src),
n AS (INSERT INTO gridex_registry_import.normalized_batches(source_sha256,records) SELECT sha,docs FROM src),
m AS (INSERT INTO gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record)
  SELECT probe_issuer_uid(5),'EL',sha,rec_sha,doc FROM src),
c AS (INSERT INTO gridex_registry_import.market_current(actor_id,market,source_sha256) SELECT probe_issuer_uid(5),'EL',sha FROM src),
s AS (INSERT INTO gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
  SELECT r.id,r.actor_id,'EL',sha,rec_sha,gridex_registry_import.route_tuple_v1(r) FROM src,public.platform_actor_routes r
  WHERE r.actor_id=probe_issuer_uid(5) RETURNING route_id,source_sha256)
INSERT INTO gridex_registry_import.route_market_current(route_id,source_sha256) SELECT route_id,source_sha256 FROM s;
COMMIT;

CREATE FUNCTION public.probe_issuer_receive(n integer,tenant integer,doc text,txn text,
  env text DEFAULT 'production',address text DEFAULT 'nat@prov.invalid',authenticated boolean DEFAULT false,
  ms text DEFAULT '54321',headers text DEFAULT NULL,checks jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  c uuid:=probe_issuer_uid(tenant); mid uuid:=probe_issuer_uid(n);
  mail uuid:=gen_random_uuid(); box uuid:=gen_random_uuid(); parse_id uuid:=gen_random_uuid();
  raw text; h text;
BEGIN
  raw:='UNA:+.? ''UNB+UNOC:3+54321:ZZ+40003:ZZ+261224:1150+I'||n||'++23-DDQ-E66-T+++1'||CASE WHEN env='test' THEN '+1' ELSE '' END
    ||'''UNH+1+UTILTS:D:02B:UN:E5SE5A''BGM+E66::260+'||doc||'+9+AB''NAD+MS+'||ms||':SVK:260''NAD+MR+40003:SVK:260''IDE+24+'||txn||'''UNT+6+1''UNZ+1+I'||n||'''';
  h:=encode(sha256(convert_to(raw,'UTF8')),'hex');
  SET LOCAL session_replication_role=replica;
  INSERT INTO public.ediel_mailboxes(id,company_id,environment,mailbox_name,email_address)
    VALUES(box,c,env,'Prov','in@prov.invalid');
  INSERT INTO public.inbound_email_messages(id,company_id,mailbox_id,environment,received_at,from_address,raw_edifact_payload,raw_email)
    VALUES(mail,c,box,env,now(),address,raw,
      coalesce(headers,'From: '||address)||E'\r\n\r\n'||raw);
  IF checks IS NOT NULL THEN
    UPDATE public.inbound_email_messages SET sender_checks=checks||jsonb_build_object('signedPayload',h) WHERE id=mail;
  END IF;
  INSERT INTO public.inbound_ediel_parse_results(id,inbound_email_message_id,company_id,raw_payload,sender_ediel_id,
    receiver_ediel_id,application_reference,interchange_reference,message_family,message_code)
    VALUES(parse_id,mail,c,raw,'54321','40003','23-DDQ-E66-T','I'||n,'UTILTS','E66');
  SET LOCAL session_replication_role=origin;
  INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload,
    sender_ediel_id,receiver_ediel_id,application_reference,interchange_reference,status,message_received_at,mailbox_message_id)
  VALUES(mid,c,env,'inbound','edifact','UTILTS','E66',raw,'54321','40003','23-DDQ-E66-T','I'||n,'received',now(),mail::text);
  IF NOT authenticated THEN
    PERFORM public.ediel_record_inbound_reception_v1(c,mid,probe_issuer_uid(4),mail,parse_id);
  ELSE
  -- Today's mailbox capture does not authenticate the sender. Exercise the
  -- separate delivery-authentication input only at the protected table.
  INSERT INTO gridex_ediel_inbound_receptions.receptions(company_id,source_message_id,inbound_email_message_id,parse_result_id,
    actor_user_id,environment,canonical_payload_hash,received_payload_hash,received_at,classification,scope,transport_source_snapshot)
  VALUES(c,mid,mail,parse_id,probe_issuer_uid(4),env,h,h,now(),'first_reception',
    jsonb_build_object('family','UTILTS','sender','54321','applicationReference','23-DDQ-E66-T'),
    jsonb_build_object('deliveryAuthenticated',authenticated,'parsePayloadHash',h,'mailboxId',box));
  END IF;
  RETURN gridex_utilts_issuer.read_v1(c,mid);
END $$;
