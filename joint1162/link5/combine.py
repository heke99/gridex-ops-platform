from pathlib import Path
import hashlib
def pin(p,h):
 b=Path(p).read_bytes()
 assert hashlib.sha256(b).hexdigest()==h
 return b.decode()
s=pin('../link4/fixtures.sql','040b5e84eb2baa004c2fc5986c296baf7da727e50228befb82b673caa7c4db9c')
old=pin('../../last1164/last.sql','cdd06a3b91d00055aa55ae17a8dab7b44bd2a7fd6496da2a1ef00197e38d8891')
new=old.replace("  AND (cardinality(d)=2 OR", """  AND (d[1]).metadata#>>'{previewMetadata,selection,trialGroupId}'=(d[2]).metadata#>>'{previewMetadata,selection,trialGroupId}'
  AND (cardinality(d)=2 OR""")
assert old!=new and old in s
Path('last.sql').write_text(new)
needle="RAISE EXCEPTION 'full chain rejected'; END IF; END$$;"
assert s.count(needle)==2
s=s.replace(needle,needle+'\n'+Path('extra.sql').read_text())
Path('check.sql').write_text('')
Path('before.sql').write_text(s)
Path('after.sql').write_text(s.replace(old,new))
Path('run.py').write_text(Path('../v4/run.py').read_text().replace("Path('fixtures.sql')","Path(os.environ['MODEL']+'.sql')"))
Path('run.sh').write_text(Path('../v4/run.sh').read_text().replace('env -i HOME','env -i MODEL="$1" HOME'))
