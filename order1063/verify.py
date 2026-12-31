"""Offline-only. Reconstruct the changed procedures from the unchanged candidate in memory."""
import hashlib, json, re
from pathlib import Path
src=Path('../sign1059/work/supabase/schema.sql').read_text()
old=Path('../lock1056/forward.sql').read_text()
forward=Path('forward.sql').read_text()
bridge=Path('transition.sql').read_text()
manifest=json.loads(Path('pins.json').read_text())
assert len(manifest)==7
def source(name):
    raw=src.split('CREATE FUNCTION '+name+'(',1)[1].split('\n--',1)[0].strip()
    tag=re.search(r' AS (\$[a-zA-Z_]*\$)',raw).group(1)
    return raw.split(' AS '+tag,1)[1].removesuffix(tag+';')
def sha(x):return hashlib.sha256(x.encode()).hexdigest()
def reconstruct(src,script,signature):
    found=[b for b in script.split('DO $lock_offer$')[1:] if "regprocedure:='"+signature+"'" in b]
    assert len(found)<=1
    if not found: return src
    b=found[0].split('END $lock_offer$;',1)[0]
    assert sha(src) in b
    for l,r in re.findall(r'(?s)d:=replace\(d,\$old\$(.*?)\$old\$,\$new\$(.*?)\$new\$\);',b):
        assert src.count(l)==1
        src=src.replace(l,r)
    assert sha(src) in b
    return src
assert forward.split('DO $lock_offer$')[0]==old.split('DO $lock_offer$')[0]
assert len(bridge.split('DO $lock_offer$'))==4
assert len(forward.split('DO $lock_offer$'))==7
for m in manifest[1:]:
    sig=m['target']
    orig=source(sig.split('(')[0])
    if 'before_new_business' in sig:
        patch94=next(Path('../renumber1033').glob('*79294_*.sql')).read_text()
        orig=orig.replace(patch94.split('$old$')[1],patch94.split('$new$')[1])
    assert sha(orig)==m['old']
    previous=reconstruct(orig,old,sig)
    full=reconstruct(orig,forward,sig)
    assert full==reconstruct(previous,bridge,sig)
    assert sha(full)==m['new']
    if full!=previous:
        for pattern in [r"RAISE EXCEPTION [^;]*;",r"gridex_production_settings.bind_order_v1\(.*?;",r"UPDATE public\.customer_contract_signature_requests .*?;"]:
            assert re.findall(pattern,previous,re.S|re.I)==re.findall(pattern,full,re.S|re.I)
        assert full.count('pg_advisory_xact_lock(')==1
        pos=full.index('pg_advisory_xact_lock(')
        assert 'from public.customers ' not in full[:pos].lower()
        locked=re.search('from public.customers[^;]+for update;',full[pos:],re.I)
        assert locked
        end=pos+locked.end()
        if 'before_new_business' in sig:
            assert end<full.index('bound_v1(')<full.index('ORDER BY a.id FOR SHARE')<full.index('FOR UPDATE OF bundle')<full.index('bind_order_v1(')
        elif '_v3(' in sig:
            assert end<full.index('bound_v1(')
        else:
            assert end<full.index('current_proof:=')<full.index('bind_order_v1(')
    print('PASS',sig.split('(')[0],sha(full))
for name,pin in [('gridex_contract_source_intake.facts_v1','3e252486ec1c9ed9f613be6906828a382bbb5fbe65a40b6e2a44900c9d45e488'),('public.gridex_finalize_customer_contract_signature_v2','9b9ae71c0fd73140a8db12a5c90ad2a8ada001f89077de284ad641e84a2e0c3a'),('gridex_production_settings.bind_order_v1','f19a946cc3889317a999e7a0ab475bb8a57fa1f44b76cc4363d9bd5070205430'),('public.gridex_release_waiting_new_business_v1','91f7ce59827a18d7496c6562afaed2f798d783f11c007d895416785d66139adb')]:
    assert sha(source(name))==pin
    print('PASS unchanged dependency',name,pin)
print('PASS static only. All 7 functions match at the common endpoint. No database or publication.')
