from pathlib import Path as P
from hashlib import sha256
old=P('../contract1076/forward.sql').read_text()
assert sha256(old.encode()).hexdigest()=='2287184d4b94009b43dfe971a43a7e1375d50e730e77a16f36b253bd1c242bfd'
a="previous.metadata->>'company_email_revision' IS NULL"
assert old.count(a)==1
sql=old.replace(a,"(previous.metadata->>'company_email_revision' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') IS NOT TRUE").replace('A missing revision is ambiguous.','A missing or malformed revision is ambiguous.')
digest=lambda x:sha256(x.encode()).hexdigest()
prior,v1=P('../contract1076/digests').read_text().splitlines()
assert digest(old.split('$$')[1])==v1
new=digest(sql.split('$$')[1])
P('20270120679297_hold_signed_contract_mail_revision.sql').write_text(sql)
P('transition.sql').write_text(P('../pg1075/boundary.sql').read_text()+sql.replace(prior,v1)+P('../contract1076/pin.sql').read_text())
P('digests').write_text(prior+'\n'+new+'\n')
print(digest(sql),new)
