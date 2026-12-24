-- r4456 TR.12, TR.14: en E73 med DGI-fullmakt ska kunna krypteras när mottagaren har minst ett giltigt
-- certifikat som inte är spärrat eller avstängt, också när ruttens eget har gått ut. Rutten måste
-- fortfarande peka ut ett certifikat. Fullmakt, bolag, roll, nätområde, miljö och tider är oförändrade.
-- Vilka certifikat som används och kontrollen mot spärrlistan avgörs som förut vid krypteringen.
DO $migration$
DECLARE
 target constant regprocedure:='gridex_utilts_binding.dgi_e73_authorized_v1(public.ediel_messages,uuid)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 previous_join constant text:=$old$    JOIN public.ediel_certificates cert ON cert.id=rp.receiver_certificate_id
$old$;
 previous_status constant text:=$old$AND cert.environment=m.environment AND cert.status IN ('active','renewal_available')
$old$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
  IS DISTINCT FROM 'e77370f8ad91ffdc02a78e4b100d89133c6bdfe5be518935aeb119699c62d707'
 THEN RAISE EXCEPTION 'ediel_e73_dgi_prerequisite_changed' USING ERRCODE='55000'; END IF;
 definition:=replace(definition,previous_join,$new$    JOIN public.ediel_certificates cert ON cert.id=rp.receiver_certificate_id OR (cert.usage='outbound_recipient'
      AND cert.purpose IN ('encryption','both') AND cert.owner_ediel_id=m.receiver_ediel_id AND rp.receiver_certificate_id IS NOT NULL)
$new$);
 definition:=replace(definition,previous_status,$new$AND cert.environment=m.environment
      AND lower(btrim(cert.status)) IN ('valid','active','renewal_available','expiring','expires_soon','critical')
      AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.encryption_status,cert.metadata->>'crlStatus',cert.metadata->>'crl_status']) s
        WHERE lower(btrim(s)) IN ('revoked','suspended','inactive','invalid','pending_identifier'))
$new$);
 EXECUTE definition;
END $migration$;

-- Efter en lyckad sändning sparas vilket certifikat som användes. Vakten godtar samma urval som ovan. Status och
-- tid prövas inte igen, för meddelandet är redan mottaget. Andra villkor för sparandet är oförändrade.
DO $migration$
DECLARE
 target constant regprocedure:='gridex_utilts_binding.dgi_e73_guard_v1()'::regprocedure;
 previous constant text:=$old$          JOIN public.ediel_certificates c ON c.id=rp.receiver_certificate_id
$old$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
  IS DISTINCT FROM '633fee9951e48ab714633b21ef0e1a0eb2a62bd06fbd86e0ae1c2df7a75078f8'
 THEN RAISE EXCEPTION 'ediel_e73_dgi_guard_prerequisite_changed' USING ERRCODE='55000'; END IF;
 EXECUTE replace(pg_get_functiondef(target),previous,$new$          JOIN public.ediel_certificates c ON c.id=rp.receiver_certificate_id OR (c.usage='outbound_recipient'
            AND c.purpose IN ('encryption','both') AND c.owner_ediel_id=OLD.receiver_ediel_id AND rp.receiver_certificate_id IS NOT NULL)
$new$);
END $migration$;
