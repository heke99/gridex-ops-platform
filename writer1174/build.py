from pathlib import Path as P
import hashlib,difflib
s=P('../capture839/verified-schema.sql').read_bytes()
assert hashlib.sha256(s).hexdigest()=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
s=s.decode()
i=s.index('CREATE FUNCTION public.ediel_open_verified_grid_owner_route_v1(')
old=s[i:s.index('END $$;',i)+7]
new=old
def replace(a,b):
 global new
 assert new.count(a)==1,a
 new=new.replace(a,b)
replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION')
replace(' held constant jsonb',""" v_split boolean:=p_candidate ?| ARRAY['siblingZ01','siblingDGI'];
 v_switch jsonb; v_locked integer;
 held constant jsonb""")
replace(" v_source:=gridex_registry_import.route_source_v1(v_registry);",""" IF v_split AND (v_live AND v_family='PRODAT' AND p_candidate->>'role'='supplier'
   AND v_profile IS NULL AND p_candidate->>'code'='Z03' AND v_code='Z03'
   AND p_candidate->'codes' ?& ARRAY['Z01','Z03']
   AND jsonb_typeof(p_candidate->'siblingZ01')='object' AND jsonb_typeof(p_candidate->'siblingDGI')='object'
   AND p_candidate->'application'='null'::jsonb AND v_app='23-DDQ-PRODAT'
   AND p_candidate->'materialized'='false'::jsonb AND p_candidate->'version'='null'::jsonb) IS NOT TRUE
 THEN RETURN held; END IF;
 v_source:=gridex_registry_import.route_source_v1(v_registry);""")
replace("AND p.actor_setting_id<>v_setting\n   ORDER BY p.id FOR SHARE OF p,st,cr,m,c;","""AND (p.actor_setting_id<>v_setting OR v_split)
   ORDER BY p.id FOR SHARE OF p,st,cr,m,c;
  GET DIAGNOSTICS v_locked=ROW_COUNT;
  IF v_split AND v_locked<>2 THEN RETURN held; END IF;""")
replace(" RETURN jsonb_build_object('status',CASE WHEN v_live", """ -- A separate switch profile must pass the ordinary operational decision.
 -- A late failure must roll back the channel, mapping, profile and audit row together.
 IF v_split THEN
  v_switch:=public.ediel_verified_grid_owner_switch_v1(p_company_id,v_owner);
  IF (v_switch @> jsonb_build_object('companyId',p_company_id,'gridOwnerId',v_owner,'registryRouteId',v_registry,
      'routeProfileId',v_profile,'communicationRouteId',v_channel,'applicationReference',v_app,'ackMode',v_ack,
      'sourceSha256',v_source->>'sourceSha256','capabilityFingerprint',p_capability_fingerprint,
      'routeReadiness',jsonb_build_object('message_code','Z03','environment','production','send_ready',true,
        'company_market_party_route_id',v_mapping,'sender_settings_id',v_setting,'grid_owner_ediel_id',v_receiver,
        'platform_market_actor_id',v_actor,'ediel_route_profile_id',v_profile,'communication_route_id',v_channel))
   AND v_switch->>'capabilityFingerprint' IS NOT NULL AND v_switch->>'sourceSha256' IS NOT NULL) IS NOT TRUE
   THEN RAISE EXCEPTION 'verified_route_state_changed' USING ERRCODE='GX084'; END IF;
 END IF;
 RETURN jsonb_build_object('status',CASE WHEN v_live""")
for name,text in [('base.sql',old),('writer.sql',new),('writer.patch',''.join(difflib.unified_diff(old.splitlines(1),new.splitlines(1),'original','local')))]:
 with P(name).open('x') as out:out.write(text+'\n')
 print(name,hashlib.sha256(P(name).read_bytes()).hexdigest())
