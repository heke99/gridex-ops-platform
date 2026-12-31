CREATE TABLE public.ediel_certificate_directory_cache (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    party_id uuid,
    company_id uuid,
    smtp_email text NOT NULL,
    ediel_id text,
    subaddress text,
    source text DEFAULT 'expisoft_ldap'::text NOT NULL,
    certificate_id uuid,
    public_certificate_pem text,
    raw_der_base64 text,
    subject text,
    issuer text,
    serial_number text,
    not_before timestamp with time zone,
    not_after timestamp with time zone,
    sha256_fingerprint text,
    key_usage text,
    subject_alt_names text,
    crl_distribution_points text,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    last_validated_at timestamp with time zone,
    status text DEFAULT 'unknown'::text NOT NULL,
    diagnostics jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    platform_market_actor_id uuid,
    environment text,
    purpose text,
    certificate_pem text,
    certificate_der bytea,
    fingerprint_sha256 text,
    valid_from timestamp with time zone,
    valid_to timestamp with time zone,
    lookup_key text,
    lookup_status text DEFAULT 'found'::text NOT NULL,
    last_checked_at timestamp with time zone DEFAULT now(),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT ediel_certificate_directory_cache_fingerprint_chk CHECK ((((lookup_status <> 'not_found'::text) AND (sha256_fingerprint IS NOT NULL)) OR ((lookup_status = 'not_found'::text) AND (sha256_fingerprint IS NULL) AND (fingerprint_sha256 IS NULL) AND (certificate_id IS NULL) AND (public_certificate_pem IS NULL) AND (certificate_pem IS NULL) AND (raw_der_base64 IS NULL) AND (certificate_der IS NULL)))),
    CONSTRAINT ediel_certificate_directory_cache_status_chk CHECK ((status = ANY (ARRAY['valid'::text, 'expired'::text, 'revoked'::text, 'not_yet_valid'::text, 'invalid'::text, 'unknown'::text])))
);
grant select on all tables in schema public to service_role;
create table public.platform_actor_readiness_runs(id uuid default gen_random_uuid(),run_type text,status text,metadata jsonb,finished_at timestamptz,checked_certificate_count int,failed_count int);
create view public.platform_actor_send_readiness_v as select null::uuid actor_id,null::text ediel_id,null::text environment,false requires_certificate,null::uuid certificate_id where false;
create table public.actor_electricity_scope_classification_v(platform_market_actor_id uuid,ediel_id text,is_electricity_grid_owner_scope boolean,has_grid_owner_role boolean,is_dummy_or_test_actor boolean,is_gas_actor boolean);
CREATE FUNCTION gridex_certificate_trust.platform_public_pem_v1(p_pem text,p_crl boolean)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE label text:=CASE WHEN p_crl THEN 'X509 CRL' ELSE 'CERTIFICATE' END; b bytea; h int[];
BEGIN
 IF p_pem IS NULL OR octet_length(p_pem) NOT BETWEEN 1 AND 5592406
  OR p_pem !~ ('^\s*-----BEGIN '||label||'-----\s+[a-zA-Z0-9+/=\s]+-----END '||label||'-----\s*$')
 THEN RETURN false; END IF;
 b:=decode(split_part(split_part(p_pem,'-----BEGIN '||label||'-----',2),'-----END',1),'base64');
 h:=gridex_certificate_trust.der_header_v1(b,0);
 RETURN coalesce(h[1]=48 AND length(b)=h[2]+h[3] AND CASE WHEN p_crl
   THEN gridex_certificate_trust.crl_issuer_v1(p_pem) IS NOT NULL
   ELSE gridex_certificate_trust.certificate_serial_v1(p_pem) IS NOT NULL END,false);
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_public_pem_v1(text,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION gridex_certificate_trust.require_registration_inventory_v1(
 p_actor_id uuid,p_receiver text,p_route_id uuid,p_address text,p_allow_missing boolean
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE c record; checked_at timestamptz;
BEGIN
 IF (p_actor_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$' AND p_route_id IS NOT NULL
    AND p_address=lower(btrim(p_address)) AND p_address<>'' AND p_allow_missing IS NOT NULL)
 IS NOT TRUE THEN RAISE EXCEPTION 'directory_actor_scope_required'; END IF;
 LOCK TABLE public.platform_actor_certificates IN SHARE MODE NOWAIT;
 checked_at:=clock_timestamp();
 FOR c IN SELECT actor_id,ediel_id,metadata FROM public.platform_actor_certificates
   WHERE (actor_id=p_actor_id OR ediel_id=p_receiver)
     AND environment='production' AND purpose='encryption'
     AND (valid_from IS NULL OR valid_from<=checked_at) AND (valid_to IS NULL OR valid_to>checked_at)
 LOOP
   IF EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k
     WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_route_id))
   THEN RAISE EXCEPTION 'directory_actor_route_changed' USING ERRCODE='GX273'; END IF;
   IF (c.actor_id=p_actor_id AND c.ediel_id=p_receiver
       AND jsonb_typeof(c.metadata)='object'
       AND (p_allow_missing OR c.metadata ? 'lookupEmail')
       AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
         WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_receiver))
       AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
         WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) IS DISTINCT FROM 'string'
           OR lower(c.metadata->>k) IS DISTINCT FROM p_address))
       AND NOT EXISTS (SELECT FROM unnest(ARRAY['crlStatus','crl_status']) k
         WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) NOT IN ('string','null')
           OR lower(btrim(c.metadata->>k,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed',
             'archived','deleted','mismatch','not_yet_valid'))))
   IS NOT TRUE THEN RAISE EXCEPTION 'directory_actor_evidence_conflict' USING ERRCODE='GX274'; END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.require_registration_inventory_v1(uuid,text,uuid,text,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
-- Only a fresh certificate check can remove a hold. This date sweep does
-- not establish identity, trust, revocation clearance or permission to send.
begin;
set local lock_timeout = '5s';
set local check_function_bodies = on;

create or replace function public.gridex_refresh_actor_certificate_statuses(p_run_type text default 'certificate_refresh')
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_run_id uuid;
  -- Same elapsed time as inventoryStatus, including across a DST change.
  v_at constant timestamptz := statement_timestamp();
  v_warning constant timestamptz := v_at + interval '1080 hours';
  v_checked int := 0;
  v_changed int := 0;
  v_missing int := 0;
begin
  insert into public.platform_actor_readiness_runs(run_type, status, metadata)
  values (coalesce(p_run_type, 'certificate_refresh'), 'running', jsonb_build_object('source', 'gridex_refresh_actor_certificate_statuses'))
  returning id into v_run_id;

  -- Check even the not-yet-due positive rows for an earlier boundary.
  -- Lock before computing the transition so a concurrent restriction wins.
  with evaluated as (
    select c.id, case
      when c.status not in ('valid','expires_soon') then c.status
      when (isfinite(c.valid_from) and isfinite(c.valid_to)
            and c.valid_from < c.valid_to and c.valid_from <= v_at) is not true
        or coalesce(c.fingerprint_sha256, '') !~ '^([0-9A-Fa-f]{64}|([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})$'
        or jsonb_typeof(c.metadata) is distinct from 'object'
        or exists (select from unnest(array[c.metadata->>'crlStatus', c.metadata->>'crl_status']) state
                   where lower(btrim(state)) in ('revoked','invalid','suspended','inactive','validation_failed',
                                                 'archived','deleted','mismatch','not_yet_valid'))
        then 'invalid'
      when c.valid_to <= v_at then 'expired'
      when c.valid_to <= v_warning then 'expires_soon'
      else c.status
    end as new_status
    from public.platform_actor_certificates c
    where c.status in ('valid','expires_soon') or c.next_check_at is null
       or c.next_check_at <= v_at or c.last_checked_at is null
    order by c.id for no key update
  ), changed as (
    -- Count every inspected row but write only a transition. A date sweep
    -- must not book a directory lookup or delay a pending one.
    update public.platform_actor_certificates c
    set status = e.new_status,
        updated_at = v_at,
        metadata = case when jsonb_typeof(c.metadata) = 'object'
          then c.metadata || jsonb_build_object('status_refreshed_at', v_at, 'status_refreshed_by', 'system')
          else c.metadata end
    from evaluated e
    where c.id = e.id and c.status is distinct from e.new_status
    returning c.id
  )
  select (select count(*) from evaluated), (select count(*) from changed) into v_checked, v_changed;

  insert into public.platform_actor_certificates(actor_id, ediel_id, environment, certificate_type, purpose, status, source, metadata, last_checked_at, next_check_at)
  select distinct v.actor_id, v.ediel_id, v.environment, 'unknown', 'encryption', 'missing', 'auto_readiness_missing_certificate',
         jsonb_build_object('reason', 'PRODAT production route requires receiver certificate before auto-send', 'created_by', 'gridex_refresh_actor_certificate_statuses'),
         now(), now() + interval '30 days'
  from public.platform_actor_send_readiness_v v
  where v.requires_certificate = true
    and v.certificate_id is null
    and not exists (
      select 1
      from public.platform_actor_certificates existing
      where existing.actor_id = v.actor_id
        and existing.environment = v.environment
        and existing.purpose = 'encryption'
        and existing.status in ('missing','unknown')
    );

  get diagnostics v_missing = row_count;

  update public.platform_actor_readiness_runs
  set status = 'completed', finished_at = now(), checked_certificate_count = v_checked + v_missing,
      metadata = metadata || jsonb_build_object('certificates_refreshed', v_checked,
        'certificate_status_changes', v_changed, 'missing_certificate_placeholders_created', v_missing)
  where id = v_run_id;

  return jsonb_build_object('ok', true, 'run_id', v_run_id, 'certificates_refreshed', v_checked, 'missing_certificate_placeholders_created', v_missing);
exception when others then
  if v_run_id is not null then
    update public.platform_actor_readiness_runs
    set status = 'failed', finished_at = now(), failed_count = 1, metadata = metadata || jsonb_build_object('error', sqlerrm)
    where id = v_run_id;
  end if;
  raise;
end;
$$;

revoke all on function public.gridex_refresh_actor_certificate_statuses(text) from public, anon, authenticated;
grant execute on function public.gridex_refresh_actor_certificate_statuses(text) to service_role;
commit;

create function route_scope(p_actor_id uuid,p_receiver text) returns boolean language sql as $$
 select exists(select from (select p_actor_id actor_id) x
 JOIN public.actor_electricity_scope_classification_v a ON a.platform_market_actor_id=x.actor_id
   AND a.ediel_id=p_receiver AND a.is_electricity_grid_owner_scope AND a.has_grid_owner_role
   AND NOT a.is_dummy_or_test_actor AND NOT a.is_gas_actor
); $$;
create function project_address(p_actor_id uuid,p_receiver text,p_route_id uuid,confirmed jsonb) returns uuid[] language plpgsql as $$
declare hit record;changed uuid[];
begin
select p_actor_id as actor_id, 'new@example.invalid'::text as address into hit;
 PERFORM gridex_certificate_trust.require_registration_inventory_v1(
    hit.actor_id,p_receiver,p_route_id,hit.address,true);
 WITH amended AS (
   UPDATE public.platform_actor_certificates c
   SET metadata=c.metadata||jsonb_build_object('lookupEmail',hit.address),updated_at=clock_timestamp()
   WHERE c.actor_id=hit.actor_id AND c.ediel_id=p_receiver AND c.environment='production'
     AND c.purpose='encryption' AND c.certificate_type='smime' AND c.source='expisoft_ldap'
     AND c.status IN ('valid','expires_soon') AND c.valid_from<=clock_timestamp() AND c.valid_to>clock_timestamp()
     AND jsonb_typeof(c.metadata)='object' AND NOT c.metadata ? 'lookupEmail'
     -- Ett blad kan ha börjat gälla sedan den låsta inventeringskontrollen.
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k
       WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_route_id))
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
       WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_receiver))
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
       WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) IS DISTINCT FROM 'string'
         OR lower(c.metadata->>k) IS DISTINCT FROM hit.address))
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['crlStatus','crl_status']) k
       WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) NOT IN ('string','null')
         OR lower(btrim(c.metadata->>k,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed',
           'archived','deleted','mismatch','not_yet_valid')))
     AND gridex_certificate_trust.platform_public_pem_v1(c.raw_certificate_pem,false)
     AND (SELECT count(*) FROM jsonb_array_elements_text(confirmed#>'{answer,certificates}') der
          WHERE decode(der,'base64')=decode(split_part(split_part(c.raw_certificate_pem,
              '-----BEGIN CERTIFICATE-----',2),'-----END',1),'base64')
          AND lower(replace(c.fingerprint_sha256,':',''))=encode(sha256(decode(der,'base64')),'hex'))=1
   RETURNING c.id
 )
 SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) INTO changed FROM amended;
 RETURN changed;
