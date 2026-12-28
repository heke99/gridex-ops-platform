-- E73 till en nätägare kräver TLS. S/MIME kräver dessutom ett separat
-- avtal som är bundet till bolaget, nätägaren och de juridiska parterna.
-- Här förändras endast funktioner. Ingen rutt, behörighet eller sändning skapas.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_ediel_readiness.grid_owner_e73_smime_v1(
 p public.ediel_route_profiles, r public.communication_routes)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 agreement jsonb:=p.metadata->'bilateral_utilts_smime';
 ref text:=agreement->>'agreement_reference';
 authority jsonb;
 fp text;
BEGIN
 IF (p.company_id=r.company_id AND r.id=p.communication_route_id AND r.grid_owner_id IS NOT NULL
   AND p.environment='production' AND p.message_family='UTILTS' AND p.tls_required
   AND p.security_policy_status='approved' AND p.transport_security_mode='required_encrypted'
   AND p.encryption_mode='smime' AND p.signing_mode='none' AND p.certificate_required
   AND p.allow_unencrypted_production IS FALSE AND p.receiver_certificate_id=p.certificate_id
   AND p.sender_ediel_id ~ '^[0-9]{5}$' AND p.receiver_ediel_id ~ '^[0-9]{5}$'
   AND p.sender_ediel_id<>p.receiver_ediel_id
   AND ref COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$'
   AND agreement=jsonb_build_object('company_id',p.company_id,'grid_owner_id',r.grid_owner_id,
     'sender_ediel_id',p.sender_ediel_id,'receiver_ediel_id',p.receiver_ediel_id,'agreement_reference',ref)
 ) IS NOT TRUE THEN RETURN false; END IF;

 -- Äldre nycklar får varken motsäga profilens värden eller ersätta avtalet.
 IF EXISTS(SELECT FROM jsonb_each(p.metadata) e(k,v)
   WHERE CASE lower(replace(k,'_',''))
     WHEN 'bilateralutiltssmime' THEN k<>'bilateral_utilts_smime'
     WHEN 'tlsrequired' THEN v<>'true'::jsonb
     WHEN 'bilateralsmimeexception' THEN v<>'false'::jsonb
     WHEN 'allownonprodatsmime' THEN v<>'false'::jsonb
     WHEN 'encryptionmode' THEN v<>'"smime"'::jsonb
     WHEN 'signingmode' THEN v<>'"none"'::jsonb
     WHEN 'transportsecuritymode' THEN v<>'"required_encrypted"'::jsonb
     WHEN 'certificaterequired' THEN v<>'true'::jsonb
     WHEN 'requirescertificate' THEN v<>'true'::jsonb
     WHEN 'receivercertificateid' THEN v<>to_jsonb(p.receiver_certificate_id)
     WHEN 'certificateid' THEN v<>to_jsonb(p.certificate_id)
     ELSE false END)
 THEN RETURN false; END IF;

 -- Samma mottagare, giltighet, spärrar och förtroendekälla som för
 -- certifikatvalet. Den fullständiga kedjan, CRL och CMS kontrolleras
 -- också av transporten när meddelandet skickas.
 SELECT gridex_certificate_trust.certificate_fingerprint_v1(c) INTO STRICT fp
 FROM public.ediel_certificates c
 WHERE c.id=p.receiver_certificate_id
   AND c.id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(
     p.company_id,'production',p.receiver_ediel_id))
   AND gridex_ediel_readiness.certificate_is_fetched_v1(c)
   AND c.certificate_type='smime' AND c.needs_verification IS FALSE AND nullif(btrim(c.public_certificate_pem),'') IS NOT NULL
   AND lower(btrim(c.status)) IN ('valid','active','renewal_available','expiring','expires_soon','critical')
   AND (c.message_family IS NULL OR upper(c.message_family)='UTILTS')
   AND nullif(btrim(c.owner_subaddress),'') IS NULL;

 authority:=gridex_certificate_trust.read_v1(p.company_id,'production',p.receiver_ediel_id);
 IF (authority->>'companyId'=p.company_id::text AND authority->>'environment'='production'
   AND authority->>'receiverEdielId'=p.receiver_ediel_id
   AND (authority->>'validFrom')::timestamptz<=now() AND (authority->>'validTo')::timestamptz>now()
   AND fp ~ '^[0-9a-f]{64}$' AND jsonb_typeof(authority->'recipientFingerprints')='array'
   AND authority->'recipientFingerprints' ? fp)
   IS NOT TRUE THEN RETURN false; END IF;
 IF authority->'platformShared'='true' THEN
  RETURN (NOT (authority->'revokedRecipientFingerprints' ? fp)
    AND EXISTS(SELECT FROM jsonb_array_elements_text(authority->'recipientFingerprints') WITH ORDINALITY t(item,n)
       WHERE t.item=fp AND authority->'recipientCertificateIds'->>(t.n::int-1)=p.certificate_id::text)
    AND authority->'recipientBusinessCodes'->p.certificate_id::text IN ('null'::jsonb,'"E73"'::jsonb)
    AND (SELECT count(*)=1 AND bool_and(x->'recipientCertificateIds' ? p.certificate_id::text)
       FROM jsonb_array_elements(authority->'recipientRoutes') x
       WHERE x->>'family'='UTILTS' AND lower(x->>'address')=lower(r.target_email)
         AND nullif(btrim(x->>'subaddress'),'') IS NULL)) IS TRUE;
 END IF;
 RETURN true;
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.grid_owner_e73_smime_v1(
 public.ediel_route_profiles,public.communication_routes) FROM PUBLIC,anon,authenticated,service_role;


