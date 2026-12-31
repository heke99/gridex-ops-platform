from pathlib import Path as P
from hashlib import sha256
t=P('../combined1142')
x=(t/'run.py').read_bytes()
assert sha256(x).hexdigest()=='c19ee73092ced10457e5fcee5f247bcbacff0b313897991cdaf6588a6f63a34e'
s=x.decode().replace('point1141/work','point1145/work').replace('26b8add613443b9f71c64ddb0f1f3662707975d95acd1aa52ab0800efd9b80c4','abad40d93ba0779d62504440676889a261ee4ab93ff0820a1c79da1b6e0f90b7')
s=s.replace(" report=sp.run", """ strict='__tests__/customer-data-task-strict.test.ts'
 tasks='lib/customers/dataTasks.ts'
 windows='__tests__/monthly-metering-windows.test.ts'
 for f,h in [(strict,'511b080152685c1879423e332d50722eb3993baf6402f713c46314ed17e040f0'),(tasks,'4997265968b55adbfe6f34dc5a3d8013e77449a83b451987cc4aaf84f2a6efdd'),(windows,'5a845afc587ec7c5e46cf4296321832b0a3b9a4d44cd86c13a170dbcc230fe6e')]:
  data=pin(D.parent/('points1142/work' if f==windows else 'strict1143/work')/f,h)
  if f==windows:assert data.startswith((t/f).read_bytes())
  (t/f).write_bytes(data)
 tests.append(strict)
 (t/'check.cjs').write_bytes((D/'check.cjs').read_bytes())
 report=sp.run""")
s=s.replace('guard,extra]+','guard,extra,tasks,strict,windows]+')
s=s.replace("'--max-old-space-size=1270',str(libs/'typescript/bin/tsc'),'--noEmit','-p','focused.json'","'--max-old-space-size=1664','check.cjs'")
P('run.py').open('x').write(s)
P('run.sh').open('x').write((t/'run.sh').read_text())
