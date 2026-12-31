"""Generate SQL to stdout only. No connection or execution."""
from pathlib import Path
from hashlib import sha256
import re,sys
D=Path(__file__).resolve().parent
def pinned(path,want):
    raw=(D/path).read_bytes()
    if sha256(raw).hexdigest()!=want: raise ValueError('input changed: '+path)
    return raw.decode()
def once(s,old,new):
    if s.count(old)!=1: raise ValueError('unexpected member3 anchor: '+old)
    return s.replace(old,new)
if len(sys.argv)!=2 or not re.fullmatch('/dev/shm/c1007-[a-z0-9_]{8}/data',sys.argv[1]):
    sys.exit('usage: python3 -IB build.py /dev/shm/c1007-xxxxxxxx/data')
base=pinned('../draft1081/member3.sql','420fcccfaaa26b6bb26774abf46c7d86d1c7913a01f0f5d6d0fef6575b0a5f48')
pinned('../context1102/fixture.sql','fdf91f575f6b1a24076de6468b1de1a46c341bff2c29dc4c5215e15a4613b839')
pinned('../chain1086/v2.sql','6efa8bd30c24823bb3ce606ae148e9b774abfdf081a05438d87c60c9cfafacc9')
pinned('../session1098/selection.ts','4a925bd9c69a467c957df76038fc6ed39516b8cac595b51baec5db27a9d0992a')
pinned('../plan1125/delta.json','47d7155f5afcdd96fc2a6bd428ee8c22aa08660fe30b78167a232c4c14a211e4')
pinned('../renumber1033/20270120679288_first_z03_owner_consent.sql','129968c6fb2006bddaf1086614c3d6c7a94277082ed8b6dd8e7f70ddf688da34')
setup=pinned('setup.sql','92c04692045bab571d2c1304784ae0bafcc674e2b87377497e3f8929878ca22e')
tabs=pinned('tabs.sql','7f8579c3b3cc115b971d6f6b710d49c5cbe033686d0a89b30fbddd0f9f533150')
s=once(base,'/dev/shm/c1007-7dlhjrq4/data',sys.argv[1])
s=once(s,'DO $mock$',setup+'DO $mock$')
s=once(s,'rollback to member;',tabs+'rollback to member;')
if s.count('\nROLLBACK;')!=1 or re.search(r'(?mi)^\s*(commit\b|grant\b|\\)',s):
    raise ValueError('unexpected transaction control, psql command or grant')
s+="""
SELECT 1 / (((SELECT count(*) FROM public.companies)=1
 AND NOT EXISTS (SELECT FROM public.companies WHERE id='11320000-0000-4000-8000-000000000002')
 AND NOT EXISTS (SELECT FROM gridex_first_z03.decisions)
 AND NOT EXISTS (SELECT FROM gridex_first_z03.receipts)
 AND NOT EXISTS (SELECT FROM public.ediel_outbox)
 AND NOT EXISTS (SELECT FROM public.tenant_email_outbox))::int);
"""
sys.stdout.write(s)
