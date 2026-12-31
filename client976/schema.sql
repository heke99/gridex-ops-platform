CREATE TABLE public.platform_actor_identifiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid NOT NULL,
    identifier_type text NOT NULL,
    identifier_value text NOT NULL,
    id_code_qualifier text,
    id_code_responsible text,
    source text DEFAULT 'companies_xml'::text NOT NULL,
    is_verified boolean DEFAULT false NOT NULL,
    valid_from date,
    valid_to date,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.platform_actor_certificates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid,
    ediel_id text,
    environment text DEFAULT 'production'::text NOT NULL,
    certificate_type text DEFAULT 'smime'::text NOT NULL,
    purpose text DEFAULT 'encryption'::text NOT NULL,
    subject text,
    issuer text,
    serial_number text,
    fingerprint_sha256 text,
    valid_from timestamp with time zone,
    valid_to timestamp with time zone,
    status text DEFAULT 'unknown'::text NOT NULL,
    source text DEFAULT 'auto_readiness'::text NOT NULL,
    source_url text,
    raw_certificate_pem text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_checked_at timestamp with time zone,
    next_check_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_actor_certificates_certificate_type_check CHECK ((certificate_type = ANY (ARRAY['smime'::text, 'cms'::text, 'x509'::text, 'unknown'::text]))),
    CONSTRAINT platform_actor_certificates_environment_check CHECK ((environment = ANY (ARRAY['test'::text, 'production'::text]))),
    CONSTRAINT platform_actor_certificates_purpose_check CHECK ((purpose = ANY (ARRAY['encryption'::text, 'signing'::text, 'transport'::text, 'unknown'::text]))),
    CONSTRAINT platform_actor_certificates_status_check CHECK ((status = ANY (ARRAY['valid'::text, 'expires_soon'::text, 'expired'::text, 'missing'::text, 'mismatch'::text, 'invalid'::text, 'unknown'::text])))
);
CREATE TABLE public.platform_actor_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid NOT NULL,
    actor_role text NOT NULL,
    role_source text DEFAULT 'companies_xml'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.platform_actor_routes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid NOT NULL,
    message_family text NOT NULL,
    application_reference text,
    environment text DEFAULT 'production'::text NOT NULL,
    subaddress text,
    communication_type text,
    communication_address text,
    edi_charset text,
    edi_syntax text,
    party_id text,
    party_id_qualifier text,
    party_id_responsible text,
    interchange_party_id text,
    interchange_id_qualifier text,
    requires_poa boolean DEFAULT true NOT NULL,
    is_verified boolean DEFAULT false NOT NULL,
    auto_send_allowed boolean DEFAULT false NOT NULL,
    status text DEFAULT 'needs_review'::text NOT NULL,
    valid_from date,
    valid_to date,
    source text DEFAULT 'companies_xml'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    registry_market text,
    CONSTRAINT platform_actor_routes_environment_check CHECK ((environment = ANY (ARRAY['test'::text, 'production'::text]))),
    CONSTRAINT platform_actor_routes_registry_market_check CHECK ((registry_market = ANY (ARRAY['EL'::text, 'GAS'::text]))),
    CONSTRAINT platform_actor_routes_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'needs_review'::text, 'blocked'::text])))
);
CREATE TABLE public.platform_market_actors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    normalized_name text GENERATED ALWAYS AS (lower(regexp_replace(COALESCE(name, ''::text), '\s+'::text, ' '::text, 'g'::text))) STORED,
    country_code text DEFAULT 'SE'::text NOT NULL,
    org_number text,
    legal_name text,
    status text DEFAULT 'active'::text NOT NULL,
    match_status text DEFAULT 'needs_review'::text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    source_reference text,
    visible_to_tenants boolean DEFAULT false NOT NULL,
    verified_at timestamp with time zone,
    verified_by uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    imported_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    not_seen_in_latest_import boolean DEFAULT false NOT NULL,
    last_seen_in_import_at timestamp with time zone,
    registry_import_status text DEFAULT 'unknown'::text NOT NULL,
    CONSTRAINT platform_market_actors_match_status_check CHECK ((match_status = ANY (ARRAY['verified'::text, 'strong_suggestion'::text, 'needs_review'::text]))),
    CONSTRAINT platform_market_actors_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'deprecated'::text, 'blocked'::text, 'needs_review'::text])))
);
CREATE UNIQUE INDEX platform_actor_certificates_actor_fingerprint_uidx ON public.platform_actor_certificates USING btree (actor_id, environment, purpose, fingerprint_sha256) WHERE (fingerprint_sha256 IS NOT NULL);
CREATE UNIQUE INDEX platform_actor_identifiers_uidx ON public.platform_actor_identifiers USING btree (identifier_type, identifier_value);
CREATE UNIQUE INDEX platform_actor_roles_uidx ON public.platform_actor_roles USING btree (actor_id, actor_role);
CREATE VIEW public.actor_electricity_scope_classification_v WITH (security_invoker='true') AS
 WITH role_summary AS (
         SELECT r.actor_id,
            array_agg(DISTINCT lower(r.actor_role) ORDER BY (lower(r.actor_role))) AS roles,
            bool_or((lower(r.actor_role) = ANY (ARRAY['grid_owner'::text, 'network_owner'::text, 'netowner'::text, 'dso'::text, 'distribution_system_operator'::text, 'nätägare'::text, 'elnatsforetag'::text, 'elnätsföretag'::text]))) AS has_grid_owner_role,
            bool_or((lower(r.actor_role) = ANY (ARRAY['electricity_supplier'::text, 'power_supplier'::text, 'supplier'::text, 'elhandelsbolag'::text, 'elleverantor'::text, 'elleverantör'::text]))) AS has_electricity_supplier_role,
            bool_or((lower(r.actor_role) = ANY (ARRAY['system_supplier'::text, 'systemleverantor'::text, 'systemleverantör'::text]))) AS has_system_supplier_role,
            bool_or((lower(r.actor_role) = ANY (ARRAY['energy_service_company'::text, 'energyservicecompany'::text, 'esp'::text, 'asp'::text]))) AS has_energy_service_role,
            bool_or((lower(r.actor_role) = ANY (ARRAY['balance_responsible'::text, 'balanceresponsible'::text, 'balance_responsible_party'::text, 'balanceresponsibleparty'::text, 'brp'::text, 'bsp'::text, 'balansansvarig'::text]))) AS has_balance_role,
            bool_or((lower(r.actor_role) = ANY (ARRAY['gas_grid_owner'::text, 'gas_owner'::text, 'gas_network_owner'::text, 'gas_distribution_system_operator'::text, 'gasnat'::text, 'gasnät'::text]))) AS has_gas_role
           FROM public.platform_actor_roles r
          WHERE (COALESCE(r.is_active, true) = true)
          GROUP BY r.actor_id
        ), actor_ids AS (
         SELECT i.actor_id,
            max(i.identifier_value) FILTER (WHERE (lower(i.identifier_type) = ANY (ARRAY['edielid'::text, 'ediel_id'::text, 'ediel'::text]))) AS ediel_id,
            max(i.identifier_value) FILTER (WHERE (lower(i.identifier_type) = ANY (ARRAY['orgno'::text, 'org_number'::text, 'orgnr'::text]))) AS org_number,
            max(i.identifier_value) FILTER (WHERE (lower(i.identifier_type) = ANY (ARRAY['eic'::text, 'eic_code'::text]))) AS eic
           FROM public.platform_actor_identifiers i
          GROUP BY i.actor_id
        ), route_scope AS (
         SELECT r.actor_id,
            bool_or(((upper(r.message_family) = ANY (ARRAY['PRODAT'::text, 'UTILTS'::text])) AND (COALESCE(r.status, ''::text) = 'active'::text))) AS has_electricity_route,
            bool_or(((upper(COALESCE(r.subaddress, ''::text)) = 'GAS'::text) OR (upper(COALESCE(r.application_reference, ''::text)) ~~ '%GAS%'::text) OR (COALESCE((r.metadata ->> 'scope'::text), ''::text) = ANY (ARRAY['gas'::text, 'gas_grid'::text])))) AS has_gas_route
           FROM public.platform_actor_routes r
          GROUP BY r.actor_id
        ), classified AS (
         SELECT a.id AS platform_market_actor_id,
            a.name AS actor_name,
            a.legal_name,
            COALESCE(ai.org_number, a.org_number) AS org_number,
            ai.ediel_id,
            ai.eic,
            COALESCE(rs.roles, '{}'::text[]) AS roles,
            COALESCE(rs.has_grid_owner_role, false) AS has_grid_owner_role,
            COALESCE(rs.has_electricity_supplier_role, false) AS has_electricity_supplier_role,
            COALESCE(rs.has_system_supplier_role, false) AS has_system_supplier_role,
            COALESCE(rs.has_energy_service_role, false) AS has_energy_service_role,
            COALESCE(rs.has_balance_role, false) AS has_balance_role,
            (COALESCE(rs.has_gas_role, false) OR COALESCE(route_scope.has_gas_route, false) OR (lower(((COALESCE(a.name, ''::text) || ' '::text) || COALESCE(a.legal_name, ''::text))) ~ '(^|[^a-zåäö0-9])(gas|gasnät|gasnat)([^a-zåäö0-9]|$)'::text)) AS is_gas_actor,
            (lower(((COALESCE(a.name, ''::text) || ' '::text) || COALESCE(a.legal_name, ''::text))) ~ '(^|[^a-zåäö0-9])(dummy|test|testaktör|testaktor|testsystem)([^a-zåäö0-9]|$)'::text) AS is_dummy_or_test_actor,
            COALESCE(route_scope.has_electricity_route, false) AS has_electricity_route
           FROM (((public.platform_market_actors a
             LEFT JOIN role_summary rs ON ((rs.actor_id = a.id)))
             LEFT JOIN actor_ids ai ON ((ai.actor_id = a.id)))
             LEFT JOIN route_scope ON ((route_scope.actor_id = a.id)))
        )
 SELECT platform_market_actor_id,
    actor_name,
    legal_name,
    org_number,
    ediel_id,
    eic,
    roles,
    has_grid_owner_role,
    has_electricity_supplier_role,
    has_system_supplier_role,
    has_energy_service_role,
    has_balance_role,
    is_gas_actor,
    is_dummy_or_test_actor,
    has_electricity_route,
    (has_system_supplier_role AND (NOT has_grid_owner_role) AND (NOT has_electricity_supplier_role)) AS is_system_supplier_only,
    (has_grid_owner_role AND (NOT is_gas_actor) AND (NOT is_dummy_or_test_actor) AND (NOT (has_system_supplier_role AND (NOT has_grid_owner_role) AND (NOT has_electricity_supplier_role)))) AS is_electricity_grid_owner_scope,
        CASE
            WHEN is_dummy_or_test_actor THEN 'dummy_or_test_excluded'::text
            WHEN is_gas_actor THEN 'gas_grid_owner'::text
            WHEN has_grid_owner_role THEN 'electricity_grid_owner'::text
            WHEN has_electricity_supplier_role THEN 'electricity_supplier'::text
            WHEN has_system_supplier_role THEN 'system_supplier'::text
            WHEN has_energy_service_role THEN 'energy_service_company'::text
            WHEN has_balance_role THEN 'balance_responsible'::text
            ELSE 'other'::text
        END AS primary_role_group,
        CASE
            WHEN is_dummy_or_test_actor THEN 'excluded_from_electricity_scope'::text
            WHEN is_gas_actor THEN 'excluded_from_electricity_scope'::text
            WHEN has_grid_owner_role THEN 'in_electricity_supplier_switch_scope'::text
            ELSE 'separate_role_scope'::text
        END AS electricity_scope_status
   FROM classified c;
