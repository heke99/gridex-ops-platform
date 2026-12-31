from pathlib import Path as P
from hashlib import sha256
import difflib
raw=P('../../capture839/verified-schema.sql').read_bytes()
assert sha256(raw).hexdigest()=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
s=raw.decode()
offset=s.index('CREATE FUNCTION public.ediel_production_activation_options_v1(')
source=s[offset:s.index('END $$;',offset)+7]+'\n'
def selection(src):
 q=src[src.index('  SELECT jsonb_agg(jsonb_build_object(\'id\',r.id,'):src.index('  IF routes IS NULL THEN')]
 assert q.count('INTO routes')==1
 return q
prefix="   AND (approval_route.fresh AND r.production_mode='disabled'"
assert source.count(prefix)==1
gate=P('gate.sql').read_text()
candidate=source.replace(prefix,gate+prefix)
assert candidate.replace(gate,'')==source
def body(z):
 return z.replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)
P('body.sql').write_text(body(candidate))
P('delta.patch').write_text(''.join(difflib.unified_diff(source.splitlines(True),candidate.splitlines(True),'base','review')))
