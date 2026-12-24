-- 1.16e. Ägarens beslut 2026-12-24: våra egna systemuppdateringar får inte spärra ett godkänt bolag.
--
-- * Varje ändring sparas fortfarande som en bild, och tidigare kontroller och provkörningar blir inaktuella som förut.
-- * Ändras bolagets egna uppgifter för produktion spärras bolaget: Ediel-id, adresser, rutter, brevlådor, certifikat
--   och aktörsuppgifter. En ändring som blandar egna uppgifter och systemets uppgifter spärrar också.
-- * Ändras bara systemets uppgifter spärras bolaget inte. Dit räknas också rutten till en nätägare och nätägarens
--   publika certifikat, som systemet hämtar ur registret när ett bolag får en kund i ett nytt nät.
-- * Ruttens mottagaradress räknas som en egen uppgift, även när den står på kommunikationsrutten. Undantaget är systemets
--   egen hämtning, och bara när adressen är den som registret har.
-- * Varje bild minns vilka egna uppgifter som ändrades i den. En egen ändring som görs medan bolaget är avstängt eller
--   pausat väntar därför tills bolaget godkänns på nytt, och spärrar när bolaget öppnas igen.
-- * Uppgifter för testmiljön spärrar inte produktionen.
-- * Ingen spärr hävs. Kontrollen av varje meddelande vid sändning är oförändrad.
-- * Sist sparas en bild för varje bolag som har ett produktionsläge, så att varje senare ändring av de nya fälten syns.
SET lock_timeout = '5s';

-- Funktionen som ersätts har två kända former: den som spärrade vid varje ändring (20260903162000) och den som aldrig
-- spärrade (20260930145202). Finns någon annan form stannar migreringen, så att en okänd ändring inte skrivs över.
DO $migration$
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = 'public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(uuid,uuid,text)'::regprocedure)
    NOT IN ('fa3c52d78347d7dfc7823886453a837d', '5fc99b3c1d7a45019ec048a1f8c209bb') THEN
    RAISE EXCEPTION 'configuration_snapshot_predecessor_required' USING ERRCODE = '55000';
  END IF;
END $migration$;

