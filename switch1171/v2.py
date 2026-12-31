from pathlib import Path
import difflib,hashlib
base=Path('base.sql').read_text()
s=Path('read.sql').read_text()
assert hashlib.sha256(s.encode()).hexdigest().startswith('22f9f00a')
needle="        AND (st.production_send_lock_enabled IS FALSE OR st.first_production_send_approved IS TRUE)"
assert s.count(needle)==1
s=s.replace(needle,needle+"""
        AND company.state_version>0 AND NOT p.metadata ? 'verifiedGridOwnerProof'
        AND NOT p.metadata ? 'preparedForApproval'
        AND (NOT EXISTS(SELECT FROM unnest(ARRAY[p.metadata,cr.auth_config,m.metadata]) d
           WHERE d->>'platform_market_actor_id' IS DISTINCT FROM r.actor_id::text
            OR d->>'platform_actor_route_id' IS DISTINCT FROM r.id::text
            OR d->>'sender_settings_id' IS DISTINCT FROM st.id::text
            OR d->>'sourceSha256' IS DISTINCT FROM src.source_sha256)
         -- En tidigare materialiserad Z01 har beviset i historiken efter
         -- övergången till drift. Det måste vara precis föregående version
         -- med både förberedelsekvitto och oförändrad kanal och mappning.
         OR (st.id=setting.id AND p.message_code='Z01'
          AND cr.auth_config->>'platform_actor_route_id'=r.id::text
          AND cr.auth_config->>'platform_market_actor_id'=r.actor_id::text
          AND m.metadata->>'platform_actor_route_id'=r.id::text
          AND m.metadata->>'sender_settings_id'=st.id::text
          AND m.metadata->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
          AND EXISTS(SELECT FROM public.ediel_route_history h
           JOIN public.audit_logs al ON al.company_id=h.company_id AND al.entity_type='ediel_route_profile'
            AND al.entity_id=h.route_profile_id::text AND al.action='verified_grid_owner_route_prepared'
            AND al.metadata->>'communicationRouteId'=cr.id::text AND al.metadata->>'mappingId'=m.id::text
            AND al.metadata->>'receiverCertificateId'=p.receiver_certificate_id::text AND al.metadata->>'platformActorRouteId'=r.id::text
            AND al.metadata->>'preparedVersion'=h.route_version::text
            AND al.metadata->'preparation'=h.snapshot#>'{metadata,verifiedGridOwnerProof}'
            AND al.metadata->>'relatedEvidence'=encode(sha256(convert_to(jsonb_build_array(cr.auth_config,m.metadata)::text,'UTF8')),'hex')
           WHERE h.company_id=p.company_id AND h.route_profile_id=p.id AND h.route_version=p.route_version-1
            AND h.snapshot->>'production_mode'='shadow' AND h.snapshot#>'{metadata,preparedForApproval}'='true'::jsonb
            AND h.snapshot->>'communication_route_id'=cr.id::text AND h.snapshot->>'actor_setting_id'=st.id::text
            AND h.snapshot->>'message_code'='Z01' AND h.snapshot->>'application_reference'='23-DDQ-PRODAT'
            AND h.snapshot->>'receiver_certificate_id'=p.receiver_certificate_id::text
            AND al.metadata->'preparation' @> jsonb_build_object('platform_market_actor_id',r.actor_id,
             'platform_actor_route_id',r.id,'sender_settings_id',st.id,'sourceSha256',src.source_sha256,
             'environment','production','message_code','Z01','owner',g.id,'scope','customer_masterdata')
            AND p.metadata=((h.snapshot->'metadata')-'verifiedGridOwnerProof'-'preparedForApproval')||jsonb_build_object('sourceSha256',src.source_sha256))))
        AND EXISTS(SELECT FROM public.ediel_certificates cert
         WHERE cert.id=p.receiver_certificate_id AND cert.owner_ediel_id=r.party_id
          AND gridex_certificate_trust.certificate_fingerprint_v1(cert) ~ '^[0-9a-f]{64}$'
          AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.owner_subaddress,cert.metadata->>'owner_subaddress',cert.metadata->>'ownerSubaddress']) sub
           WHERE nullif(btrim(sub),'') IS NOT NULL AND upper(btrim(sub)) IS DISTINCT FROM upper(p.receiver_subaddress))
          AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.message_family,cert.metadata->>'messageFamily',cert.metadata->>'message_family']) fam
           WHERE nullif(btrim(fam),'') IS NOT NULL AND upper(btrim(fam))<>'PRODAT')
          AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.message_type,cert.metadata->>'messageType',cert.metadata->>'message_type']) typ
           WHERE nullif(btrim(typ),'') IS NOT NULL AND upper(btrim(typ)) NOT IN ('PRODAT',coalesce(p.message_code,'Z13')))
          AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.metadata->>'businessCode',cert.metadata->>'business_code']) restrict_code
           WHERE nullif(btrim(restrict_code),'') IS NOT NULL AND upper(btrim(restrict_code)) NOT IN ('*',coalesce(p.message_code,'Z13'))))""")
Path('v2.sql').write_text(s)
Path('v2.patch').write_text(''.join(difflib.unified_diff(base.splitlines(True),s.splitlines(True),'base.sql','v2.sql')))
