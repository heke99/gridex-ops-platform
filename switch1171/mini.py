from pathlib import Path
import re,json
s=Path('read.sql').read_text()
print("begin; create schema gridex_ediel_readiness; create schema gridex_registry_import; create schema gridex_certificate_trust;")
def table(name,cols='',pat=''):
 fields=set(cols.split())
 for k in pat.split(): fields.update(re.findall(r'\b'+k+r'\.(\w+)',s))
 def typ(k):
  if k=='entity_id':return 'text'
  if k in ('id','approved_by','first_live_send_approved_by','attested_by','route_id') or k.endswith('_id') and 'ediel' not in k and k not in ('party_id','interchange_party_id'):return 'uuid'
  if k.startswith(('is_','supported_message_')):return 'jsonb' if k.startswith('supported') else 'boolean'
  if k in 'active auto_send_allowed allow_unencrypted_production certificate_required subaddress_required first_production_send_approved production_send_lock_enabled locked tls_required'.split():return 'boolean'
  if k in 'metadata auth_config identity wire_tuple'.split():return 'jsonb'
  if k.endswith('_at') or k in ('valid_from','valid_to'): return 'timestamptz'
  if k in ('route_version','default_test_flag','state_version'): return 'int'
  return 'text'
 print('create table '+name+'('+','.join(f+' '+typ(f) for f in sorted(fields))+');')
table('ediel_route_profiles','signing_mode certificate_id','p')
table('ediel_actor_settings','mailbox','st')
table('communication_routes','','cr')
table('company_market_party_routes','','m')
table('ediel_mailboxes','id company_id environment email_address is_active is_shared_platform_mailbox')
table('companies','id production_ediel_id production_mailbox ediel_shared_transport_mode is_active status lifecycle_status is_paused suspended_at closed_at archived_at')
table('ediel_certificates','id company_id scope owner_ediel_id owner_subaddress message_type message_family encryption_status metadata environment usage')
table('ediel_production_state','company_id state first_live_send_approved_by first_live_send_approved_at approved_by state_version')
table('ediel_send_locks','company_id environment locked')
table('gridex_ediel_readiness.production_attestations','company_id actor_role message_family identity ended_at settled_at attested_by held_digest id')
table('gridex_registry_import.route_market_current','route_id source_sha256')
table('gridex_registry_import.route_market_sources','route_id source_sha256 actor_id market wire_tuple')
table('canonical_ediel_profile_identities','company_id profile_id actor_role environment')
table('platform_actor_identifiers','actor_id identifier_type identifier_value is_verified valid_from valid_to')
table('platform_market_actors','id org_number status match_status')
table('actor_readiness_status','platform_market_actor_id ediel_id org_number')
table('platform_actor_routes','id actor_id party_id message_family environment registry_market is_verified status valid_from valid_to application_reference metadata auto_send_allowed interchange_party_id subaddress communication_type communication_address')
table('grid_owners','id environment company_id platform_market_actor_id ediel_id')
table('audit_logs','','al')
def ID(i):return '11710000-0000-4000-8000-%012d'%i
def val(y):
 if y is None:return 'NULL'
 if type(y) in (dict,list):y=json.dumps(y)
 return "'"+str(y).replace("'","''")+"'"
