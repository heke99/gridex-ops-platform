from pathlib import Path as P
import hashlib,difflib
s=P('../v3/writer.sql').read_bytes()
assert hashlib.sha256(s).hexdigest()=='62f1d1a075c68b56bd8c763b75573350910def9e052f43f0bc9172e0852c5f77'
a=" IF NOT v_live OR p_candidate->>'prepared' IS NOT NULL THEN"
assert s.decode().count(a)==1
p=s.decode().replace(a,""" IF v_split THEN
  v_meta:=v_meta||jsonb_build_object('siblingZ01',p_candidate->'siblingZ01','siblingDGI',p_candidate->'siblingDGI');
 END IF;
"""+a)
P('writer.sql').write_text(p)
P('writer.patch').write_text(''.join(difflib.unified_diff(P('../base.sql').read_text().splitlines(1),p.splitlines(1),'original','local')))
