"""Static verifier of the complete original probe and its private extension."""
from pathlib import Path
import hashlib
src=Path('../owner905/probe.py').read_text()
assert hashlib.sha256(src.encode()).hexdigest()=='ae73a043f5188ee11828b2e04c4dd4af4278f05533501d5fdaf7124f20bcb2df'
src=src.replace("here/'fixture.sql'","here.parent/'owner905/fixture.sql'").replace("here/'candidate.sql'","here.parent/'owner905/candidate.sql'").replace("here/'owner-mail-preview.sql'","here.parent/'owner905/owner-mail-preview.sql'")
src=src.replace('ownerpg905-','mailpg914-').replace('                read_only(a,b)','                read_only(a,b)\n                signature_check(a,b)')
v=Path('probe.py').read_text()
assert src==v[:v.index('def signature_check(a,b):')]+v[v.index('os.umask(0o077)'):]
print('Original owner905 probe preserved')