def add(tab,**kv):print('insert into '+tab+' ('+','.join(kv)+') values('+','.join(val(y) for y in kv.values())+');')
c,admin,g,a,r,cert,mb=[ID(i) for i in range(1,8)]
src='e'*64
env='production';owner='12345';send='45678';to='recipient@switch.invalid';frm='sender@switch.invalid'
add('companies',id=c,production_ediel_id=send,production_mailbox=frm,is_active=True,is_paused=False,status='active',lifecycle_status='active')
add('ediel_production_state',company_id=c,state='live',approved_by=admin,first_live_send_approved_by=admin,first_live_send_approved_at='now',state_version=3)
add('ediel_mailboxes',id=mb,company_id=c,is_active=True,environment=env,email_address=frm)
add('ediel_certificates',id=cert,company_id=c,owner_ediel_id=owner,usage='outbound_recipient',environment=env)
add('platform_market_actors',id=a,org_number='0000000000',status='active',match_status='verified')
add('actor_readiness_status',platform_market_actor_id=a,org_number='0000000000',ediel_id=owner)
add('platform_actor_identifiers',actor_id=a,identifier_type='EdielId',identifier_value=owner,is_verified=True)
add('platform_actor_routes',id=r,actor_id=a,party_id=owner,interchange_party_id=owner,registry_market='EL',status='active',message_family='PRODAT',environment=env,auto_send_allowed=True,is_verified=True,metadata={},communication_type='smtp',communication_address=to)
add('grid_owners',id=g,environment=env,platform_market_actor_id=a,ediel_id=owner)
add('gridex_registry_import.route_market_current',route_id=r,source_sha256=src)
add('gridex_registry_import.route_market_sources',route_id=r,source_sha256=src,actor_id=a,market='EL',wire_tuple={})
caps=[]
for n,role,ref,code,ack,scope in [(10,'supplier','23-DDQ-PRODAT','Z01','contrl_only','customer_masterdata'),(20,'esco','23-DGI-PRODAT','Z13','contrl_and_aperak','metering_access')]:
 st,pr,ch,mp=[ID(i+n) for i in range(4)]
 add('ediel_actor_settings',id=st,company_id=c,environment=env,actor_role=role,actor_ediel_id=send,ediel_id=send,application_reference=ref,default_application_reference=ref,is_active=True,production_send_lock_enabled=False)
 add('canonical_ediel_profile_identities',company_id=c,environment=env,actor_role=role,profile_id=st)
 meta=dict(platform_actor_route_id=r,platform_market_actor_id=a,sender_settings_id=st,materialized_from='platform_actor_routes',sourceSha256=src,message_code=code)
 add('ediel_route_profiles',id=pr,company_id=c,communication_route_id=ch,actor_setting_id=st,environment=env,environment_type=env,message_family='PRODAT',message_code=code,application_reference=ref,ack_mode=ack,ack_policy=ack,receiver_certificate_id=cert,receiver_source='fixed_counterparty',mailbox=frm,sender_ediel_id=send,own_ediel_id=send,receiver_ediel_id=owner,counterparty_ediel_id=owner,receiver_email=to,smtp_to=to,is_active=True,is_enabled=True,is_production_ready=True,production_mode='live',route_version=2,is_test_route=False,default_test_flag=0,subaddress_required=False,tls_required=True,encryption_mode='smime',transport_type='smtp',transport_security_mode='required_encrypted',certificate_required=True,security_policy_status='approved',allow_unencrypted_production=False,metadata=meta,message_standard='edifact',payload_format='edifact')
 add('communication_routes',id=ch,company_id=c,environment_type=env,is_active=True,route_scope=scope,route_type='ediel_partner',grid_owner_id=g,counterparty_ediel_id=owner,target_email=to,endpoint=to,target_system='production_ediel',market_party_role='grid_owner',route_group='grid_owner',supported_payload_version='PRODAT',supported_message_families=['PRODAT'],supported_message_codes=[code],auth_config=meta)
 add('company_market_party_routes',id=mp,company_id=c,route_profile_id=pr,communication_route_id=ch,environment=env,message_family='PRODAT',message_code=code,active=True,market_party_id=a,platform_actor_route_id=r,metadata=meta)
 add('audit_logs',company_id=c,entity_type='ediel_route_profile',entity_id=pr,action='verified_grid_owner_route_opened',metadata=dict(communicationRouteId=ch,mappingId=mp,receiverCertificateId=cert,platformActorRouteId=r,preparedVersion=2))
 caps.append(dict(actorRole=role,messageFamily='PRODAT',actorTestApproved=True,ready=True,routes=[dict(id=pr)],codes=['Z01','Z03'] if n==10 else ['Z13']))
print('create table opts(body jsonb);')
add('opts',body=dict(capabilities=caps,ownChanges=[]))
def fn(sig,result,sql):
 print('create function '+sig+' returns '+result+' language sql stable as $stub$ select '+sql+' $stub$;')
e='gridex_ediel_readiness.';reg='gridex_registry_import.'
for sig in ['canonical_actor_is_platform_admin(uuid)',e+'actor_is_super_admin_v1(uuid)',e+'verified_grid_owner_binding_v1(uuid,uuid,uuid)',e+'certificate_is_fetched_v1(ediel_certificates)',e+'verified_grid_owner_family_v1(actor_readiness_status,uuid,text)',reg+'grid_owner_utilts_tls_v1(jsonb)',reg+'utilts_request_application_v1(text)']:fn(sig,'boolean','true')
fn('canonical_tenant_operation_decision(uuid,text)','table(allowed boolean)','true')
fn('ediel_production_activation_options_v1(uuid,uuid,text)','jsonb','body from public.opts')
fn(e+'current_portal_identity_v1(uuid,text,text)','jsonb',val(dict(legalEdielId=send,unbEdielIds=[send],edielAddresses=[frm]))+'::jsonb')
fn(e+'new_business_role_v1(text)','text','$1')
fn(e+'verified_grid_owner_sender_v1(uuid,text,text,text)','jsonb',"'{}'::jsonb")
fn(e+'verified_grid_owner_applications_v1(text,text)','jsonb',val(dict(Z01=['23-DDQ-PRODAT'],Z03=['23-DDQ-PRODAT'],Z13=['23-DGI-PRODAT']))+'::jsonb')
fn(e+'verified_grid_owner_switch_targets_v1(uuid,uuid)','table(grid_owner_id uuid,platform_actor_id uuid,registry_route_id uuid)',','.join(val(y)+'::uuid' for y in (g,a,r)))
fn(reg+'route_tuple_v1(platform_actor_routes)','jsonb',"'{}'::jsonb")
fn('gridex_certificate_trust.valid_recipient_certificates_v1(uuid,text,text)','setof uuid',val(cert)+'::uuid')
print('create table ediel_route_history(route_version integer, company_id uuid,route_profile_id uuid,snapshot jsonb);')
fn('gridex_certificate_trust.certificate_fingerprint_v1(ediel_certificates)','text',"repeat('f',64)")