END $$;

create function preview(p_actor_id uuid,receiver text,p_route_id uuid) returns text language plpgsql as $$
declare matches record; row_in record; state text; fresh timestamptz; seen text[]:='{}'; leaf_hash text;
begin
select p_actor_id actor_id,p_route_id route_id,'new@example.invalid'::text as address into matches;
           BEGIN
             PERFORM gridex_certificate_trust.require_registration_inventory_v1(
               matches.actor_id,receiver,matches.route_id,matches.address,true);
             fresh:=clock_timestamp(); state:='absent';
             FOR row_in IN SELECT c.* FROM public.platform_actor_certificates c
                WHERE (c.actor_id=matches.actor_id OR c.ediel_id=receiver)
                  AND c.environment='production' AND c.purpose='encryption'
                  AND (c.valid_from IS NULL OR c.valid_from<=fresh) AND (c.valid_to IS NULL OR fresh<c.valid_to)
                ORDER BY c.id
             LOOP
               IF EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k WHERE row_in.metadata ? k AND
                   row_in.metadata->k IS DISTINCT FROM to_jsonb(matches.route_id))
               THEN RAISE EXCEPTION 'route_changed' USING ERRCODE='GX273'; END IF;
               IF (row_in.actor_id=matches.actor_id AND row_in.ediel_id=receiver AND row_in.certificate_type='smime'
                   AND row_in.source='expisoft_ldap' AND row_in.status IN ('valid','expires_soon')
                   AND isfinite(row_in.valid_from) AND isfinite(row_in.valid_to)
                   AND row_in.valid_from<=fresh AND row_in.valid_to>fresh
                   -- Ett blad kan ha börjat gälla sedan förkontrollen i 79270.
                   -- Pröva även dess spärrar i just den mängd som räknas här.
                   AND jsonb_typeof(row_in.metadata)='object'
                   AND NOT EXISTS (SELECT FROM unnest(ARRAY[row_in.metadata->>'crlStatus',row_in.metadata->>'crl_status']) flag
                     WHERE lower(btrim(flag)) IN ('revoked','invalid','suspended','inactive','validation_failed',
                       'archived','deleted','mismatch','not_yet_valid'))
                   AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
                     WHERE row_in.metadata ? k AND row_in.metadata->k IS DISTINCT FROM to_jsonb(receiver))
                   AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
                     WHERE row_in.metadata ? k AND lower(row_in.metadata->>k) IS DISTINCT FROM matches.address)
                   AND octet_length(row_in.raw_certificate_pem) BETWEEN 1 AND 1048576
                   AND gridex_certificate_trust.platform_public_pem_v1(row_in.raw_certificate_pem,false))
               IS NOT TRUE THEN RAISE EXCEPTION 'inventory_changed' USING ERRCODE='GX274'; END IF;
               leaf_hash:=encode(sha256(decode(split_part(split_part(row_in.raw_certificate_pem,
                  '-----BEGIN CERTIFICATE-----',2),'-----END',1),'base64')),'hex');
               IF leaf_hash IS DISTINCT FROM lower(replace(row_in.fingerprint_sha256,':',''))
                 OR cardinality(seen)>=16 OR leaf_hash=ANY(seen)
               THEN RAISE EXCEPTION 'inventory_changed' USING ERRCODE='GX274'; END IF;
               seen:=array_append(seen,leaf_hash);
               IF NOT row_in.metadata ? 'lookupEmail' THEN state:='refresh';
               ELSIF state='absent' THEN state:='candidate'; END IF;
             END LOOP;
           EXCEPTION WHEN SQLSTATE 'GX273' THEN state:='route_mismatch'; seen:='{}';
                     WHEN SQLSTATE 'GX274' OR data_exception THEN state:='inventory'; seen:='{}';
           END;

