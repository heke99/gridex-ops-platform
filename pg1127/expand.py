from pathlib import Path as P
from hashlib import sha256
def read(n,h):
 x=P('../pg1075',n).read_bytes()
 assert sha256(x).hexdigest()==h
 return x.decode()
s=read('profile.py','9686aa6eea1784562e221bf77b8a999529b9c4da496eaf3fbfcff2f695c65e7f')
s=s.replace('/las337/pg1075','/las337/pg1127')
anchor="        log('PASS 7 signatures, owners, return types, ACL, config, prosrc')"
assert s.count(anchor)==1
s=s.replace(anchor,anchor+"""
        for i,(p,h,fn,expected_body) in enumerate((
          ('hold1078/20270120679297_hold_signed_contract_mail_revision.sql','ce904d98e968b2a3232ba766b944a67bc754ed10e76ee2b5f992aa70780678b9','public.gridex_queue_company_email_v1(uuid,jsonb,jsonb,text)','2c0c143edc22d983810edcaef9c0f8751615dc3453494259904a9075959aef3e'),
          ('complaint1080/forward.sql','d710c6bd67a7b82f0a174dd0127b1acf517ad3a800fff36efdbc01aa147de976','gridex_first_mail.lock_mail_v1(uuid,text,uuid)','82bfc2847fa85fcc573e1dfbc8f1efb4e03146ca4928147efd6b999566a4f609')
        ),79297):
            sql=pin(j/p,h).decode()
            assert not re.search(r'(?m)^\\s*\\\\',sql)
            attr="select proowner,prosecdef,proconfig,proacl from pg_proc where oid='"+fn+"'::regprocedure;"
            before=query('owner and acl before '+str(i),attr)
            assert before
            query('package A direct '+str(i),sql)
            assert query('owner and acl after '+str(i),attr)==before
            assert query('check definition '+str(i),"select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid='"+fn+"'::regprocedure;")==expected_body
        invariant('after both mail locks')
        log('PASS 79277-79298, direct SQL without transition')
""")
P('profile.py').write_text(s)
P('run.sh').write_text(read('run.sh','36b4637ec6b9bd68387377facae4af04c0553d06dde109725b7ade12f9821a87'))
compile(s,'profile.py','exec')