-- En behörig bolagsanvändare får fortfarande redigera andra profilfält.
-- Avtalet registreras och avslutas däremot i administratörens egen session.
-- En borttagning kräver ett separat, versionsfört avslut före radering.
CREATE FUNCTION gridex_ediel_readiness.guard_grid_owner_e73_agreement_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 prior jsonb;
 incoming jsonb;
 agreement jsonb;
BEGIN
 IF TG_OP<>'INSERT' AND jsonb_typeof(OLD.metadata)='object' THEN
  SELECT jsonb_object_agg(k,v) INTO prior FROM jsonb_each(OLD.metadata) e(k,v)
    WHERE lower(replace(k,'_',''))='bilateralutiltssmime';
 END IF;
 IF TG_OP='DELETE' THEN
  IF prior IS NOT NULL THEN
   RAISE EXCEPTION 'ediel_grid_owner_agreement_end_required' USING ERRCODE='42501';
  END IF;
  RETURN OLD;
 END IF;
 IF jsonb_typeof(NEW.metadata)='object' THEN
  SELECT jsonb_object_agg(k,v) INTO incoming FROM jsonb_each(NEW.metadata) e(k,v)
    WHERE lower(replace(k,'_',''))='bilateralutiltssmime';
 END IF;
 IF incoming IS NOT DISTINCT FROM prior THEN RETURN NEW; END IF;
 IF (current_setting('role',true)='authenticated' AND auth.role()='authenticated'
   AND auth.uid() IS NOT NULL AND public.gridex_is_current_session_allowed()
   AND public.gridex_user_is_platform_admin() AND NEW.updated_by=auth.uid()) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_grid_owner_agreement_admin_required' USING ERRCODE='42501'; END IF;
 IF (NEW.production_mode='disabled' AND NEW.is_production_ready IS FALSE AND NEW.security_policy_status='not_checked'
   AND (TG_OP='INSERT' OR (OLD.production_mode='disabled' AND OLD.is_production_ready IS FALSE))) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_grid_owner_agreement_disabled_required' USING ERRCODE='42501'; END IF;
 IF incoming IS NOT NULL THEN
  agreement:=incoming->'bilateral_utilts_smime';
  IF (incoming=jsonb_build_object('bilateral_utilts_smime',agreement)
    AND NEW.environment='production' AND NEW.message_family='UTILTS'
    AND NEW.tls_required AND NEW.transport_security_mode='required_encrypted'
    AND NEW.encryption_mode='smime' AND NEW.signing_mode='none' AND NEW.certificate_required
    AND NEW.allow_unencrypted_production IS FALSE AND NEW.certificate_id=NEW.receiver_certificate_id
    AND NEW.sender_ediel_id ~ '^[0-9]{5}$' AND NEW.receiver_ediel_id ~ '^[0-9]{5}$'
    AND NEW.sender_ediel_id<>NEW.receiver_ediel_id
    AND (agreement->>'agreement_reference') COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$'
    AND EXISTS(SELECT FROM public.communication_routes cr
      WHERE cr.id=NEW.communication_route_id AND cr.company_id=NEW.company_id AND cr.grid_owner_id IS NOT NULL
       AND cr.environment_type='production' AND cr.market_party_role='grid_owner' AND cr.route_scope='meter_values'
       AND agreement=jsonb_build_object('company_id',NEW.company_id,'grid_owner_id',cr.grid_owner_id,
         'sender_ediel_id',NEW.sender_ediel_id,'receiver_ediel_id',NEW.receiver_ediel_id,
         'agreement_reference',agreement->>'agreement_reference') FOR SHARE)) IS NOT TRUE
  THEN RAISE EXCEPTION 'ediel_grid_owner_agreement_scope_required' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.guard_grid_owner_e73_agreement_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER gridex_guard_grid_owner_e73_agreement
 BEFORE INSERT OR UPDATE OF metadata OR DELETE ON public.ediel_route_profiles
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.guard_grid_owner_e73_agreement_v1();