CREATE FUNCTION pg_temp.similar_xml(aid uuid,item jsonb,role text,market text,cert jsonb default null) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_identifier_type text:='EdielId'; v_identifier_value text:=item->>'edielId';
 p_source_kind text:='companies_xml'; run_id uuid:=gen_random_uuid();v_source_hash text:=repeat('1',64);certificate_hash text:=cert->>'fingerprintSha256';
BEGIN
UPDATE public.platform_market_actors SET name=CASE WHEN market='EL' THEN item->>'name' ELSE name END,legal_name=CASE WHEN market='EL' THEN coalesce(item->>'legalName',item->>'name') ELSE legal_name END,org_number=coalesce(org_number,nullif(item->>'orgNumber','')),country_code=coalesce(nullif(item->>'countryCode',''),country_code),source_reference=CASE WHEN market='EL' THEN run_id::text ELSE source_reference END,not_seen_in_latest_import=false,last_seen_in_import_at=now(),registry_import_status='updated',metadata=metadata||CASE WHEN market='EL' THEN jsonb_build_object('market',market,'roles',item->'roles','sourceRecord',item->'raw','importRunId',run_id) ELSE '{}'::jsonb END,visible_to_tenants=visible_to_tenants,updated_at=now() WHERE id=aid AND market='EL';
INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,source,is_verified,metadata) VALUES(aid,v_identifier_type,v_identifier_value,'xml_import',p_source_kind='companies_xml',jsonb_build_object('importRunId',run_id,'sourceSha256',v_source_hash)) ON CONFLICT(identifier_type,identifier_value) DO UPDATE SET source=excluded.source,is_verified=CASE WHEN excluded.is_verified THEN true ELSE public.platform_actor_identifiers.is_verified END,metadata=public.platform_actor_identifiers.metadata||excluded.metadata,updated_at=now() WHERE public.platform_actor_identifiers.actor_id=excluded.actor_id;
INSERT INTO public.platform_actor_roles(actor_id,actor_role,role_source,is_active,metadata) VALUES(aid,role,'xml_import',market='EL',jsonb_build_object('importRunId',run_id,'market',market)) ON CONFLICT(actor_id,actor_role) DO UPDATE SET role_source=excluded.role_source,is_active=excluded.is_active,metadata=public.platform_actor_roles.metadata||excluded.metadata,updated_at=now() WHERE market='EL';
 IF cert IS NOT NULL THEN
 INSERT INTO public.platform_actor_certificates(actor_id,ediel_id,environment,purpose,certificate_type,subject,issuer,serial_number,fingerprint_sha256,valid_from,valid_to,status,source,raw_certificate_pem,metadata,last_checked_at,next_check_at) VALUES(aid,item->>'edielId',cert->>'environment',cert->>'purpose','smime',cert->>'subject',cert->>'issuer',cert->>'serialNumber',certificate_hash,(cert->>'validFrom')::timestamptz,(cert->>'validTo')::timestamptz,'unknown','xml_import',cert->>'pem',coalesce(cert->'metadata','{}')||jsonb_build_object('importRunId',run_id,'sourceSha256',v_source_hash,'issuerTrust','unverified'),now(),now()) ON CONFLICT(actor_id,environment,purpose,fingerprint_sha256) WHERE fingerprint_sha256 IS NOT NULL DO NOTHING;
 END IF;
END $$;