from pathlib import Path
import hashlib, difflib
b=s=Path("base.sql").read_text()
assert hashlib.sha256(b.encode()).hexdigest()=="d3dc0750bb2869bcbd42ab6de6b03d49771f832b5f1cba721f53ee4d69a9af91"
def edit(a,n):
 global s
 assert s.count(a)==1,a
 s=s.replace(a,n)
edit("CREATE FUNCTION ","CREATE OR REPLACE FUNCTION ")
edit("""'code',coalesce(nullif(r.metadata->>'message_code',''),own.message_code)""",
 """'code',CASE WHEN peer.z_profile IS NOT NULL THEN 'Z03' ELSE coalesce(nullif(r.metadata->>'message_code',''),own.message_code) END""")
edit("""'source',src.source_sha256,'prepared',own.id,'version',own.route_version)""",
 """'source',src.source_sha256,'prepared',own.id,'version',own.route_version)
     || CASE WHEN peer.z_profile IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
       'siblingZ01',jsonb_build_object('profile',peer.z_profile,'channel',peer.z_channel,'mapping',peer.z_mapping,'version',peer.z_version),
       'siblingDGI',jsonb_build_object('profile',peer.profile_id,'channel',peer.channel_id,'mapping',peer.mapping_id,'version',peer.route_version)) END""")
edit("""     SELECT p.id AS profile_id,cr.id AS channel_id,m.id AS mapping_id""",
 """     -- Endast för nytt Z03 efter driftstart. Båda syskon måste först
     -- uppfylla samtliga befintliga bevis för en annan roll.
     WITH qualified AS MATERIALIZED (
     SELECT p.id AS profile_id,cr.id AS channel_id,m.id AS mapping_id,p.route_version,
       st.id=setting.id AS same_setting,
       (live AND p_check_profile IS NULL AND role_key='supplier' AND cap->'ready'='true'::jsonb
        AND cap->'codes' ? 'Z03' AND cap->'codes' ? 'Z01'
        AND applications->'Z03' ? '23-DDQ-PRODAT'
        AND p.production_mode='live' AND p.is_production_ready AND p.route_version>0
        AND p.environment_type='production' AND p.is_production_route IS NOT FALSE
        AND p.message_code IS DISTINCT FROM 'Z18'
        AND p.sender_subaddress IS NOT DISTINCT FROM sender_sub
        AND p.sender_sub_address IS NOT DISTINCT FROM p.sender_subaddress
        AND p.own_subaddress IS NOT DISTINCT FROM p.sender_subaddress
        AND p.counterparty_subaddress IS NOT DISTINCT FROM p.receiver_subaddress
        AND (p.receiver_message_subaddress IS NULL OR p.receiver_message_subaddress=p.receiver_subaddress)
        AND (NOT p.subaddress_required OR p.receiver_subaddress IS NOT NULL)
        AND p.mailbox=v_mailbox AND (p.mailbox_id IS NULL OR EXISTS(
         SELECT FROM public.ediel_mailboxes mb WHERE mb.id=p.mailbox_id AND mb.is_active AND mb.environment='production'
          AND lower(btrim(mb.email_address))=v_mailbox AND (mb.company_id=company.id OR (mb.company_id IS NULL AND mb.is_shared_platform_mailbox))))
        AND (st.production_send_lock_enabled IS FALSE OR st.first_production_send_approved IS TRUE)
        AND NOT EXISTS(SELECT FROM unnest(ARRAY[cr.auth_config,m.metadata,p.metadata]) d
         WHERE d ? 'quarantineReason' OR coalesce(d->>'target_email',r.communication_address)<>r.communication_address)
        AND EXISTS(SELECT FROM public.audit_logs al WHERE al.company_id=p.company_id AND al.entity_type='ediel_route_profile'
         AND al.entity_id=p.id::text AND al.action='verified_grid_owner_route_opened'
         AND al.metadata->>'communicationRouteId'=cr.id::text AND al.metadata->>'mappingId'=m.id::text
         AND al.metadata->>'receiverCertificateId'=p.receiver_certificate_id::text AND al.metadata->>'platformActorRouteId'=r.id::text
         AND al.metadata->>'preparedVersion'=p.route_version::text)
        AND CASE WHEN st.id=setting.id THEN cap->'routes' @> jsonb_build_array(jsonb_build_object('id',p.id))
         ELSE EXISTS(SELECT FROM jsonb_array_elements(options->'capabilities') dgi
           WHERE dgi->>'actorRole'='esco' AND dgi->>'messageFamily'='PRODAT'
            AND dgi->'ready'='true'::jsonb AND dgi->'actorTestApproved'='true'::jsonb AND dgi->'codes' ? 'Z13'
            AND dgi->'routes' @> jsonb_build_array(jsonb_build_object('id',p.id))) END) AS switch_ok""")