-- Ändra bara de granskade funktionskropparna. Kontrollera alla före-
-- och efterbilder och behåll befintliga ägare, rättigheter och övriga villkor.
DO $migration$
DECLARE
 item record;
 target regprocedure;
 definition text;
 i integer;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('gridex_registry_import.grid_owner_utilts_tls_v1(jsonb)',
   '06647222e4e012b3cd580ab30b75eb6222bb92df8dc991d669bbde98f83832b9',
   '8133c25cb2a4f9dff0e5bc744e0d5cc2be58cb1d93c18a0267bc83d08c74fe0e',
   ARRAY[
    $old$     WHEN 'tlsrequired' THEN v<>'true'::jsonb$old$,
    $new$     WHEN 'bilateralutiltssmime' THEN true
     WHEN 'tlsrequired' THEN v<>'true'::jsonb$new$
   ]),
  ('gridex_ediel_readiness.grid_owner_utilts_tls_v1(public.ediel_route_profiles,public.communication_routes)',
   '6d35dcd9d9c5e60ab086461e9bf20263ad199508a3e2821e191708a2a5b88c82',
   'a0475664862ba5e4bd7cab65190355096b76c544e4d51747a0e6273420e37d53',
   ARRAY[
    $old$  AND p.security_policy_status='approved' AND p.tls_required AND p.transport_security_mode='unencrypted'
  AND p.encryption_mode='none' AND coalesce(p.signing_mode,'none')='none'
  AND p.certificate_required IS FALSE AND p.certificate_id IS NULL AND p.receiver_certificate_id IS NULL$old$,
    $new$  AND p.security_policy_status='approved' AND p.tls_required
  AND CASE p.transport_security_mode
    WHEN 'unencrypted' THEN p.encryption_mode='none' AND coalesce(p.signing_mode,'none')='none'
      AND p.certificate_required IS FALSE AND p.certificate_id IS NULL AND p.receiver_certificate_id IS NULL
      AND gridex_registry_import.grid_owner_utilts_tls_v1(p.metadata)
    WHEN 'required_encrypted' THEN gridex_ediel_readiness.grid_owner_e73_smime_v1(p,r)
    ELSE false END$new$
   ]),
  ('gridex_ediel_readiness.verified_grid_owner_meter_v1(uuid,uuid,uuid,jsonb)',
   '8c4e144f16a4184681c3c3317f3134f94c9ade39fcaf2853758b5ced1439818b',
   'b55e207e5f133ab5b4538a4e5e06fda9fe11283583e04c03830b24accd834a0c',
   ARRAY[
    $old$   AND gridex_registry_import.grid_owner_utilts_tls_v1(p.metadata)
   AND gridex_ediel_readiness.legacy_utilts_pair_v1$old$,
    $new$   AND gridex_ediel_readiness.legacy_utilts_pair_v1$new$
   ]),
  ('gridex_utilts_binding.dgi_e73_guard_v1()',
   '813753cc73c921d1745ad08ed1bd9d2709ff2f159eb08a5ad133526785a148b2',
   'c13b0cb2577f45919887bcfd72aed984f839639424eacf74532d5e75336ef258',
   ARRAY[
    $old$            AND rp.receiver_email=OLD.receiver_email AND c.id=NEW.expected_receiver_certificate_id$old$,
    $new$            AND rp.receiver_email=OLD.receiver_email AND c.id=NEW.expected_receiver_certificate_id
            AND (OLD.environment<>'production' OR
              (rp.tls_required AND rp.encryption_mode='smime' AND rp.transport_security_mode='required_encrypted'
               AND rp.certificate_required AND rp.certificate_id=c.id AND rp.receiver_certificate_id=c.id
               AND rp.metadata ? 'bilateral_utilts_smime'))$new$
   ]),
  ('gridex_transport_exception.stage_v1(jsonb,jsonb)',
   '976c1573cc0053dc1e2ea4c6a822555fa92e491249db2f7deadca370e8e285bc',
   'cfdb3a841a6da01cbc4535567336ab30dbcfd4e4e3ea1cafb5699e693170b73d',
   ARRAY[
    $old$     OR i#>>'{binding,mimeMode}' IS DISTINCT FROM 'ediel-singlepart-base64'
     OR gridex_ediel_readiness.grid_owner_e73_delivery_v1(m,i#>>'{binding,from}') IS NOT TRUE$old$,
    $new$     OR gridex_ediel_readiness.grid_owner_e73_delivery_v1(m,i#>>'{binding,from}') IS NOT TRUE
     OR NOT EXISTS(SELECT FROM public.ediel_route_profiles p
       WHERE p.id=m.route_profile_id AND p.company_id=c AND p.communication_route_id=m.communication_route_id
         AND CASE p.encryption_mode
           WHEN 'none' THEN i#>>'{binding,mimeMode}'='ediel-singlepart-base64'
           WHEN 'smime' THEN i#>>'{binding,mimeMode}'='ediel-smime-enveloped'
             AND EXISTS(SELECT FROM public.ediel_certificates cert WHERE cert.id=p.receiver_certificate_id
               AND cert.id=p.certificate_id FOR SHARE)
           ELSE false END FOR SHARE)$new$
   ]),
  ('public.ediel_release_utilts_route_v1(uuid,uuid,uuid,integer,uuid,text)',
   '2fa37d6b50e40edf5bad79aa0731c16ebfb5cceb4a862adf6f2b5f6eb779e2bf',
   'f82a7f40abb32705829afa7d91227a1cef793f45af1ca917c6d9e849f7eabdf0',
   ARRAY[
    $old$  intended.transport_security_mode:='unencrypted';$old$,
    $new$  intended.transport_security_mode:=coalesce(p.transport_security_mode,'unencrypted');$new$,
    $old$  IF p_certificate_id IS NOT NULL OR p_certificate_problem IS NOT NULL
    OR coalesce(p.transport_security_mode,'unencrypted')<>'unencrypted' OR p.transport_profile_id IS NOT NULL$old$,
    $new$  IF p_certificate_id IS DISTINCT FROM p.receiver_certificate_id OR p_certificate_problem IS NOT NULL
    OR p.transport_profile_id IS NOT NULL$new$,
    $old$  encryption_mode=CASE WHEN network THEN 'none' ELSE 'smime' END,certificate_required=NOT network,allow_unencrypted_production=false,$old$,
    $new$  encryption_mode=CASE WHEN network THEN intended.encryption_mode ELSE 'smime' END,
  certificate_required=CASE WHEN network THEN intended.certificate_required ELSE true END,allow_unencrypted_production=false,$new$,
    $old$  transport_security_mode=CASE WHEN network THEN 'unencrypted' WHEN$old$,
    $new$  transport_security_mode=CASE WHEN network THEN intended.transport_security_mode WHEN$new$,
    $old$    'encryption_mode',CASE WHEN network THEN 'none' ELSE 'smime' END,'tls_required',p.tls_required)$old$,
    $new$    'encryption_mode',CASE WHEN network THEN intended.encryption_mode ELSE 'smime' END,'tls_required',p.tls_required)$new$
   ])
 ) AS edits(signature,before_sha,after_sha,parts)
 LOOP
  target:=item.signature::regprocedure;
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target) IS DISTINCT FROM item.before_sha
   THEN RAISE EXCEPTION 'ediel_grid_owner_transport_source_changed %',target USING ERRCODE='55000'; END IF;
  definition:=pg_get_functiondef(target);
  FOR i IN 1..cardinality(item.parts) BY 2 LOOP
   IF cardinality(string_to_array(definition,item.parts[i]))<>2
    THEN RAISE EXCEPTION 'ediel_grid_owner_transport_anchor_changed %',target USING ERRCODE='55000'; END IF;
   definition:=replace(definition,item.parts[i],item.parts[i+1]);
  END LOOP;
  EXECUTE definition;
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target) IS DISTINCT FROM item.after_sha
   THEN RAISE EXCEPTION 'ediel_grid_owner_transport_image_changed %',target USING ERRCODE='55000'; END IF;
 END LOOP;
END $migration$;

COMMIT;
