from pathlib import Path
from hashlib import sha256
p=Path(__file__).resolve().parent
seed=p.parent/'seed1061/seed.sql'
assert sha256(seed.read_bytes()).hexdigest()=='9e4a21f7814fc3fbfff7ebd41039de728b5b6117040da1c2ae366972bc17ac67'
paths=['head.sql',str(seed),'grants.sql']
def read(n):return (p/n).read_text()
a=''.join(map(read,paths))
for src in ['manual','invoice_group_v1','invoice_price_series_test_v1']:
 for case in (['full','split'] if src=='manual' else ['issuer','missing','partial','excess','mismatch','exact']):
  a+=f"savepoint one_case;\nset local credit1119.source='{src}';\nset local credit1119.variant='{case}';\n"
  a+=read('fixture.sql')+read('check.sql')+'rollback to one_case;\nrelease one_case;\n'
a+="""
rollback;
select not exists(select from public.companies) and not exists(select from public.customer_invoices)
 and not exists(select from public.ediel_outbox) and not exists(select from public.outbound_requests)
 and current_setting('session_replication_role')='origin' as rolled_back_clean;
"""
assert 'replica;' not in a and 'commit;' not in a and 'disable trigger' not in a
(p/'cases.sql').write_text(a)
print(sha256(a.encode()).hexdigest())
