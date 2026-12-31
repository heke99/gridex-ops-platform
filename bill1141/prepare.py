from pathlib import Path
from hashlib import sha256
from difflib import unified_diff
p=Path(__file__).resolve().parent
def read(n,h):
 b=(p.parent/'bill900'/n).read_bytes()
 assert sha256(b).hexdigest()==h
 return b.decode()
original=read('bill900.test.ts','26111479ed3f45c02fdec6c64f43778c103b2526905a855db4f1037239600e00')
s=original
begin=s.index('it.each([1,11,21])')
end=s.index("it('1 000 kWh",begin)
body=s[begin:end]
s=s[:begin]+body.replace('[1,11,21]','[1,11]')+(p/'missing.inc').read_text()+body.replace('[1,11,21]','[21]')+s[end:]
needle="    await monthly(a,'ready')"
assert s.count(needle)==1
s=s.replace(needle,needle+'\n    await assertMonthTrace(true)')
needle="path === 'ready' ? 720 : 0"
assert s.count(needle)==2 and "if(path==='ready')return" in s
s=s.replace(needle,'0')
assert s.count("await assertIsolated(")>=original.count("await assertIsolated(")
for n,t in [('bill1134.test.ts',s),('change.patch',''.join(unified_diff(original.splitlines(True),s.splitlines(True),'bill900.test.ts','bill1134.test.ts')))]:
 f=p/n
 if f.exists():assert f.read_text()==t
 else:
  with f.open('x') as out:out.write(t)
 print(sha256(t.encode()).hexdigest(),n)