-- Ruttens mottagaradresser, med den som används vid sändning först. Rutten går före kommunikationsrutten.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.route_addresses_v1(p_smtp_to text, p_receiver_email text, p_target_email text, p_endpoint text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 WITH fields AS (SELECT min(n) AS n,lower(btrim(value)) AS address FROM unnest(ARRAY[p_smtp_to,p_receiver_email,p_target_email]) WITH ORDINALITY x(value,n) WHERE btrim(value)<>'' GROUP BY 2)
 SELECT CASE WHEN EXISTS(SELECT FROM fields) THEN (SELECT jsonb_agg(address ORDER BY n<>(SELECT min(n) FROM fields),address) FROM fields)
  WHEN btrim(p_endpoint)<>'' THEN jsonb_build_array(lower(btrim(p_endpoint))) ELSE '[]' END
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.route_addresses_v1(text,text,text,text) FROM PUBLIC, anon, authenticated, service_role;

-- Mottagarens publika certifikat, hämtat av systemet eller plattformens eget. Ett certifikat med privat nyckel är alltid bolagets eget.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.certificate_is_fetched_v1(c public.ediel_certificates) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce((c.company_id IS NULL OR c.source='expisoft_ldap') AND c.usage='outbound_recipient' AND NOT coalesce(c.is_private_material_available,false) AND NOT coalesce(c.has_private_material,false)
  AND c.p12_secret_reference IS NULL AND c.private_key_secret_reference IS NULL AND c.p12_secret_ref IS NULL AND c.private_key_secret_ref IS NULL AND c.p12_password_secret_ref IS NULL,false)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.certificate_is_fetched_v1(public.ediel_certificates) FROM PUBLIC, anon, authenticated, service_role;

-- Vilka egna uppgifter som ändrades i just den här bilden. NULL i bilder från före den här migreringen.
ALTER TABLE public.ediel_configuration_snapshots ADD COLUMN IF NOT EXISTS own_changes text[];
COMMENT ON COLUMN public.ediel_configuration_snapshots.own_changes IS 'Bolagets egna uppgifter som ändrades sedan bilden före. De väntar tills bolaget godkänns på nytt.';

-- En äldre bild saknar ruttens adresser och certifikatens märkning. Fälten tas då ur p_from, så att de i sig inte är en ändring.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.with_own_fields_v1(p_payload jsonb, p_from jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN p_payload IS NULL OR p_payload ? 'own_fields_version' THEN p_payload ELSE p_payload||(SELECT jsonb_object_agg(part.name,(SELECT coalesce(jsonb_agg(coalesce(f.item,'{}')||o.item),'[]')
   FROM jsonb_array_elements(coalesce(p_payload->part.name,'[]')) o(item) LEFT JOIN jsonb_array_elements(coalesce(p_from->part.name,'[]')) f(item) ON f.item->>'id'=o.item->>'id'))
  FROM (VALUES ('routes'),('certificates')) part(name)) END
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.with_own_fields_v1(jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Bilden som bolaget senast förbereddes eller sattes i drift med. Ett läge utan sparad kontroll räknas från den första bilden med alla fält.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.approved_snapshot_v1(p_company_id uuid) RETURNS public.ediel_configuration_snapshots
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT x.* FROM public.ediel_configuration_snapshots x LEFT JOIN public.ediel_production_state s ON s.company_id=x.company_id
  LEFT JOIN public.ediel_production_readiness_checks r ON r.id=s.readiness_check_id AND r.company_id=s.company_id
 WHERE x.company_id=p_company_id AND x.payload ? 'active_rule_packs' AND (x.id=r.configuration_snapshot_id OR x.payload ? 'own_fields_version')
 ORDER BY (x.id=r.configuration_snapshot_id) IS TRUE DESC,x.snapshot_version LIMIT 1
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.approved_snapshot_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Vilka av bolagets egna uppgifter som skiljer två bilder åt. Tom lista betyder att bara systemets uppgifter skiljer.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.own_configuration_changes_v1(p_company_id uuid, p_before jsonb, p_after jsonb) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 WITH
 -- Rutter som går till en verifierad mottagare i registret, med registrets id och subadress.
 registry AS (SELECT r.id::text AS id,lower(btrim(p.communication_address)) AS address FROM public.ediel_route_profiles r JOIN public.platform_actor_routes p ON p.id::text=r.metadata->>'platform_actor_route_id'
  WHERE r.company_id=p_company_id AND r.environment='production' AND p.environment='production' AND p.is_verified AND p.status='active'
   AND btrim(r.receiver_ediel_id) IN (btrim(p.party_id),btrim(p.interchange_party_id))
   AND nullif(btrim(coalesce(r.receiver_sub_address,r.receiver_subaddress)),'') IS NOT DISTINCT FROM nullif(btrim(p.subaddress),'')),
 rows AS (SELECT side.n,part.name,x.item->>'id' AS id,
   -- Märkningen läses ur varje bild. Ett eget certifikat som märks om räknas därför som borttaget.
   (x.item||CASE WHEN x.item->'receiver_certificate_fetched'='true' THEN '{"receiver_certificate_id":null}'::jsonb ELSE '{}' END)-ARRAY['receiver_certificate_fetched','fetched'] AS item
  FROM (VALUES (1,p_before),(2,p_after)) side(n,payload) CROSS JOIN (VALUES ('actor_profiles'),('routes'),('mailboxes'),('certificates')) part(name)
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(side.payload->part.name,'[]')) x(item)
  WHERE x.item->>'environment' IS DISTINCT FROM 'test' AND (part.name='certificates' AND x.item->'fetched'='true') IS NOT TRUE),
 -- Avsändare som bolaget redan använde.
 senders AS (SELECT item->>'ediel_id' AS id FROM rows WHERE n=1 AND name='actor_profiles' UNION SELECT item->>'sender_ediel_id' FROM rows WHERE n=1 AND name='routes'),
 pairs AS (SELECT coalesce(b.name,a.name) AS name,coalesce(b.id,a.id) AS id,b.item AS b,a.item AS a
  FROM (SELECT * FROM rows WHERE n=1) b FULL JOIN (SELECT * FROM rows WHERE n=2) a ON a.name=b.name AND a.id=b.id),
 changed AS (
  SELECT 'company' AS name WHERE (p_before->'company')-ARRAY['test_ediel_id','test_application_reference','test_sender_sub_address','test_mailbox','primary_test_route_id']
   IS DISTINCT FROM (p_after->'company')-ARRAY['test_ediel_id','test_application_reference','test_sender_sub_address','test_mailbox','primary_test_route_id']
  UNION SELECT p.name FROM pairs p LEFT JOIN registry g ON p.name='routes' AND g.id=p.id WHERE p.b IS DISTINCT FROM p.a AND NOT (g.id IS NOT NULL AND p.a IS NOT NULL AND CASE
   -- Rutten fanns: bara mottagaren, dess adress och om rutten är på hör till registret. Avsändare, brevlåda, transport och eget certifikat är bolagets.
   WHEN p.b IS NOT NULL THEN p.a-ARRAY['receiver_ediel_id','receiver_subaddress','receiver_addresses','is_active','is_enabled'] = p.b-ARRAY['receiver_ediel_id','receiver_subaddress','receiver_addresses','is_active','is_enabled']
    -- En ny adress måste vara registrets.
    AND (p.a->'receiver_addresses'=p.b->'receiver_addresses' OR p.a->'receiver_addresses'->>0 IN (g.address,p.b->'receiver_addresses'->>0)
     AND NOT EXISTS(SELECT FROM jsonb_array_elements_text(p.a->'receiver_addresses') x(address) WHERE x.address IS DISTINCT FROM g.address AND NOT p.b->'receiver_addresses' ? x.address))
   -- Ny rutt: avsändaren ska vara en som bolaget redan använde, adressen registrets, och inget annat eget får följa med.
   ELSE p.a->>'sender_ediel_id' IN (SELECT id FROM senders) AND p.a->'receiver_addresses'=jsonb_build_array(g.address) AND p.a->>'transport_profile_id' IS NULL AND p.a->>'mailbox_id' IS NULL
    AND p.a->>'certificate_id' IS NULL AND p.a->>'receiver_certificate_id' IS NULL END IS TRUE))
 SELECT coalesce(array_agg(name ORDER BY name),'{}') FROM changed
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Egna ändringar som ingen har godkänt: gjorda efter den godkända bilden och fortfarande annorlunda än i den.
-- Bara skillnaden mot den godkända bilden räcker inte, för den kan bero på att registret har ändrats sedan dess.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.pending_own_changes_v1(p_company_id uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE approved public.ediel_configuration_snapshots%rowtype; first_payload jsonb; latest jsonb; made text[];
BEGIN
 approved:=gridex_ediel_readiness.approved_snapshot_v1(p_company_id);
 IF approved.id IS NULL THEN RETURN '{}'; END IF;
 SELECT array_agg(DISTINCT c.name) INTO made FROM public.ediel_configuration_snapshots x CROSS JOIN LATERAL unnest(x.own_changes) c(name)
  WHERE x.company_id=p_company_id AND x.snapshot_version>approved.snapshot_version;
 IF made IS NULL THEN RETURN '{}'; END IF;
 SELECT x.payload INTO first_payload FROM public.ediel_configuration_snapshots x WHERE x.company_id=p_company_id AND x.payload ? 'own_fields_version' ORDER BY x.snapshot_version LIMIT 1;
 SELECT x.payload INTO latest FROM public.ediel_configuration_snapshots x WHERE x.company_id=p_company_id AND x.payload ? 'active_rule_packs' ORDER BY x.snapshot_version DESC LIMIT 1;
 RETURN ARRAY(SELECT d.name FROM unnest(gridex_ediel_readiness.own_configuration_changes_v1(p_company_id,gridex_ediel_readiness.with_own_fields_v1(approved.payload,first_payload),latest)) d(name)
  WHERE d.name=ANY(made) ORDER BY 1);
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.pending_own_changes_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(p_company_id uuid, p_actor_user_id uuid, p_reason text) RETURNS public.ediel_configuration_snapshots
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare
  v_company public.companies%rowtype;
  v_payload jsonb;
  v_hash text;
  v_next_version bigint;
  v_snapshot public.ediel_configuration_snapshots%rowtype;
  v_previous public.ediel_configuration_snapshots%rowtype;
  v_changed text[];
  v_approved public.ediel_configuration_snapshots%rowtype;
  v_state_version bigint;
begin
  if p_company_id is null then raise exception 'company_id_required'; end if;
  select * into v_company from public.companies where id = p_company_id for update;
  if not found then raise exception 'tenant_not_found'; end if;

  v_payload := jsonb_build_object(
    'company', jsonb_build_object(
      'id', v_company.id,
      'actor_role', coalesce(v_company.actor_role, nullif(to_jsonb(v_company)->>'market_role', '')),
      'test_ediel_id', v_company.test_ediel_id,
      'production_ediel_id', v_company.production_ediel_id,
      'brp_ediel_id', v_company.brp_ediel_id,
      'test_application_reference', v_company.test_application_reference,
      'production_application_reference', v_company.production_application_reference,
      'test_sender_sub_address', v_company.test_sender_sub_address,
      'production_sender_sub_address', v_company.production_sender_sub_address,
      'test_mailbox', v_company.test_mailbox,
      'production_mailbox', v_company.production_mailbox,
      'primary_test_route_id', v_company.ediel_primary_test_route_profile_id,
      'primary_production_route_id', v_company.ediel_primary_production_route_profile_id
    ),
    'actor_profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'environment', a.environment,
        'actor_role', coalesce(a.actor_role, a.role),
        'ediel_id', coalesce(a.actor_ediel_id, a.ediel_id),
        'sender_subaddress', coalesce(a.sender_sub_address, a.sender_subaddress),
        'receiver_subaddress', coalesce(a.receiver_sub_address, a.receiver_subaddress),
        'application_reference', coalesce(a.application_reference, a.default_application_reference),
        'mailbox', a.mailbox,
        'brp_ediel_id', a.brp_ediel_id,
        'is_active', a.is_active
      ) order by a.environment, a.id)
      from public.ediel_actor_settings a
      where a.company_id = p_company_id
    ), '[]'::jsonb),
    'routes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'environment', r.environment,
        'route_type', r.route_type,
        'sender_ediel_id', r.sender_ediel_id,
        'sender_subaddress', coalesce(r.sender_sub_address, r.sender_subaddress),
        'receiver_ediel_id', r.receiver_ediel_id,
        'receiver_subaddress', coalesce(r.receiver_sub_address, r.receiver_subaddress),
        'mailbox_id', r.mailbox_id,
        'transport_profile_id', r.transport_profile_id,
        'certificate_id', r.certificate_id,
        'receiver_certificate_id', r.receiver_certificate_id,
        'receiver_certificate_fetched', coalesce((select gridex_ediel_readiness.certificate_is_fetched_v1(c) from public.ediel_certificates c
          where c.id = r.receiver_certificate_id and (c.company_id is null or c.company_id = p_company_id)), false),
        'receiver_addresses', gridex_ediel_readiness.route_addresses_v1(r.smtp_to, r.receiver_email, cr.target_email, cr.endpoint),
        'is_active', r.is_active,
        'is_enabled', r.is_enabled
      ) order by r.environment, r.id)
      from public.ediel_route_profiles r
      left join public.communication_routes cr on cr.id = r.communication_route_id
      where r.company_id = p_company_id
    ), '[]'::jsonb),
    'mailboxes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'environment', m.environment,
        'mailbox_name', m.mailbox_name,
        'email_address', m.email_address,
        'imap_host', m.imap_host,
        'imap_port', m.imap_port,
        'provider', m.provider,
        'mailbox_type', m.mailbox_type,
        'is_active', m.is_active,
        'is_shared_platform_mailbox', m.is_shared_platform_mailbox,
        'secret_reference_present', m.secret_reference is not null
      ) order by m.environment, m.id)
      from public.ediel_mailboxes m
      where m.company_id = p_company_id
    ), '[]'::jsonb),
    'certificates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'fingerprint', c.certificate_fingerprint,
        'valid_from', c.certificate_valid_from,
        'valid_to', c.certificate_valid_to,
        'encryption_status', c.encryption_status,
        -- Ett certifikat som en rutt pekar ut som certificate_id är alltid bolagets eget, oavsett märkning.
        'fetched', gridex_ediel_readiness.certificate_is_fetched_v1(c) and not exists (
          select 1 from public.ediel_route_profiles r where r.company_id = p_company_id and r.certificate_id = c.id),
        'status', c.status
      ) order by c.id)
      from public.ediel_certificates c
      where c.company_id = p_company_id
    ), '[]'::jsonb),
    'active_test_configurations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'environment', tc.environment,
        'test_suite', tc.test_suite,
        'actor_role', tc.actor_role,
        'message_family', tc.message_family,
        'setup_package', tc.setup_package,
        'status', tc.status
      ) order by tc.environment, tc.test_suite, tc.actor_role, tc.message_family, tc.setup_package)
      from public.ediel_active_test_configurations tc
      where tc.company_id = p_company_id and tc.status = 'active'
    ), '[]'::jsonb),
    'active_rule_versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rv.id,
        'rule_key', rv.rule_key,
        'version_code', rv.version_code,
        'schema_version', rv.schema_version,
        'environment', rv.environment,
        'message_family', rv.message_family,
        'message_code', rv.message_code,
        'business_process', rv.business_process,
        'source_version', rv.source_version,
        'status', rv.status,
        'is_active', rv.is_active
      ) order by rv.rule_key, rv.version_code, rv.id)
      from public.ediel_rule_versions rv
      where coalesce(rv.is_active, false) = true
        and coalesce(rv.status, 'active') = 'active'
    ), '[]'::jsonb),
    'active_rule_packs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rp.id,
        'market', rp.market,
        'family', rp.family,
        'guide_version', rp.guide_version,
        'guide_revision', rp.guide_revision,
        'unh_association_code', rp.unh_association_code,
        'valid_from', rp.valid_from,
        'valid_to', rp.valid_to,
        'status', rp.status,
        'source_hash', rp.source_hash,
        'field_matrix_version', rp.field_matrix_version,
        'code_list_versions', rp.code_list_versions
      ) order by rp.market, rp.family, rp.guide_version, rp.guide_revision, rp.id)
      from public.ediel_rule_packs rp
      where rp.status = 'active'
    ), '[]'::jsonb),
    'enabled_message_profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', mp.id,
        'rule_pack_id', mp.rule_pack_id,
        'message_code', mp.message_code,
        'transaction_subtype', mp.transaction_subtype,
        'direction', mp.direction,
        'business_process', mp.business_process,
        'phase', mp.phase,
        'profile_key', mp.profile_key,
        'profile', mp.profile,
        'is_enabled', mp.is_enabled
      ) order by mp.rule_pack_id, mp.message_code, mp.transaction_subtype, mp.direction, mp.profile_key, mp.id)
      from public.ediel_message_profiles mp
      where mp.is_enabled = true
    ), '[]'::jsonb),
    'active_tenant_rule_profile_versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rpv.id,
        'rule_profile_id', rpv.rule_profile_id,
        'profile_key', rpv.profile_key,
        'version', rpv.version,
        'status', rpv.status,
        'checksum', rpv.checksum,
        'source_revision', rpv.source_revision,
        'rules', rpv.rules
      ) order by rpv.profile_key, rpv.version, rpv.id)
      from public.ediel_rule_profile_versions rpv
      where rpv.company_id = p_company_id and rpv.status = 'active'
    ), '[]'::jsonb),
    'engine_version', 'canonical-evidence-v3',
    'own_fields_version', 2
  );

  v_hash := encode(digest(convert_to(v_payload::text, 'utf8'), 'sha256'), 'hex');
  -- Den senaste bilden av hela bolaget. En bild som ett rolltest sparat har andra fält och räknas inte.
  select * into v_previous
  from public.ediel_configuration_snapshots
  where company_id = p_company_id and payload ? 'active_rule_packs'
  order by snapshot_version desc
  limit 1;

  if v_previous.payload = v_payload then
    v_snapshot := v_previous;
    v_hash := v_previous.configuration_hash;
  else
    if v_previous.id is not null then
      v_changed := gridex_ediel_readiness.own_configuration_changes_v1(p_company_id, gridex_ediel_readiness.with_own_fields_v1(v_previous.payload, v_payload), v_payload);
      -- Första bilden efter migreringen. Äldre bilder minns inte sina ändringar, så allt sedan godkännandet jämförs en gång.
      if not v_previous.payload ? 'own_fields_version' then
        v_approved := gridex_ediel_readiness.approved_snapshot_v1(p_company_id);
        if v_approved.id is not null then
          v_changed := array(select distinct c.name from unnest(v_changed
            || gridex_ediel_readiness.own_configuration_changes_v1(p_company_id, gridex_ediel_readiness.with_own_fields_v1(v_approved.payload, v_payload), v_payload)) c(name) order by 1);
        end if;
      end if;
    end if;

    select coalesce(max(snapshot_version), 0) + 1 into v_next_version
    from public.ediel_configuration_snapshots
    where company_id = p_company_id;

    -- Uppgifterna kan gå tillbaka till ett tidigare läge. Det är en ny bild med ett eget nummer, annars vore den
    -- senaste bilden för alltid en annan än den gällande och bolaget kunde aldrig godkännas.
    if exists (select 1 from public.ediel_configuration_snapshots where company_id = p_company_id and configuration_hash = v_hash) then
      v_hash := encode(digest(convert_to(v_payload::text || ':' || v_next_version::text, 'utf8'), 'sha256'), 'hex');
    end if;

    insert into public.ediel_configuration_snapshots(
      company_id, snapshot_version, actor_role, test_ediel_id, production_ediel_id,
      test_brp_ediel_id, production_brp_ediel_id,
      test_application_reference, production_application_reference,
      primary_test_route_id, primary_production_route_id, payload, configuration_hash,
      reason, created_by, own_changes
    ) values (
      p_company_id,
      v_next_version,
      coalesce(v_company.actor_role, nullif(to_jsonb(v_company)->>'market_role', '')),
      v_company.test_ediel_id,
      v_company.production_ediel_id,
      v_company.brp_ediel_id,
      v_company.brp_ediel_id,
      v_company.test_application_reference,
      v_company.production_application_reference,
      v_company.ediel_primary_test_route_profile_id,
      v_company.ediel_primary_production_route_profile_id,
      v_payload,
      v_hash,
      coalesce(nullif(btrim(p_reason), ''), 'configuration_changed'),
      p_actor_user_id,
      v_changed
    ) returning * into v_snapshot;

    -- Exactly one durable readiness revalidation job per immutable snapshot.
    insert into public.company_provisioning_jobs(
      company_id,
      job_key,
      status,
      idempotency_key,
      available_at,
      last_error_details
    ) values (
      p_company_id,
      'ediel_readiness_revalidate',
      'pending',
      v_snapshot.id::text,
      now(),
      '{}'::jsonb
    )
    on conflict (company_id, job_key, idempotency_key) do nothing;

    update public.ediel_test_runs
    set is_stale = true,
        stale_reason = 'configuration_changed',
        stale_at = now()
    where company_id = p_company_id
      and completed_at is not null
      and configuration_snapshot_id is distinct from v_snapshot.id;

    update public.actor_test_results
    set is_stale = true,
        stale_reason = 'configuration_changed',
        updated_at = now()
    where company_id = p_company_id
      and configuration_snapshot_id is distinct from v_snapshot.id;

    update public.ediel_production_readiness_checks
    set is_stale = true,
        stale_reason = 'configuration_changed'
    where company_id = p_company_id
      and configuration_snapshot_id is distinct from v_snapshot.id;

    update public.ediel_go_live_events
    set is_stale = true,
        stale_reason = 'configuration_changed'
    where company_id = p_company_id
      and event_type = 'production_dry_run'
      and configuration_snapshot_id is distinct from v_snapshot.id;

    update public.ediel_production_state
    set configuration_snapshot_id = v_snapshot.id,
        updated_at = now()
    where company_id = p_company_id;
  end if;

  -- Våra egna systemuppdateringar (regelversioner, regelpaket, meddelandeprofiler och nätägarregistret) spärrar inte
  -- ett godkänt bolag. Ändras något av bolagets egna uppgifter spärras det, även om systemets uppgifter ändras samtidigt.
  -- Ett pausat bolag förblir pausat, och ändringen visas vid Återuppta. Ett bolag vars status redan stoppar produktion
  -- rörs inte nu, men ändringen väntar i bilden och spärrar när bolaget öppnas igen.
  select state_version into v_state_version from public.ediel_production_state where company_id = p_company_id and state in ('prepared', 'live');
  if v_state_version is not null and v_company.status in ('onboarding', 'active', 'paused') then
    v_changed := gridex_ediel_readiness.pending_own_changes_v1(p_company_id);
    if cardinality(v_changed) > 0 then
      perform public.canonical_transition_ediel_production_v1_unchecked(
        p_company_id, 'blocked', null, v_snapshot.id, null, null, 'configuration_changed', p_actor_user_id,
        'configuration-changed:' || v_snapshot.id::text || ':' || v_state_version::text
      );
      insert into public.ediel_go_live_events(
        company_id, event_type, to_status, reason, actor_user_id, configuration_snapshot_id, configuration_hash, metadata
      ) values (
        p_company_id, 'configuration_change_blocked', 'blocked', 'configuration_changed', p_actor_user_id, v_snapshot.id, v_hash,
        jsonb_build_object('changed', to_jsonb(v_changed), 'previousSnapshotId', v_previous.id, 'source', p_reason)
      );
    end if;
  end if;

  return v_snapshot;
