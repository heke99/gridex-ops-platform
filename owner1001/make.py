from pathlib import Path
import hashlib
src=Path('/tmp/gridex-maintenance870/supabase/schema.sql').read_bytes()
assert hashlib.sha256(src).hexdigest()=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
s=src.decode()
def fun(name):
 start=s.index('CREATE FUNCTION '+name+'(')
 return s[start:s.index('\n--\n',start)].strip()
def swap(sql,x,y):
 assert sql.count(x)==1,x
 return sql.replace(x,y)
orig='public.ediel_verify_imported_grid_owners_v1'
inner='gridex_registry_import.reviewed_owners_with_history_v1'
entry='gridex_registry_import.verify_owner_outcomes_v1'
func=fun(orig)
func=swap(func,orig+'(',inner+'(').replace('LANGUAGE plpgsql SECURITY DEFINER','LANGUAGE plpgsql SECURITY INVOKER')
func=swap(func,'DECLARE\n b gridex_registry_import.batches','DECLARE\n declarations jsonb;\n b gridex_registry_import.batches')
func=swap(func," evidence:=jsonb_build_array(p_actor_user_id", """ PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 declarations:=gridex_registry_import.owner_xml_declarations_v1(b.source_bytes);
 evidence:=jsonb_build_array(p_actor_user_id""")
prior="EXISTS(SELECT FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor AND t.is_active AND t.actor_role<>'grid_owner')"
func=swap(func,prior,"""("""+prior+"""
       AND (candidate.actor_status='verified' AND candidate.claims=1
         AND EXISTS(SELECT FROM public.platform_actor_roles g WHERE g.actor_id=candidate.actor AND g.is_active
           AND g.actor_role='grid_owner' AND g.role_source='xml_import'
           AND g.metadata @> jsonb_build_object('market','EL','importRunId',b.import_run_id))
         AND NOT EXISTS(
           SELECT FROM public.platform_actor_roles h
           WHERE h.actor_id=candidate.actor AND h.actor_role IN ('ESP','ASP') AND h.is_active
           AND NOT EXISTS(SELECT FROM public.platform_actor_import_runs x
             WHERE x.id::text=h.metadata->>'importRunId' AND x.id<>p_ui_run_id
             AND x.import_type='companies_xml' AND x.safe AND x.started_at<=h.updated_at
             AND h.updated_at<b.created_at))
         AND gridex_registry_import.historical_owner_roles_v1(candidate.rec,
          (SELECT jsonb_agg(jsonb_build_object('actor_role',t.actor_role,'role_source',t.role_source,'metadata',t.metadata)
             ORDER BY t.id) FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor AND t.is_active
             AND t.actor_role<>'grid_owner'),declarations->candidate.legal,candidate.claims::integer)) IS NOT TRUE)""")
func=swap(func,'SELECT evidence||encode(sha256(convert_to(jsonb_build_array(candidate.item_id,candidate.actor,',"""SELECT evidence||encode(sha256(convert_to(jsonb_build_array(candidate.item_id,candidate.actor,
     (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor),""")
ent=fun(entry).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION')
assert ent.count(orig)==2
ent=ent.replace(orig,inner)
Path('forward.sql').write_text("begin;\nset local lock_timeout='5s';\n"+Path('legacy.sql').read_text()+'\n'+func+'\nREVOKE ALL ON FUNCTION '+inner+'(uuid,uuid,boolean,text) FROM PUBLIC,anon,authenticated,service_role;\n'+ent+'\ncommit;\n')
