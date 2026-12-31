
alter table public.ediel_certificates add column valid_from timestamptz,add column certificate_valid_from timestamptz;
create function lookup_permitted_to_continue(p_company_id uuid,p_receiver text) returns boolean language plpgsql as $$
begin
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=p_receiver
       AND (c.company_id IS NULL OR c.company_id=p_company_id)
       AND c.environment='production' AND c.usage='outbound_recipient')
 THEN RETURN NULL; END IF;

return true;
end;$$;
create function projection_permitted_to_continue(p_company_id uuid,p_receiver text) returns boolean language plpgsql as $$
begin
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=p_receiver
    AND (c.company_id IS NULL OR c.company_id=p_company_id)
    AND c.environment='production' AND c.usage='outbound_recipient')
 THEN RETURN NULL; END IF;

return true;
end;$$;
create function prefilter(company uuid,receiver text) returns jsonb language plpgsql as $$
declare fingerprints jsonb;leaf_end timestamptz;checked_at timestamptz:=clock_timestamp();
begin
 SELECT jsonb_agg(gridex_certificate_trust.certificate_fingerprint_v1(c) ORDER BY c.id),
    min(least(c.valid_to,c.certificate_valid_to))
 INTO fingerprints,leaf_end FROM public.ediel_certificates c
 WHERE c.company_id IS NULL AND c.scope='platform_shared' AND c.environment='production'
   AND c.owner_ediel_id=receiver AND c.usage='outbound_recipient' AND c.purpose IN ('encryption','both')
   AND c.status IN ('valid','active','renewal_available','expiring','expires_soon','critical','not_yet_valid')
   AND greatest(c.valid_from,c.certificate_valid_from)<=checked_at
   AND least(c.valid_to,c.certificate_valid_to)>checked_at
 HAVING count(*) BETWEEN 1 AND 16 AND count(*)=count(DISTINCT gridex_certificate_trust.certificate_fingerprint_v1(c))
    AND bool_and(gridex_certificate_trust.recipient_revocation_known_v1(NULL,c) IS FALSE
             AND gridex_certificate_trust.recipient_revocation_known_v1(company,c) IS FALSE);
 IF fingerprints IS NULL OR EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=company
      AND c.environment='production' AND c.owner_ediel_id=receiver AND c.usage='outbound_recipient'
      AND (EXISTS(SELECT FROM unnest(ARRAY[c.status,c.encryption_status]) state
          WHERE lower(btrim(state)) IN ('suspended','inactive','invalid','pending_identifier','validation_failed'))
        OR (fingerprints ? gridex_certificate_trust.certificate_fingerprint_v1(c)
          AND EXISTS(SELECT FROM unnest(ARRAY[c.status,c.encryption_status,c.metadata->>'crlStatus',c.metadata->>'crl_status']) state
          WHERE lower(btrim(state))='revoked'))))
 THEN RETURN NULL; END IF;

return fingerprints;
end;$$;
create function item_for_company(p_company_id uuid,p_actor_id uuid,receiver text,p_route_id uuid) returns jsonb language plpgsql as $$
declare matches record; row_in record; state text; fresh timestamptz; seen text[]; leaf_hash text; existing boolean;
installed record; item jsonb;route_item jsonb:=jsonb_build_object('routeSha256',repeat('1',64));previous_address text:=null;
begin
select p_actor_id actor_id,p_route_id route_id,'new@example.invalid'::text as address,null::text subaddress,'00000000-0000-4000-8000-000000000057'::uuid as owner_id into matches;
select '00000000-0000-4000-8000-000000000058'::uuid plan_id into installed;
         SELECT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=receiver
            AND (c.company_id IS NULL OR c.company_id=p_company_id)
            AND c.environment='production' AND c.usage='outbound_recipient') INTO existing;
         seen:='{}'; state:='existing';
         IF NOT existing THEN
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
         END IF;
         item:=jsonb_build_object('state','selected','inventory',state,'leaves',cardinality(seen),
           'route',jsonb_build_object('companyId',p_company_id,'planId',installed.plan_id,
             'actorId',matches.actor_id,'ownerId',matches.owner_id,'routeId',matches.route_id,'receiverEdielId',receiver,
             'wire',route_item->>'routeSha256','address',matches.address,'subaddress',matches.subaddress,
             'market','EL','role','Netowner','family','PRODAT','environment','production','source','verified',
             'previousAddress',previous_address,'registration',CASE WHEN existing THEN 'present' ELSE 'absent' END));

return item;
end;$$;