end;
$$;

REVOKE ALL ON FUNCTION public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(uuid,uuid,text) FROM PUBLIC, anon, authenticated;

-- Kontrollen före godkännandet jämför med den senaste bilden av hela bolaget, inte med en bild från ett rolltest.
DO $migration$
DECLARE
  target CONSTANT regprocedure := 'public.canonical_company_readiness(uuid,uuid,uuid,uuid,text)'::regprocedure;
  old_text CONSTANT text := E'  from public.ediel_configuration_snapshots\n  where company_id = p_company_id\n  order by snapshot_version desc';
  new_text CONSTANT text := E'  from public.ediel_configuration_snapshots\n  where company_id = p_company_id and payload ? \'active_rule_packs\'\n  order by snapshot_version desc';
  definition text := pg_catalog.pg_get_functiondef(target);
BEGIN
  IF position(new_text IN definition) > 0 THEN RETURN; END IF;
  IF (length(definition) - length(replace(definition, old_text, ''))) / length(old_text) <> 1 THEN
    RAISE EXCEPTION 'company_readiness_predecessor_required' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, old_text, new_text);
END $migration$;

-- Adressen på kommunikationsrutten används vid sändning och sparas därför i bilden, för varje bolag som har en rutt dit.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.communication_route_address_changed_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE company uuid;
BEGIN
 FOR company IN SELECT DISTINCT r.company_id FROM public.ediel_route_profiles r WHERE r.communication_route_id=new.id AND r.company_id IS NOT NULL ORDER BY r.company_id LOOP
  PERFORM public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(company,auth.uid(),'communication_routes_changed');
 END LOOP;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.communication_route_address_changed_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS canonical_snapshot_communication_routes ON public.communication_routes;
