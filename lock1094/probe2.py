def complaint_check(a,ids,kind,v,idnum):
 def hold(q):
  a('savepoint hold;')
  a(q,'P0001')
  a('rollback to hold; release hold;')
 lock=Path('../complaint1080/forward.sql').read_bytes()
 assert hashlib.sha256(lock).hexdigest()=='d710c6bd67a7b82f0a174dd0127b1acf517ad3a800fff36efdbc01aa147de976'
 gate=lock.decode().split('begin;')[1].split('commit;')[0]
 before="select proowner,prosecdef,proconfig,proacl from pg_proc where oid='gridex_first_mail.lock_mail_v1(uuid,text,uuid)'::regprocedure;"
 pin=a.one(before)
 typ=v['reviewed']['purpose']
 arg=ids(f"@1,'customer_email',@{idnum}")
 sid=ids(f'@{idnum}')
 logid=f"(select communication_log_id from tenant_email_outbox where id={sid})"
 q=f"select public.gridex_review_first_mail_v1({arg});"
 decision=ids(f"select public.gridex_confirm_first_mail_v1({arg},@4,'"+v['reviewed']['basis']+"',true);")
 assert json.loads(a.one(q))['basis']==v['reviewed']['basis']
 for after in [False,True]:
  a('savepoint check_complaint;')
  if after:
   a(gate)
   assert a.one(before)==pin
   assert json.loads(a.one(q))['basis']==v['reviewed']['basis']
   a('savepoint ok;')
   assert a.one(decision)=='t'
   a('rollback to ok;release ok;')
  a("update communication_logs set complained_at=now() where id="+logid+";")
  if after:
   hold(q)
   hold(decision)
  else:
   assert json.loads(a.one(q))['basis']==v['reviewed']['basis']
   assert a.one(decision)=='t'
  a('rollback to check_complaint;release check_complaint;')
 a('savepoint test_types;')
 a(gate)
 for purpose in ['contract.signature_requested','contract.confirmation_sent','contract.cooling_off_sent']:
  a(f"savepoint typ;update communication_logs set event_key='{purpose}',template_key='{purpose}' where id="+logid+f";update tenant_email_outbox set email_type='{purpose}' where id={sid};")
  get=f"select gridex_first_mail.lock_mail_v1({arg}) is null;"
  assert a.one(get)=='f'
  for change in ["complained_at=now()","status='complained'","company_id="+ids("@2"),"customer_id="+ids("@23"),"event_key='irrelevant'"]:
   a('savepoint bad;update communication_logs set '+change+' where id='+logid+';')
   assert a.one(get)=='t'
   a('rollback to bad;release bad;')
  a('rollback to typ;release typ;')
 a('rollback to test_types;release test_types;')
 assert a.one('select count(*)=0 from gridex_first_mail.decisions;')=='t'
 print('PASS',kind,'prior authenticated direct review and decision now reject complaint. 15 invalid scopes held. 3 matching holds readable. ACL unchanged. Synthetic only, rolled back.')
