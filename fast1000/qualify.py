from pathlib import Path
import hashlib
s=Path('owner1001.sql').read_text()
assert hashlib.sha256(s.encode()).hexdigest()=='77b05d4f4887cf0a0b1060e60e08d498a758dff1c07c3171d9db208e652d34d4'
anchor='DECLARE\n declarations jsonb; local_stamp jsonb;'
assert s.count(anchor)==1
p=s.replace(anchor,'<<verified_batch_source>>\n'+anchor)
anchor="convert_to(nx.records::text,'UTF8')=convert_to(records::text,'UTF8')"
assert p.count(anchor)==1
p=p.replace(anchor,anchor.replace('=convert_to(records::','=convert_to(verified_batch_source.records::'))
assert p.replace('verified_batch_source.records::','records::').replace('<<verified_batch_source>>\n','')==s
Path('qualified.sql').write_text(p)
