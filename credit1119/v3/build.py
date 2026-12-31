from pathlib import Path
from hashlib import sha256
import re
p=Path(__file__).resolve().parent
a=(p.parent/'v2/snapshot.sql').read_text()
assert sha256(a.encode()).hexdigest()=='bc9d5f6d835ea70bc10a5f0424d941b99fff195f9beaa3c49ddf219612659b79'
base=(p.parents[1]/'verify1061/base.sql').read_text()
assert sha256(base.encode()).hexdigest()=='742642699f7cc0f52af5bd2de0b5e614265b1c9704d88dddfc6003b6db395bb1'
data={}
def collect(match):
 t=match.group(1)
 source=match.group(2)
 assert source.startswith('INSERT INTO '+t+' VALUES')
 data[t]=source.split(' VALUES',1)[1][:-1]
 if t.endswith('.process_class_catalog'):assert source in base
 return ''
a,k=re.subn(r'^do \$catalog\$ begin if exists \(select from (gridex_ediel_retention\.\w+_catalog)\) then [^\n]+\n(INSERT INTO [^;]+;)',collect,a,flags=re.M)
assert k==3
x='do $catalog$ begin\n'
for t,v in data.items():
 x+=f"if exists (select * from {t} except all values {v}) then raise exception 'unexpected {t}'; end if;\n"
 if t.endswith('.process_class_catalog'):
  x+=f"if exists (values {v} except all select * from {t}) then raise exception 'missing base.sql {t}'; end if;\n"
for t,v in data.items():
 if not t.endswith('.process_class_catalog'):
  x+=f"insert into {t} select * from (values {v} except all select * from {t}) as missing;\n"
  x+=f"if exists (values {v} except all select * from {t}) then raise exception 'missing fixture {t}'; end if;\n"
x+='end $catalog$;\n'
a=a.replace('end $guard$;\n','end $guard$;\n'+x).replace('-- Restore only three empty fixture catalogs per billingUnderlayFixture and r4456-invoice-correction-chain.','')
(p/'snapshot.sql').write_text(a)
print(sha256(a.encode()).hexdigest())
