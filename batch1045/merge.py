from pathlib import Path as P
from hashlib import sha256
import subprocess as sp
sha=lambda v:sha256(v.encode()).hexdigest()
def pin(f,h):
 x=P(f).read_bytes().decode()
 assert sha(x)==h,f
 return x
m,q,t=P('../ca1040/new.txt').read_text().splitlines()
a='../active1044/guarded.sql';b='../batch1041/'+m;c='../cost1044/full.sql'
pin(a,'4ef9aa0c6b391bc451d2b2daf29bd1756c841bbd03208509040c590c5e730319')
pin(b,'bb7fe65ab351d7edb372a7b52a483d7293224b10132f64210a1d82ff06035865')
pin(c,'ca974bec62de42e114acf7abe00524466d88a4eb97d7e48600439dd8cc8d3ff9')
s=sp.check_output(['git','merge-file','-p',a,b,c]).decode()
assert s==sp.check_output(['git','merge-file','-p',c,b,a]).decode()
def defs(f):
 return dict(l.split('\t') for l in P(f).read_text().splitlines())
base=defs('../batch1041/defs.tsv')
out=defs('../cost1044/full.tsv')
for n,h in defs('../active1044/defs.tsv').items():
 if base[n]!=h:
  assert base[n]==out[n]
  out[n]=h
assert len(out)==19
P('defs.tsv').write_text(''.join(n+'\t'+h+'\n' for n,h in sorted(out.items())))
for name,text in [(m,s),(q,pin('../cost1044/'+P(q).name,'6fd800690ce038c9bcb0ee20ac9341fc79346b6ecf50937ef64353709f170d6e')),(t,pin('../cost1044/'+P(t).name,'76ed5fc673fd67474321633784fe5d9b9664fde44925cfdf73e1d1f2c86d8a53'))]:
 p=P(name)
 p.parent.mkdir(parents=True,exist_ok=True)
 p.write_text(text)
 print(sha(text),name)
P(P(m).name).write_text(s)
P('args').write_text('batch1045/'+P(m).name+'@'+sha(s)+' '+P('../batch1041/args').read_text().split()[1]+'\n')
