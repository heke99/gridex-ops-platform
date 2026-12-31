from pathlib import Path as P
import hashlib,difflib
s=P('../writer.sql').read_bytes()
assert hashlib.sha256(s).hexdigest()=='435004afa38eb419426809258972c5f232fc86e1cf969819ac7146177d91d38f'
old=s.decode()
anchor='   AND gridex_ediel_readiness.certificate_is_fetched_v1(c)\n   FOR SHARE;'
assert old.count(anchor)==1
new=old.replace(anchor,"""   AND gridex_ediel_readiness.certificate_is_fetched_v1(c)
   AND (NOT v_split OR (
    c.owner_ediel_id=v_receiver
    AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.owner_subaddress,c.metadata->>'owner_subaddress',c.metadata->>'ownerSubaddress']) sub
      WHERE nullif(btrim(sub),'') IS NOT NULL AND upper(btrim(sub)) IS DISTINCT FROM upper(v_sub))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.message_family,c.metadata->>'messageFamily',c.metadata->>'message_family']) fam
      WHERE nullif(btrim(fam),'') IS NOT NULL AND upper(btrim(fam))<>'PRODAT')
    AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.message_type,c.metadata->>'messageType',c.metadata->>'message_type']) typ
      WHERE nullif(btrim(typ),'') IS NOT NULL AND upper(btrim(typ)) NOT IN ('PRODAT','Z03'))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.metadata->>'businessCode',c.metadata->>'business_code']) restrict_code
      WHERE nullif(btrim(restrict_code),'') IS NOT NULL AND upper(btrim(restrict_code)) NOT IN ('*','Z03'))
   ))
   FOR SHARE;""")
for name,text in [('writer.sql',new),('writer.patch',''.join(difflib.unified_diff(P('../base.sql').read_text().splitlines(1),new.splitlines(1),'original','local')))]:
 with P(name).open('x') as out:out.write(text)
 print(name,hashlib.sha256(P(name).read_bytes()).hexdigest())