def guard(a,ids,kind,v,idnum):
 complaint_check(a,ids,kind,v,idnum)
 p="contract.signature_requested" if kind=='signature' else "contract.confirmation_sent"
 args=ids(f"@1,@4,@101,@9,@601,@603,@{idnum},'{p}'")
 reader='public.gridex_review_first_contract_mail_v1'
 writer='public.gridex_confirm_first_contract_mail_v1'
 assert json.loads(a.one("select "+reader+"("+args+");"))==v
 basis=v["reviewed"]["basis"]
 fp=v[kind+'Basis']
 contractHash="'"+v["contractHash"]+"'" if kind=='signature' else 'null'
 stmt="select "+writer+"("+args+",'"+basis+"','"+fp+"',"+contractHash+",true);"
 def blocked(q):
    a('savepoint hold;')
    a(q,'P0001')
    a('rollback to hold; release hold;')
 for k in (basis,fp):
    blocked(stmt.replace(k,'2'*64))
 blocked(stmt.replace(',true);',',false);'))
 if kind=='signature':blocked(stmt.replace(v["contractHash"],"4"*64))
 else:blocked(stmt.replace(',null,true);',",'"+'3'*64+"',true);"))
 blocked(stmt.replace(p,'contract.cooling_off_sent'))
 blocked(stmt.replace(uid(9),uid(999)))
 a('savepoint verify;')
 a("update communication_logs set complained_at=now() where id=(select communication_log_id from tenant_email_outbox where id='"+uid(idnum)+"');")
 blocked(stmt)
 a('rollback to verify;release verify;')
 a('savepoint temp_decision;')
 data=json.loads(a.one(stmt))
 assert data==dict(companyId=uid(1),bindingId=uid(4),id=uid(idnum),purpose=p,saved=True)
 assert a.one("select count(*)=1 from gridex_first_mail.decisions where purpose='"+p+"' and outbox_id='"+uid(idnum)+"';")=='t'
 blocked(stmt)
 a('rollback to temp_decision;release temp_decision;')
 assert a.one("select count(*) from gridex_first_mail.decisions;")=='0'
 print('PASS',kind,'matching review, stale data and repeat refused, wrong customer, complaint, unconfirmed and unrelated purpose refused, synthetic rollback')
from pathlib import Path
src=Path('base2.py').read_text()
for name in ['fixture914.sql','protected.sql','types.json']:
 src=src.replace("here/'"+name+"'","here.parent/'mail914/"+name+"'")
