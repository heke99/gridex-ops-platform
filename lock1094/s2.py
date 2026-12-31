from pathlib import Path as P
s=P('base.py').read_text()
k="insert into tenant_email_outbox(id,company_id,communication_log_id,email_type) values(@999,@1,@602,'contract.signature_requested')"
assert s.count(k)==1
p='    for index,change in enumerate(changes):'
assert s.count(p)==1
s=s.replace(p,"""    a('begin;')
    a(ids("${1};"),'23514')
    a("rollback;")
    assert preview()==valid
    print('PASS 79293 incomplete duplicate stopped at insert 23514, signed recipient duplicate also tested')
""".replace('${1}',k)+p)
s=s.replace('"'+k+'",',""" "insert into tenant_email_outbox(id,company_id,communication_log_id,email_type,customer_id,to_email) values(@999,@1,@602,'contract.signature_requested',@9,'recipient@example.invalid')",""")
P('base2.py').write_text(s)
P('probe2.py').write_text(P('probe.py').read_text().replace("Path('base.py')","Path('base2.py')"))
P('run2.sh').write_text(P('run.sh').read_text().replace(' probe.py ',' probe2.py '))
