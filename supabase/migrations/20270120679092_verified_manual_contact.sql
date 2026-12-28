-- Fullmakter och anläggningsförfrågningar går till en manuell kontakt.
-- En teknisk mottagare kan ha tillkommit efter att kontakten verifierades.
-- Varken kontaktuppgifter eller befintliga godkännanden ändras här.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Samma jämförelse vid registrering och läsning. Hela adressen ska
-- stämma, även i ett visningsnamn med vinkelparenteser. Inget urval på
-- marknad, miljö, status eller meddelandetyp får dölja en teknisk adress.
CREATE VIEW gridex_ediel_readiness.manual_contact_technical_addresses_v1
 WITH (security_invoker=true) AS
 SELECT lower(part.address) AS address
 FROM (
   SELECT concat_ws(' ',g.communication_email,g.contact_email,g.email) AS value FROM public.grid_owners g
   UNION ALL SELECT g.communication_email FROM public.platform_grid_owners g WHERE g.source='actor_registry_backfill'
   UNION ALL SELECT concat_ws(' ',m.email_address,m.smtp_from,m.smtp_to) FROM public.ediel_mailboxes m
   UNION ALL SELECT concat_ws(' ',a.mailbox,a.smtp_from_email,a.smtp_reply_to_email) FROM public.ediel_actor_settings a
   UNION ALL SELECT r.communication_address FROM public.platform_actor_routes r
   UNION ALL SELECT concat_ws(' ',r.target_email,r.endpoint) FROM public.communication_routes r WHERE r.route_type='ediel_partner'
   UNION ALL SELECT concat_ws(' ',p.receiver_email,p.smtp_to,p.smtp_from,p.mailbox) FROM public.ediel_route_profiles p
     WHERE p.route_type<>'email_manual'
   UNION ALL SELECT concat_ws(' ',t.sender_email,t.receiver_email) FROM public.ediel_transport_profiles t WHERE t.transport_channel='smtp'
   UNION ALL SELECT c.target_email FROM public.grid_owner_contact_routes c WHERE c.channel='ediel'
   UNION ALL SELECT concat_ws(' ',p.email,p.email_address) FROM public.ediel_counterparties p
     WHERE p.environment='test' AND (p.role='test_portal' OR p.counterparty_role='test_portal')
 ) sources
 CROSS JOIN LATERAL regexp_split_to_table(sources.value,'[[:space:]<>,;:()"]+') AS part(address)
 WHERE position('@' IN part.address)>0;

-- Behåll även en blockerad bolagsrad i resultatet så att en gemensam
-- adress aldrig kan ersätta den vid mottagarvalet.
CREATE VIEW public.grid_owner_manual_contact_candidates_v1
 WITH (security_invoker=true) AS
 SELECT c.id,c.grid_owner_id,c.company_id,c.channel_type,c.email,c.source,c.is_enabled,c.is_verified,c.verified_at,
   EXISTS (SELECT FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1 t
     WHERE t.address=lower(regexp_replace(c.email,'^[[:space:]]+|[[:space:]]+$','','g'))) AS is_technical_address
 FROM public.grid_owner_contact_channels c
 WHERE c.is_verified AND c.is_enabled;

REVOKE ALL ON gridex_ediel_readiness.manual_contact_technical_addresses_v1,
 public.grid_owner_manual_contact_candidates_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON gridex_ediel_readiness.manual_contact_technical_addresses_v1,
 public.grid_owner_manual_contact_candidates_v1 TO service_role;

-- Byt bara adressjämförelsen i det befintliga skyddet. Behåll
-- behörighetskontroll, adressformat, tidsstämpel och avvisningskod.
DO $migration$
DECLARE
 target constant regprocedure:='public.gridex_guard_grid_owner_contact_channel_v1()'::regprocedure;
 definition text:=pg_get_functiondef(target);
 previous constant text:=$old$      from public.grid_owners g
      where lower(btrim(coalesce(g.communication_email, ''))) = v_email
         or lower(btrim(coalesce(g.contact_email, ''))) = v_email
         or lower(btrim(coalesce(g.email, ''))) = v_email
    ) or exists (
      select 1
      from public.ediel_mailboxes m
      where lower(btrim(coalesce(m.email_address, ''))) = v_email$old$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
     IS DISTINCT FROM '356dc6dec0beb95d7a5e2c1d3ed0aebafe8fc0fdd778991ec330aeacf451d5df'
     OR cardinality(string_to_array(definition,previous))<>2 THEN
   RAISE EXCEPTION 'manual_contact_guard_prerequisite_changed' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(replace(definition,previous,$new$      from gridex_ediel_readiness.manual_contact_technical_addresses_v1 t
      where t.address = v_email$new$),
   'through grid_owners or ediel_mailboxes.', 'through an Ediel route, mailbox or actor setting.');
END $migration$;

COMMIT;
