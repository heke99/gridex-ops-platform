from pathlib import Path
import hashlib
s=Path('private.sql').read_text()
assert hashlib.sha256(s.encode()).hexdigest()=='15054daa542bdd6b23f940d7d5c70540658efdda59e878c7e80c03a81751e035'
def upd(old,new):
    global s
    assert s.count(old)==1,old
    s=s.replace(old,new)
upd("  src:=gridex_first_z03.source_v1(ct,b);","""  -- The tenant trigger refreshes locked_at and the current digest at signature.
  -- Validate each whole snapshot first. The signature preserves the pre-signing
  -- digest. Normalize only the known clock field for the cross-stage comparison.
  if (ct.tenant_communication_snapshot->>'company_id'=c::text
      and ct.tenant_communication_snapshot->>'snapshot_version'='gridex_tenant_communication_v1'
      and ct.tenant_communication_snapshot_sha256=
        encode(sha256(convert_to(ct.tenant_communication_snapshot::text,'UTF8')),'hex')
      and (ct.tenant_communication_snapshot->>'locked_at')::timestamptz=coalesce(ct.signed_at,ct.created_at)
      and (ct.signed_at is null or ct.signature_snapshot->>'tenant_communication_snapshot_sha256' ~ '^[0-9a-f]{64}$'))
     is not true then return null; end if;
  src:=gridex_first_z03.source_v1(ct,b);""")
upd("  intake:=gridex_contract_source_intake.bound_v1(ct,'Z03');","""  -- The customer selects the metering method later. Never set it on their behalf.
  intake:=gridex_contract_source_intake.bound_v1(ct,null::text);""")
upd("    'gridex/first-z03/owner/3',","    'gridex/first-z03/owner/4',")
upd("    doc.versions,ct.contract_offer_id,ct.tenant_communication_snapshot_sha256,","""    doc.versions,ct.contract_offer_id,gridex_ediel_readiness.contract_fingerprint_v1(ct),
    ct.tenant_legal_party_snapshot,ct.tenant_communication_snapshot-'locked_at',
    case when ct.signed_at is null then ct.tenant_communication_snapshot_sha256
      else ct.signature_snapshot->>'tenant_communication_snapshot_sha256' end,""")
upd("exception when no_data_found or too_many_rows then return null;","exception when no_data_found or too_many_rows or data_exception then return null;")
upd("     and ct.signature_snapshot->'switch_basis'=gridex_contract_source_intake.bound_v1(ct,'Z03')","""     and ct.signature_snapshot#>>'{switch_basis,requestedMethod}' in ('Z03','Z04')
     and ct.signature_snapshot->'switch_basis'=gridex_contract_source_intake.bound_v1(
          ct,ct.signature_snapshot#>>'{switch_basis,requestedMethod}')""")
upd("          and q.metadata->'accepted_switch_basis'=gridex_contract_source_intake.bound_v1(ct,'Z03')","""          and q.metadata#>>'{accepted_switch_basis,requestedMethod}' in ('Z03','Z04')
          and q.metadata->'accepted_switch_basis'=gridex_contract_source_intake.bound_v1(
            ct,q.metadata#>>'{accepted_switch_basis,requestedMethod}')""")
upd("     and r.metadata->'accepted_switch_basis'=ct.signature_snapshot->'switch_basis'","""     and r.metadata->'accepted_switch_basis'=ct.signature_snapshot->'switch_basis'
     and (not exists(select from public.customers x where x.id=u and x.company_id=c
                        and coalesce(x.customer_type,'private')='private')
          or (r.metadata#>'{accepted_order,payment_obligation,accepted}'='true'::jsonb
            and r.metadata#>'{accepted_order,payment_obligation}'=ct.signature_snapshot->'payment_obligation'))""")
schema=Path('../capture839/verified-schema.sql').read_text()
pins=[]
for name,types in [('public.gridex_lock_customer_contract_tenant_snapshot',''),('gridex_ediel_readiness.contract_fingerprint_v1','public.customer_contracts')]:
    body=schema.split('CREATE FUNCTION '+name+'(')[1].split('AS $$')[1].split('$$;')[0]
    pins.append("    ('"+name+"("+types+")'::regprocedure,'"+hashlib.sha256(body.encode()).hexdigest()+"'),")
upd("   select from (values\n","   select from (values\n"+'\n'.join(pins)+'\n')
Path('v2.sql').write_text(s)
