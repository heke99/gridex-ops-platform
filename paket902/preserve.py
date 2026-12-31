from pathlib import Path
from hashlib import sha256
import zipfile, subprocess,re
here=Path(__file__).parent.resolve()
j=here.parent
files={}
def add(p,logical=None):
 p=Path(p)
 assert not p.is_symlink() and p.is_file() and p.stat().st_size<3*1024*1024,p
 data=p.read_bytes()
 assert not re.search(b'-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----',data)
 assert p.suffix not in ('.xml','.p12','.pem','.key','.env')
 name=(logical or p).relative_to(j).as_posix()
 assert name not in files or files[name]==data
 files[name]=data
def group(parent,seq):
 for s in seq.split():add(j/parent/s)
def checked(parent,manifest):
 base=j/parent
 add(base/manifest)
 for line in (base/manifest).read_text().splitlines():
  h,p=line.split('  ',1)
  path=(base/p).resolve()
  assert sha256(path.read_bytes()).hexdigest()==h,p
  add(path,base/p if not p.startswith("..") else path)
group('paket902','manadsprov.bundle preserve.py')
group('bind879','mottagare-a296edc03.bundle slut3.md slut4.md')
group('month888','frozen original.log fixed.log assembled896.log combined896')
group('wire885','before.files after.files before.log after.log dates885.test.ts sha-all compare before-887.log after-887.log cases887.test.ts sha887')
checked('wire885','receipt895')
checked('view898','files.sha256')
checked('meter892','files.sha256')
group('meter892','README.md check.log')
checked('mail889','files.sha256')
group('mail889','RESULTAT.md result.log try.log')
checked('verify891','patch.sha256')
group('verify891','README.md final.log')
group('bill894','bill894.test.ts agentSupplyChain894.ts agentMeterDay894.ts inputs.sha256 first.log')
group('join899','join899.test.ts sources.tsv first.log')
for row in (j/'join899/sources.tsv').read_text().splitlines():
 source,n,name,h=row.split('\t')
 p=j/'join899/sql'/name
 assert sha256(p.read_bytes()).hexdigest()==h
 add(p)
def save(name):
 archive=here/name
 text=''.join(sha256(data).hexdigest()+'  '+n+'\n' for n,data in sorted(files.items()))
 with zipfile.ZipFile(archive,'x',zipfile.ZIP_DEFLATED) as z:
  for n,data in files.items():z.writestr(n,data)
  z.writestr('sha256sums',text)
 with zipfile.ZipFile(archive) as z:
  assert z.testzip() is None
  assert z.read('sha256sums')==text.encode()
  assert all(z.read(n)==data for n,data in files.items())
 code=sha256(archive.read_bytes()).hexdigest()
 (here/(name+'.sha256')).write_text(code+'  '+name+'\n')
 print(len(files),archive.stat().st_size,code)
if __name__=='__main__':save('isolated902.zip')