CREATE TRIGGER canonical_snapshot_communication_routes AFTER UPDATE OF target_email, endpoint ON public.communication_routes
FOR EACH ROW WHEN (old.target_email IS DISTINCT FROM new.target_email OR old.endpoint IS DISTINCT FROM new.endpoint)
EXECUTE FUNCTION gridex_ediel_readiness.communication_route_address_changed_v1();

-- Ett bolag som öppnas igen jämförs direkt med den godkända bilden, innan något kan sändas.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.company_reopened_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=new.id AND s.state IN ('prepared','live')) THEN
  PERFORM public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(new.id,auth.uid(),'company_reopened');
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.company_reopened_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS ediel_configuration_compared_on_reopen ON public.companies;
CREATE TRIGGER ediel_configuration_compared_on_reopen AFTER UPDATE OF status ON public.companies
FOR EACH ROW WHEN (new.status IN ('onboarding','active','paused') AND old.status IS DISTINCT FROM new.status AND (old.status IN ('onboarding','active','paused')) IS NOT TRUE)
EXECUTE FUNCTION gridex_ediel_readiness.company_reopened_v1();

-- En bild med de nya fälten för varje bolag som har ett produktionsläge. Fälten i sig spärrar ingen, men en egen ändring
-- som gjorts efter godkännandet och som den gamla bilden kan visa spärrar.
DO $migration$
DECLARE company uuid;
BEGIN
  FOR company IN SELECT s.company_id FROM public.ediel_production_state s ORDER BY s.company_id LOOP
    PERFORM public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(company, NULL, 'own_fields_added');
  END LOOP;
END $migration$;
