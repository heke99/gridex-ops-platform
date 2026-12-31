from pathlib import Path
import hashlib,difflib,re
assert __debug__
d=Path(__file__).parent.resolve()
j=d.parent
sha=lambda b:hashlib.sha256(b).hexdigest()
def pin(name,h):
 p=j/name
 b=p.read_bytes()
 assert p.resolve()==p and sha(b)==h,name
 return b.decode()
def store(name,b):
 if isinstance(b,str):b=b.encode()
 path=d/name
 assert path.resolve()==path and path.is_relative_to(d)
 path.parent.mkdir(parents=True,exist_ok=True)
 if path.exists():assert path.read_bytes()==b
 else:
  with path.open('xb') as f:f.write(b)
 print(name,sha(b))
fn='__tests__/first-mail-gate.test.ts'
base=pin('mail901/'+fn,'45f8817b5b8936ace7140ffd5e707f6818b8e1cd49f8d18e6ff3fc87321fbec9')
sql=pin('renumber1033/20270120679293_first_mail_gate.sql','edcaf346a1c2da4d21bc26adde416bb88f03ef899e034d5082233d4d1435d8e0')
assert pin('renumber1033/20270120679288_first_z03_owner_consent.sql','129968c6fb2006bddaf1086614c3d6c7a94277082ed8b6dd8e7f70ddf688da34').count('-- Keep automation preferences')==1
assert sql.count(pin('contact923/contact.sql','233872da7a9bafa2c86241ac3c9d548fcb19247e38ea4db326275f69dbdd360a'))==1
assert sql.count("raise exception 'signature_contact_unavailable' using errcode='23514'")==1
source=base.replace('20270120679209_','20270120679288_').replace('20270120679255_','20270120679293_')
assert sha(source.encode())=='6ba881718253a532de7515fa9204201a36b464d51db219c5c0938a16ee2ecdb2'
schema=Path('/tmp/gridex-maintenance870/supabase/schema.sql').read_bytes()
assert sha(schema)=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
fixture=pin('contact923/normalizer-fixture.sql','9b08769dd5cb8184a7a1506c7e21a2951bb2f3e06edcab30a2be5611485e6cb0')
normalizer,generated=fixture.split('alter table public.customers add ')
assert schema.count(normalizer.encode())==1
table=schema.split(b'CREATE TABLE public.customers (')[1].split(b'\n);')[0].decode()
columns=[generated.strip().rstrip(';'),'merged_into_customer_id uuid','archived_at timestamp with time zone','anonymized_at timestamp with time zone']
for c in columns:assert '\n    '+c+',' in table
old='    create table customers(id uuid primary key,company_id uuid,email text);'
new=normalizer+'    create table customers(id uuid primary key,company_id uuid,email text,\n      '+',\n      '.join(columns)+');'
assert source.count(old)==1
extra=(d/'new.inc').read_text()
assert extra.count('{ label:')==19 and extra.count("await db.exec('begin')")==extra.count("await db.exec('rollback')")==3
assert len(re.findall(r'^it\.each\(\[false,true\]\)',source,re.M))==3 and len(re.findall(r'^it\(',source,re.M))==2
# Place before original tests. Their entire text and order remain unchanged.
marker='afterAll(()=>db.close())\n'
assert source.count(marker)==1
result=source.replace(old,new).replace(marker,marker+extra)
assert result.replace(extra,'').replace(new,old)==source
assert result.count('readFileSync(')==2
assert not re.search(r'[ \t]+$',result,re.M)
store(fn,result)
store('after-renumber.patch',''.join(difflib.unified_diff(source.splitlines(True),result.splitlines(True),'a/'+fn,'b/'+fn)))
print('Static only. 8 original cases plus 1 normalized, 15 insertion stops and 4 pre-transport stops. No SQL or runtime tests run.')
