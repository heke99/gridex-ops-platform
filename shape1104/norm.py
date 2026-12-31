from pathlib import Path as P
from hashlib import sha256
x=P('../constraint1099/predicates.py').read_bytes()
assert sha256(x).hexdigest()=='86a16740c497d6668da09c7fcec2a9cdbf717d86f82d0ad59507d0b525eb724a'
v={};exec(x,v)
s=P('gridex_certificate_trust.local').read_text()+'\n'+P('public.ediel_certificates.local').read_text()
assert 'COPY ' not in s
s=__import__('re').sub(chr(10)+'{3,}',chr(10)*2,s)
for name,stmt in [('table',"check_table(block(s,'TABLE',TABLE))"),('when',"check_guard(block(s,'TRIGGER','ediel_certificates '+TRIGGER,'public'))"),('rls',"require(block(s,'ROW SECURITY',TABLE)==ENABLE,'rls')"),('immutable',"require(block(s,'TRIGGER',TABLE+' immutable_registration')==IMMUTABLE,'immutable')"),('acl',"""require(block(s,'ACL','FUNCTION '+FUNCTION)=='REVOKE ALL ON FUNCTION '+TRUST+'.'+FUNCTION+' FROM PUBLIC;','acl')""")]:
 try:eval(stmt,v,{'s':s});print('local',name,'PASS')
 except ValueError as e:print(e)
