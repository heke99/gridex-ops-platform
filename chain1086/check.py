from pathlib import Path
import hashlib,re
s=Path('../capture839/verified-schema.sql').read_text()
q=Path('v2.sql').read_text()
assert hashlib.sha256(q.encode()).hexdigest()=='6efa8bd30c24823bb3ce606ae148e9b774abfdf081a05438d87c60c9cfafacc9'
part=q[q.index('create function gridex_first_z03.version_material_v1'):q.index('create function gridex_first_z03.version_preview_v1')]
def verify(part,**aliases):
 for a,table in aliases.items():
    cols=set(re.findall(r'^    ([a-z0-9_]+) ',s.split('CREATE TABLE public.'+table+' (')[1].split('\n);')[0],re.M))
    refs=set(re.findall(r'\b'+a+r'\.([a-z0-9_]+)',part))
    assert not refs-cols,(table,refs-cols)
    assert refs
    print(table,len(refs))
# Alias m refers first to memberships and later to messages.
verify(part.split('select from public.ediel_messages m')[0],m='company_memberships')
verify(part.split('select from public.ediel_messages m')[1],m='ediel_messages')
verify(part,r='customer_contracts',ct='customer_contracts',a='customers',s='ediel_production_state',t='companies',p='metering_points',g='grid_owners',v='contract_publication_versions',pub='contract_publications',ta='tenant_contract_assignments',product='contract_product_versions',plan='price_plan_versions',bundle='legal_bundle_versions',price='contract_price_snapshots',d='legal_bundle_version_documents',o='platform_outbound_state',up='user_profiles')
selected=q.split('create function gridex_first_z03.selected_version_v1(')[1].split('end $$;')[0]
verify(selected,r='customer_contracts',ct='customer_contracts')
for x in ['session.id = v_session_id::uuid','session.user_id = v_user_id','session.not_after is null','u.email_confirmed_at is not null','u.deleted_at is null','u.banned_until is null','u.is_anonymous is not true','for share of u,s;']:
 assert x in s.lower(),x
for x in ['public.canonical_authenticated_tenant_context(c)',"actor,c,'switching.read'","actor,c,'switching.write'","login_id,release_id","auth.jwt()->>'session_id' is distinct from login_text","auth.jwt()->>'sub' is distinct from actor::text","au,ss,up nowait","first_review_session_required"]:
 assert x in part,x
assert q.index('for share of au,ss,up nowait')<q.index('ctx:=public.canonical_authenticated_tenant_context(c)')<q.index("auth.jwt()->>'session_id' is distinct from login_text")<q.index('login_id,release_id')
assert 'login_id' not in q[q.index('create function gridex_first_z03.version_preview_v1'):]
print('OK checked columns and context checks, no SQL execution.')
