from pathlib import Path as P
from hashlib import sha256
sha=lambda v:sha256(v.encode()).hexdigest()
def swap(sql,x,y):
 assert sql.count(x)==1,x
 return sql.replace(x,y)
def change(txt):
 txt=swap(txt,"WHERE h.actor_id=candidate.actor AND h.actor_role IN ('ESP','ASP') AND h.is_active", """WHERE h.actor_id=candidate.actor AND h.is_active AND h.actor_role<>'grid_owner'
           AND gridex_registry_import.historical_identity_v1(candidate.rec,declarations->candidate.legal,
                h.created_at,h.updated_at,b.created_at) IS NOT TRUE)
         AND NOT EXISTS(SELECT FROM public.platform_actor_roles h
           WHERE h.actor_id=candidate.actor AND h.actor_role IN ('ESP','ASP') AND h.is_active""")
 txt=swap(txt,'x.safe AND x.started_at<=h.updated_at','x.safe AND isfinite(x.started_at) AND x.started_at<=h.updated_at')
 return swap(txt,'declarations->candidate.legal,candidate.claims','declarations->candidate.legal->\'roles\',candidate.claims')
def pin(v):
 return sha(v.split('FUNCTION gridex_registry_import.reviewed_owners_with_history_v1(',1)[1].split('$_$')[1])
base=P('../owner1001/forward.sql').read_text()
assert sha(base)=='be087642d8757e3fbf0771682af2bc7e2205913b9255a940b5a7fc43d38ef93f'
forward=change(base)
forward=swap(forward,"   ids int PATH", """   stamp text PATH '../../../../Header/@GeneratedAt',
   nm text PATH 'string(../../Name[1])',
   org text PATH 'string(../../Identifiers/Key[@Type="OrgNo"][1])',
   valid_node boolean PATH 'count(../../Name)=1 and count(../../Identifiers)=1 and count(../../descendant::Key[@Type="OrgNo"])=1 and count(../../Identifiers/Key[@Type="OrgNo"])=1 and count(../../Name/@*|../../Name/*|../../Identifiers/Key[@Type="OrgNo" or @Type="EdielId"]/*|../../Identifiers/Key[@Type="OrgNo" or @Type="EdielId"]/@*[name()!="Type"]|../../CompanyName|../../LegalName|../../OrganisationName|../../OrganizationName|../../EdielId|../../EdielID|../../EDIELID|../../Ediel|../../PartyId|../../OrgNo|../../OrgNumber|../../OrganizationNumber|../../OrganisationNumber|../../CompanyRegistrationNumber)=0',
   ids int PATH""")
forward=swap(forward,"eid,to_jsonb(xpath('/Roles/Role/text()',codes)::text[])", """eid,jsonb_build_object('roles',to_jsonb(xpath('/Roles/Role/text()',codes)::text[]),
   'edielId',eid,'name',nm,'orgNumber',org,'generatedAt',stamp,'valid',valid_node)""")
forward=swap(forward,"CREATE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1", """CREATE FUNCTION gridex_registry_import.historical_identity_v1(rec jsonb, declaration jsonb, created_at timestamptz, updated_at timestamptz, imported_at timestamptz)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE stamp text:=declaration->>'generatedAt'; generated timestamptz;
BEGIN
 IF (declaration->'valid'='true'::jsonb AND stamp ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]Z$'
  AND declaration->'edielId'=rec->'edielId' AND rec->>'edielId' ~ '^[0-9]{5}$'
  AND declaration->'name'=rec->'name' AND btrim(rec->>'name')<>''
  AND declaration->>'orgNumber' ~ '^[0-9]{6}-?[0-9]{4}$'
  AND to_jsonb(replace(declaration->>'orgNumber','-',''))=rec->'orgNumber'
  AND isfinite(created_at) AND isfinite(updated_at) AND isfinite(imported_at) AND created_at<=updated_at) IS NOT TRUE
 THEN RETURN false; END IF;
 generated:=stamp::timestamptz;
 RETURN updated_at<generated AND generated<=imported_at;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.historical_identity_v1(jsonb,jsonb,timestamptz,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1""")
P('forward.sql').write_text(forward)
old=P('../fast1000/qualified.sql').read_text()
assert sha(old)=='41780e908425ba2b11c10d25481648ba78bdf36044b1ceb98098a68419654a57'
fast=swap(change(old),pin(base),pin(forward))
P('fast.sql').write_text(fast)
count=P('../fast1008/model.sql').read_text()
assert sha(count)=='75affe5c4760e0ccc5958482a749ba08cc140aa13264a98c2e080101a4f9fd2d'
counts=swap(change(count),pin(old),pin(fast))
P('counts.sql').write_text(counts)
driver=P('../owner1001/quickrun.py').read_text()
driver=driver.replace(sha(base),sha(forward)).replace(sha(old),sha(fast)).replace("area.parent/'fast1000/qualified.sql'","area/'fast.sql'")
driver=driver.replace("source,status,safe'","source,status,safe,started_at'").replace("'running',True]","'running',True,'2026-10-01T10:00:00Z']")
driver=driver.replace("role_source,metadata',[aid,role,source,json.dumps(md)]","role_source,metadata,created_at,updated_at',[aid,role,source,json.dumps(md),'2026-10-02T10:00:00Z','2026-10-02T10:00:00Z']")
driver=driver.replace("'owner_xml_declarations_v1','reviewed","'owner_xml_declarations_v1','historical_identity_v1','reviewed").replace("acl=='12'","acl=='15'")
driver=driver.replace("where r.v ? 'Netowner'","where r.v->'roles' ? 'Netowner'").replace("}'=v::text","}'=(v->'roles')::text AND gridex_registry_import.historical_identity_v1(r,v,'2026-10-01','2026-10-02',now())")
driver=driver.replace("  query('stats-reset'", """  readiness=(area.parent/'readiness1000/model.sql').read_bytes()
  assert sha(readiness)=='8e06c39fa954c37b01630c8f163edf4edd2a9fa5a41e5f208f46711df24a9a8b'
  query('readiness',readiness.decode())
  assert sha((area/'counts.sql').read_bytes())=='"""+sha(counts)+"""'
  query('counts',(area/'counts.sql').read_text())
  query('stats-reset'""")
start=driver.index("  readiness=",driver.index("  b=certresult"))
driver=driver[:start]+"  final=certresult\n"+driver[driver.index("  reference=",start):]
driver=driver.replace('all three have identical complete response','identical complete responses original and optimized')
P('quickrun.py').write_text(driver)