return state||':'||cardinality(seen);
end;$$;
create function projected(p_actor_id uuid,p_receiver text,p_route_id uuid,certs jsonb) returns text[] language plpgsql as $$
declare hit record; item record; answer record; checked_at timestamptz := clock_timestamp(); seen text[]:='{}'; certificate_der bytea; fp text;
begin
select p_actor_id actor_id, 'new@example.invalid'::text as address into hit;
select certs certificates into answer;
   FOR item IN SELECT c.* FROM public.platform_actor_certificates c
     WHERE (c.actor_id=hit.actor_id OR c.ediel_id=p_receiver)
       AND c.environment='production' AND c.purpose='encryption'
       AND (c.valid_to IS NULL OR c.valid_to>checked_at)
       AND (c.valid_from IS NULL OR c.valid_from<=checked_at)
     ORDER BY c.id
   LOOP
     -- Samma vägkrav på varje aktuellt blad som i rapporten och vid registrering.
     -- GX273 ska nå anroparen även när en annan väg upptäcks under projektionen.
     IF EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k
       WHERE item.metadata ? k AND item.metadata->k IS DISTINCT FROM to_jsonb(p_route_id))
     THEN RAISE EXCEPTION 'directory_actor_route_changed' USING ERRCODE='GX273'; END IF;
     IF (item.actor_id=hit.actor_id AND item.ediel_id=p_receiver AND item.certificate_type='smime'
        AND item.source='expisoft_ldap' AND item.status IN ('valid','expires_soon')
        AND item.valid_from<=checked_at AND item.valid_to>checked_at
        AND jsonb_typeof(item.metadata)='object'
        AND lower(item.metadata->>'lookupEmail')=hit.address
        AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
          WHERE item.metadata ? k AND item.metadata->k IS DISTINCT FROM to_jsonb(p_receiver))
        AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
          WHERE item.metadata ? k AND (jsonb_typeof(item.metadata->k) IS DISTINCT FROM 'string'
            OR lower(item.metadata->>k) IS DISTINCT FROM hit.address))
        AND NOT EXISTS (SELECT FROM unnest(ARRAY['crlStatus','crl_status']) k
          WHERE item.metadata ? k AND (jsonb_typeof(item.metadata->k) NOT IN ('string','null')
            OR lower(btrim(item.metadata->>k,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed',
              'archived','deleted','mismatch','not_yet_valid')))
        AND octet_length(item.raw_certificate_pem) BETWEEN 1 AND 1048576
        AND gridex_certificate_trust.platform_public_pem_v1(item.raw_certificate_pem,false))
     IS NOT TRUE THEN RAISE EXCEPTION 'registry_candidate_input_mismatch' USING ERRCODE='GX269'; END IF;
     certificate_der:=decode(regexp_replace(split_part(split_part(item.raw_certificate_pem,
       '-----BEGIN CERTIFICATE-----',2),'-----END',1),'\s','','g'),'base64');
     fp:=encode(sha256(certificate_der),'hex');
     IF fp IS DISTINCT FROM lower(replace(item.fingerprint_sha256,':','')) OR fp=ANY(seen)
       OR (SELECT count(*) FROM jsonb_array_elements_text(answer.certificates) raw
           WHERE decode(raw,'base64')=certificate_der)<>1
     THEN RAISE EXCEPTION 'registry_candidate_evidence_mismatch' USING ERRCODE='GX269'; END IF;
     seen:=array_append(seen,fp);
   END LOOP;

return seen;
end;$$;
