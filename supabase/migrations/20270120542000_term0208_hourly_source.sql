-- r4456: F2, TERM02.08. E66 har redan en gemensam avläsning per dygn.
-- Låt timvärden angivna som en timme följa samma väg som sextio minuter.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

DO $change$
DECLARE
  bulk regprocedure := 'gridex_billing_source.observations_e66_quarter_v1(jsonb,text,text)';
  stored regprocedure := 'gridex_utilts_binding.stored_contract_v1(uuid,uuid,text)';
  bases regprocedure := 'gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)';
  body text;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=bulk)
       IS DISTINCT FROM 'a2a541e205b87eda617c5bea3ea197b613a01ddfb92d195f444675de92c51d2d'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=stored)
       IS DISTINCT FROM 'f2b16101252d87461b4fd05acfbb67e1a261e304381c6be088b3be79ad507213'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=bases)
       IS DISTINCT FROM 'f6a868c60d77297b198bb84de6b7b1a16ab85f31019beb5b2ea93338441e4874'
  THEN RAISE EXCEPTION 'term0208_hourly_prerequisite_changed' USING ERRCODE='55000'; END IF;

  -- Samma innebörd som observation_v1, även över en tidsomställning.
  -- Alla villkor om register, enhet, kvalitet och period lämnas kvar.
  EXECUTE replace(pg_get_functiondef(bulk),
    $was$WHEN '["354","60","806"]'::jsonb THEN interval '60 minutes'$was$,
    $now$WHEN '["354","60","806"]'::jsonb THEN interval '60 minutes'
   WHEN '["354","1","805"]'::jsonb THEN interval '1 hour'$now$);

  -- Behåll en enda granskare för det lagrade avtalet. Låt den även lämna
  -- tolkningen av det låsta original som just granskades. Anroparen får
  -- aldrig ange egna segment. Alla läsningar och lås sker som tidigare.
  SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid=stored;
  EXECUTE format($ddl$
    CREATE FUNCTION gridex_utilts_binding.stored_contract_tokens_v1(
      p_company uuid, p_source uuid, p_transaction text,
      OUT checked_contract jsonb, OUT checked_tokens jsonb)
    LANGUAGE plpgsql SET search_path=pg_catalog,public,extensions AS %L
  $ddl$, replace(body,'RETURN v_contract.contract;',
    'checked_contract:=v_contract.contract; checked_tokens:=v_tokens; RETURN;'));

  -- Samma signatur, rättigheter och resultat för tidigare anropare.
  EXECUTE replace(pg_get_functiondef(stored),body,$delegate$
DECLARE checked jsonb;
BEGIN
 SELECT checked_contract INTO STRICT checked
 FROM gridex_utilts_binding.stored_contract_tokens_v1(p_company,p_source,p_transaction);
 RETURN checked;
END $delegate$);

  -- Fyll den befintliga lokala listan vid första lyckade granskning.
  -- Den lever bara under ett anrop av bases_v1. Inget delas mellan anrop.
  EXECUTE replace(pg_get_functiondef(bases),
    $was$c:=gridex_utilts_binding.stored_contract_v1(p_company,s.id,n.source_transaction_reference);$was$,
    $now$SELECT checked_contract,checked_tokens INTO STRICT c,tokens
      FROM gridex_utilts_binding.stored_contract_tokens_v1(p_company,s.id,n.source_transaction_reference);
      payload_hash:=encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex');
      IF payload_hash IS NOT NULL AND tokens IS NOT NULL AND array_position(token_keys,payload_hash) IS NULL THEN
       token_keys:=array_append(token_keys,payload_hash);token_values:=array_append(token_values,tokens);
      END IF;$now$);
END $change$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
