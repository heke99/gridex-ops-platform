from pathlib import Path as P
import re,hashlib
file=P('v2joined.sql').read_text()
s=P('../chain1086/v2.sql').read_text()
assert hashlib.sha256(s.encode()).hexdigest()=='6efa8bd30c24823bb3ce606ae148e9b774abfdf081a05438d87c60c9cfafacc9'
selects=re.findall(r'^ (?:perform |select )[^;]+;',s.split('create function gridex_first_z03.version_material_v1')[1].split('end $$;')[0],re.M)
assert len(selects)>=7
d='''do $bindcheck$
declare
 c uuid;b uuid;u uuid;k uuid;login_id uuid;actor uuid;ct public.customer_contracts;
begin
'''
for stmt in selects:
 x=re.sub(r'into strict (release_id,readiness|ct|display,previous_choices)','',stmt)
 x=re.sub('^ (select|perform) ', ' perform ',x).replace('perform r.*','perform 1')
 print(x[:46])
 d+=x+'\n'
d+="""
 raise notice 'PASS independent SQL field resolution';
end $bindcheck$;
"""
P('resolution.sql').write_text(file[:file.index('do $checks$')]+d+'rollback;')
