from pathlib import Path
src=Path('../mail914/probe.py').read_text()
for name in ['fixture914.sql','protected.sql','types.json','signature-preview.sql']:
 src=src.replace("here/'"+name+"'","here.parent/'mail914/"+name+"'")
assert src.count('                signature_check(a,b)')==1
def confirmation(a,b):
 def ids(q):
    return re.sub(r'@(\d+)',lambda m:"'"+uid(int(m[1]))+"'",q)
 a(Path('../contact923/normalizer-fixture.sql').read_text())
 a(Path('../contact923/contact.sql').read_text())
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
exec(compile(src,'mail914/private-memory-copy','exec'))
