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
