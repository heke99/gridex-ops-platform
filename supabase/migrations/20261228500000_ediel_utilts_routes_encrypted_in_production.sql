-- r4456 TR.11, NY.55: UTILTS i produktion krypteras redan när rutten skapas, och de rutter som finns rättas.
-- Kvittensrutter (CONTRL, APERAK, UTILTS-ERR) och rutter utan angiven meddelandefamilj ändras inte.
-- Testmiljön är oförändrad. Rättar inget certifikat: saknas det hålls sändningen, som förut.
SET lock_timeout='5s';
DO $migration$
DECLARE
 target constant regprocedure:='public.gridex_materialize_company_operational_routes(uuid,text,text,uuid,uuid,text,boolean)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 previous_insert constant text:=$old$case when upper(coalesce(r.message_family, '')) = 'PRODAT' then 'smime' else 'none' end,
$old$;
 previous_update constant text:=$old$        message_code = v_message_code,
        transport_type = 'smtp',
$old$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
  IS DISTINCT FROM '53d2740e99111e03eee290324dbcb53f36fb8cd0b6a60375f7f4d6bde9e48f85'
 THEN RAISE EXCEPTION 'ediel_materialize_routes_prerequisite_changed' USING ERRCODE='55000'; END IF;
 definition:=replace(definition,previous_insert,$new$case when upper(coalesce(r.message_family, '')) = 'PRODAT' or (upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR') then 'smime' else 'none' end,
$new$);
 definition:=replace(definition,previous_update,$new$        message_code = v_message_code,
        transport_type = 'smtp',
        encryption_mode = case when upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR' then 'smime' else ediel_route_profiles.encryption_mode end,
        transport_security_mode = case when upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR' and lower(btrim(ediel_route_profiles.transport_security_mode)) in ('unencrypted', 'none', 'plain') then 'required_encrypted' else ediel_route_profiles.transport_security_mode end,
        allow_unencrypted_production = ediel_route_profiles.allow_unencrypted_production and not (upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR'),
$new$);
 EXECUTE definition;
END $migration$;

-- Ett uttryckligt okrypterat läge vinner över encryption_mode och måste därför också ändras.
-- needs_verification lämnas: den rutten hålls tills någon har kontrollerat den.
-- En profil utan meddelandefamilj kan vara en kvittens.
-- En kvittens stoppas om en annan profil på samma kommunikationsrutt kräver S/MIME. De rutterna lämnas därför också.
UPDATE public.ediel_route_profiles p
SET encryption_mode='smime',allow_unencrypted_production=false,
 transport_security_mode=CASE WHEN lower(btrim(p.transport_security_mode)) IN ('unencrypted','none','plain') THEN 'required_encrypted' ELSE p.transport_security_mode END,
 updated_at=now()
WHERE p.environment='production' AND upper(btrim(p.message_family))='UTILTS'
 AND p.is_enabled AND p.is_active IS NOT FALSE
 AND 'ERR' NOT IN (upper(btrim(coalesce(p.message_code,''))),upper(btrim(coalesce(p.business_code,''))))
 AND (lower(btrim(coalesce(p.encryption_mode,'none'))) IN ('none','')
  OR lower(btrim(p.transport_security_mode)) IN ('unencrypted','none','plain') OR p.allow_unencrypted_production)
 AND NOT EXISTS(SELECT FROM public.communication_routes r WHERE r.id=p.communication_route_id AND r.route_scope='ediel_ack')
 AND NOT EXISTS(SELECT FROM public.ediel_route_profiles receipt WHERE receipt.communication_route_id=p.communication_route_id
  AND receipt.id<>p.id AND receipt.is_enabled AND receipt.is_active IS NOT FALSE
  AND (nullif(btrim(receipt.message_family),'') IS NULL OR upper(btrim(receipt.message_family)) IN ('CONTRL','APERAK','UTILTS_ERR') OR upper(btrim(receipt.message_code))='ERR'));
RESET lock_timeout;