assert src.count('                signature_check(a,b)')==1
def confirmation(a,b):
 def ids(q):
    return re.sub(r'@(\d+)',lambda m:"'"+uid(int(m[1]))+"'",q)
 assert a.one("select gridex_first_mail.signature_contact_v1('"+uid(1)+"','"+uid(9)+"','recipient@example.invalid');")=='t'
 assert a.one("select gridex_first_mail.signature_contact_v1('"+uid(1)+"','"+uid(23)+"','recipient@example.invalid');")=='f'
 a(Path('fixture.sql').read_text())
 chain=Path('../z03912/chain.sql').read_text()
 a(chain[chain.index('create function proof912.signature('):chain.index('-- Only installed inside')])
 previous=Path('../confirmed930/confirmation-preview.sql').read_text()
 a(previous.replace('confirmation_preview_v1','old_confirmation_preview_v1'))
 a(Path('confirmation-preview.sql').read_text())
 fn='gridex_first_mail.confirmation_preview_v1'
 for role in ['anon','authenticated','service_role']:
    assert a.one(f"select has_function_privilege('{role}','{fn}(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)','execute');")=='f'
 args=[1,3,4,101,9,601,603,701]
 def read(ar=args):
    return ids('select '+fn+'('+','.join('@'+str(i) for i in ar)+')')
 def held(ar=args):return a.one(read(ar)+' is null;')=='t'
 def preview():
    reply=json.loads(a.one(read()+';'))
    assert set(reply)=={'reviewed','confirmationBasis'}
    assert re.fullmatch('[a-f0-9]{64}',reply['confirmationBasis'])
    assert reply['reviewed']['purpose']=='contract.confirmation_sent'
    assert reply['reviewed']['id']==uid(701)
    return reply
 plain=ids("select gridex_first_mail.owner_mail_preview_v1(@1,@3,@4,@101,@9,'customer_email',@701,null,null) is not null;")
 assert held()
 for mode in ('no','yes'):
    a('begin;set local fixture.poa='+mode+';'+ids(Path('seed.sql').read_text()))
    valid=preview()
    guard(a,ids,'confirmation',valid,701)
    assert a.one(plain)=='t'
    a(ids("""savepoint independent;
        insert into gridex_first_mail.decisions(company_id,channel,purpose,outbox_id,actor_id,binding_id,basis)
          values(@1,'customer_email','contract.signature_requested',@501,@3,@4,sha256('synthetic invitation'));
        insert into gridex_first_z03.first_messages(binding_id,message_id) values(@4,@891);
        insert into gridex_first_z03.receipts values(@4,@892,now());"""))
    assert preview()==valid
    assert a.one("select count(*) from gridex_first_mail.decisions where purpose='contract.confirmation_sent';")=='0'
    a('rollback to independent;release independent;')
    for i in range(len(args)):
       wrong=args.copy();wrong[i]=999
       assert held(wrong),i
    def trial(s,old=False):
       a('savepoint stage;'+ids(s)+';')
       if old:assert a.one(plain)=='t'
       assert held(),s
       a('rollback to stage;release stage;')
    trial("update communication_logs set contract_id=@999 where id=@702",True)
    a(ids("savepoint complaint;update communication_logs set complained_at=now() where id=@702 and status='queued';"))
    assert a.one(read().replace('confirmation_preview_v1','old_confirmation_preview_v1')+' is not null;')=='t'
    assert held()
    print('PASS queued complaint previously accepted, now held. POA =',mode)
    a('rollback to complaint;release complaint;')
    cases=[
      "insert into customer_cases values(@1,@9,'contract_validity_disputed','open',@601)",
      "insert into customer_protected_identities values(@1,@9,null)",
      "update customer_sites set protected_identity=true where id=@12",
      "update companies set outbound_frozen=true","update ediel_production_state set configuration_snapshot_id=@999",
      "update customer_contracts set snapshot_hash=repeat('d',64)",
      "update customer_contracts set contract_product_version_id=@999",
      "update customer_contract_documents set generation_snapshot='{}'",
      "update customer_contract_documents set storage_bucket='unknown'",
      "update tenant_email_outbox set provider_idempotency_key='other' where id=@701",
      "update tenant_email_outbox set communication_log_id=null where id=@701",
      "update tenant_email_outbox set to_email='other@example.invalid' where id=@701",
      'set local fixture.active=false','set local app.actor=@999',
      'update company_memberships set is_active=false','update gridex_first_z03.owner_bindings set revoked_at=now()',
      'update gridex_first_z03.decisions set contract_id=@999','update proof912.signed set digest=sha256(\'wrong\')',
      "update customers set archived_at=now() where id=@9","update customers set email='new@example.invalid' where id=@9",
      "update customer_contracts set company_id=@999","update customer_contracts set status='pending_signature'",
      "update customer_contracts set signed_version='changed'","update customer_contracts set signature_snapshot='{}'",
      "update customer_contracts set price_plan_version_id=@999","update customer_contracts set contract_price_snapshot_id=@999",
      "update customer_contract_signature_requests set used_at=null","update customer_contract_signature_requests set revoked_at=now()",
      "update customer_contract_signature_requests set recipient_email='other@example.invalid'",
      "update customer_contract_evidence set evidence_sha256=repeat('0',64)",
      "update customer_contract_documents set verified_at=null","update customer_contract_documents set customer_contract_id=@999",
      "update customer_contract_documents set document_sha256=repeat('d',64)",
      "update communication_logs set metadata=metadata||jsonb_build_object('signature_request_id',@999) where id=@702",
      "update communication_logs set metadata=metadata||jsonb_build_object('source','website_customer_applications') where id=@702",
      "update communication_logs set metadata=metadata||jsonb_build_object('company_email_revision',@999) where id=@702",
      "update communication_logs set idempotency_key='other' where id=@702",
      "update communication_logs set status='sent' where id=@702",
      "update tenant_email_outbox set attempts=1 where id=@701",
      "update tenant_email_outbox set subject='different' where id=@701",
      "update tenant_email_outbox set email_type='contract.cooling_off_sent' where id=@701",
      "update tenant_email_outbox set attachments='[]' where id=@701",
      """update tenant_email_outbox set attachments=jsonb_set(attachments,'{0,content}','"Zm9v"') where id=@701""",
      """update tenant_email_outbox set attachments=jsonb_set(attachments,'{0,content}','"%%"') where id=@701""",
      "update tenant_email_outbox set attachments=attachments||attachments where id=@701",
      "insert into communication_logs(id,company_id,event_key,metadata) select @777,@1,event_key,metadata from communication_logs where id=@702",
      "insert into gridex_first_mail.decisions(company_id,channel,purpose,outbox_id,actor_id,binding_id,basis) values(@1,'customer_email','contract.confirmation_sent',@701,@3,@4,sha256('other'))"
    ]
    if mode=='yes':cases += [
       'update powers_of_attorney set revoked_at=now()','update powers_of_attorney set customer_id=@999',
       "update customer_authorization_documents set file_checksum=repeat('e',64)",
       "update tenant_email_outbox set attachments=attachments-1 where id=@701",
       "update tenant_email_outbox set attachments=jsonb_build_array(attachments->1,attachments->0) where id=@701"]
    for s in cases:trial(s)
    a("savepoint stage;update communication_logs set metadata=metadata||jsonb_build_object('version',2) where id='"+uid(702)+"';")
    assert preview()['confirmationBasis']!=valid['confirmationBasis']
    a('rollback to stage;release stage;')
    assert preview()==valid
    assert a.one('select count(*) from gridex_first_mail.decisions;')=='0'
    a('rollback;')
    assert held()
    print('PASS online agreement, POA =',mode,'holds =',len(cases)+10,'including previously unbound log. Invitation and Z03 receipt do not approve confirmation.')
 print('PASS no application grant or transport, synthetic fixtures rolled back')