edit("AND st.id<>setting.id AND st.environment='production'", """AND (st.id<>setting.id OR (live AND p_check_profile IS NULL AND role_key='supplier'
       AND p.message_code='Z01' AND cr_PLACEHOLDER))
      AND st.environment='production'""".replace(' AND cr_PLACEHOLDER',''))
edit("""AND ((role_key='esco' AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)='supplier'""",
 """AND ((role_key='supplier' AND st.id=setting.id AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)='supplier'
        AND p.application_reference='23-DDQ-PRODAT' AND p.message_code='Z01' AND cr.route_scope='customer_masterdata' AND p.ack_mode='contrl_only')
       OR (role_key='esco' AND st.id<>setting.id AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)='supplier'""")
edit("""    ) peer ON true""","""     )
     SELECT d.profile_id,d.channel_id,d.mapping_id,d.route_version,
       z.profile_id AS z_profile,z.channel_id AS z_channel,z.mapping_id AS z_mapping,z.route_version AS z_version
     FROM qualified d
     LEFT JOIN qualified z ON z.same_setting AND z.switch_ok AND d.switch_ok
      AND (SELECT count(*) FROM qualified)=2
      AND (SELECT count(DISTINCT distinct_id) FROM unnest(ARRAY[
       d.profile_id,d.channel_id,d.mapping_id,z.profile_id,z.channel_id,z.mapping_id]) distinct_id)=6
      AND EXISTS(SELECT FROM gridex_ediel_readiness.verified_grid_owner_switch_targets_v1(company.id,g.id) sw
       WHERE sw.registry_route_id=r.id AND sw.platform_actor_id=r.actor_id)
     WHERE NOT d.same_setting
    ) peer ON true""")
edit("""AND own.id IS DISTINCT FROM peer.profile_id""","""AND own.id IS DISTINCT FROM peer.profile_id
     AND own.id IS DISTINCT FROM peer.z_profile""")
edit("""AND r.matches=1 AND r.auto_send_allowed""","""AND r.matches=1 AND r.auto_send_allowed
     AND (peer.z_profile IS NULL OR (
      own.id IS NULL AND p_check_profile IS NULL AND live AND role_key='supplier' AND family='PRODAT'
      AND NOT EXISTS(SELECT FROM public.communication_routes other_switch WHERE other_switch.company_id=company.id
       AND other_switch.auth_config->>'platform_actor_route_id'=r.id::text AND other_switch.route_scope='supplier_switch')
      AND NOT EXISTS(SELECT FROM public.company_market_party_routes other_map WHERE other_map.company_id=company.id
       AND other_map.environment='production' AND other_map.message_family='PRODAT'
       AND (other_map.platform_actor_route_id=r.id OR other_map.route_profile_id IN (peer.profile_id,peer.z_profile)
          OR other_map.communication_route_id IN (peer.channel_id,peer.z_channel))
       AND other_map.id NOT IN (peer.mapping_id,peer.z_mapping))))""")
for kind,slug in [('profile_id','z_profile'),('channel_id','z_channel'),('mapping_id','z_mapping')]:
 a='x.id IS DISTINCT FROM peer.'+kind
 edit(a,a+' AND x.id IS DISTINCT FROM peer.'+slug)
Path("read.sql").write_text(s)
Path("read.patch").write_text("".join(difflib.unified_diff(b.splitlines(True),s.splitlines(True),"base.sql","read.sql")))
