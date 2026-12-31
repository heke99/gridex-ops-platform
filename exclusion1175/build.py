from pathlib import Path
src=Path('base.sql').read_text()
src=src[src.index('SET LOCAL'):src.index('DROP INDEX')]+src[src.index('$route_ddl$,'):src.index('\n  EXECUTE replace(replace($route_ddl$',src.index('$route_ddl$,'))]+'\nEND $bind_references$;\n'
src=src.replace('Endast två uttryckliga interna PRODAT-bindningar i produktion kan dela','Endast styrkt Z01 och separat Z03 kan dela leverantörens utrymme för').replace('en källa. En okänd eller äldre bindning reserverar båda platserna.','en källa. En oklar roll reserverar alla platser.').replace('också båda platserna.','alla platser.')
src=src.replace('ALTER TABLE public.ediel_route_profiles ADD CONSTRAINT','ALTER TABLE public.ediel_route_profiles DROP CONSTRAINT ediel_route_profiles_platform_actor_role_excl;\nALTER TABLE public.ediel_route_profiles ADD CONSTRAINT')
src=src.replace("WHEN application_reference=@supplier_ref@ AND message_code IN ('Z01','Z03') THEN int4range(0,1)",'''WHEN application_reference=@supplier_ref@ AND message_code='Z01'
        AND ack_policy='contrl_only' AND ack_mode='contrl_only'
        AND NOT (metadata ?| ARRAY['siblingZ01','siblingDGI']) THEN int4range(0,1)
       WHEN application_reference=@supplier_ref@ AND message_code='Z03'
        AND ack_policy='contrl_and_aperak' AND ack_mode='contrl_and_aperak'
        AND metadata->>'message_code'='Z03' AND metadata->>'materialized_from'='platform_actor_routes'
        AND metadata->>'environment'='production'
@proof@
        THEN int4range(1,2)
       WHEN application_reference=@supplier_ref@ AND message_code IN ('Z01','Z03') THEN int4range(0,2)''')
src=src.replace("IN ('Z13','Z18')) THEN int4range(1,2)","IN ('Z13','Z18')) THEN int4range(2,3)").replace("ELSE int4range(0,2)","ELSE int4range(0,3)")
proof=[]
for key in ('siblingZ01','siblingDGI'):
 expr="(metadata->'%s')"%key
 proof.extend(["jsonb_typeof(%s)='object'"%expr,
              "%s-ARRAY['profile','mapping','channel','version']='{}'::jsonb"%expr,
              "jsonb_typeof(%s->'version')='number' AND %s->>'version' ~ '^[1-9][0-9]*$'"%(expr,expr)])
 for k in ('profile','channel','mapping'):
  proof.append("%s->>'%s' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'"%(expr,k))
src=src.replace('@proof@','\n'.join('        AND '+q for q in proof))
Path('scope.sql').write_text('-- Private test only. Run inside a single transaction with both verified SQL routines.\n'+src)