src=src.replace('                signature_check(a,b)','                signature_check(a,b)\n                confirmation(a,b)').replace("prefix='mailpg914-'", "prefix='confirmed937-'")
def specific_race(a,b):
 lock=Path('../complaint1080/forward.sql').read_bytes()
 assert hashlib.sha256(lock).hexdigest()=='d710c6bd67a7b82f0a174dd0127b1acf517ad3a800fff36efdbc01aa147de976'
 a(lock.decode())
 sid="'"+uid(501)+"'"
 logid=f"(select communication_log_id from tenant_email_outbox where id={sid})"
 q=f"select gridex_first_mail.lock_mail_v1('{uid(1)}','customer_email',{sid}) is null;"
 pid_b=int(b.one('select pg_backend_pid();'))
 assert a.one('select count(*)=0 from gridex_first_mail.decisions;')=='t'
 for purpose in ['contract.signature_requested','contract.confirmation_sent','contract.cooling_off_sent']:
  a(f"begin;update communication_logs set event_key='{purpose}',template_key='{purpose}',complained_at=null where id="+logid+f";update tenant_email_outbox set email_type='{purpose}' where id={sid};commit;")
  setflag='update communication_logs set complained_at=now() where id='+logid+';'
  assert a.one(q)=='f'
  b("begin;"+setflag)
  a("begin; set local statement_timeout='800ms';")
  assert a.one(q)=='t'
  a("rollback;");b("rollback;")
  a('begin;')
  assert a.one(q)=='f'
  b.start('begin;'+setflag);await_lock(a,pid_b)
  a('rollback;');b.finish();b('commit;')
  assert a.one(q)=='t'
  assert b.one('select complained_at is not null from communication_logs where id='+logid+';')=='t'
  print('PASS 79298',purpose,'log first held directly, reviewer first writer waits, committed complaint stops next check')
 assert a.one('select count(*)=0 from gridex_first_mail.decisions;')=='t'
src=src.replace('                confirmation(a,b)','                confirmation(a,b)\n                specific_race(a,b)')
exec(compile(src,'mail914/private-memory-copy','exec'))
