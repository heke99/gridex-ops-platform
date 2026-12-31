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
