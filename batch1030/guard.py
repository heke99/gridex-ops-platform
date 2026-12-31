from pathlib import Path as P
import hashlib
sha=lambda v:hashlib.sha256(v.encode()).hexdigest()
sql=P('single.sql').read_text()
assert sha(sql)=='2c9afe42759e2b7512df75691e2979bdcd3994931cf30c8757cef7a92dde428a'
cache=P('../fast1015/names.sql').read_text()
ready=P('../readiness1000/model.sql').read_text()
assert sha(cache)=='1ea81c18982bfdbafaf49f4f8b388b8664dff7b8fd821d892c47ba53b4dcb12f'
assert sha(ready)=='8e06c39fa954c37b01630c8f163edf4edd2a9fa5a41e5f208f46711df24a9a8b'
guard='\n'.join(cache.splitlines()[7:13]+ready.splitlines()[8:18])
assert guard.count('END IF;')==6
sql=sql.replace('DO $local$','SET LOCAL check_function_bodies=on;\nDO $local$').replace('END $local$;',guard+'\nEND $local$;')
P('guarded.sql').write_text(sql)
P('guarded.args').write_text('batch1030/guarded.sql@'+sha(sql)+' '+P('args').read_text().split(' ')[1])
print(sha(sql))
