from pathlib import Path as P
from hashlib import sha256
a=P('../bill1141/run.py').read_bytes()
assert sha256(a).hexdigest()=='209aa445560958a6e16f4ad39c75ea3f8a3607d57e141cf0ac45fa41663680f7'
s=a.decode()
i=s.index(' for path,h in ')
s=s[:i]+s[s.index(' for name,h in '):]
s=s.replace(" names='lib"," names='__tests__/monthly-draft-settings.test.ts __tests__/monthly-metering-windows.test.ts __tests__/ediel-metering-autopilot-completeness.test.ts __tests__/first-z03-owner-ui.test.ts lib")
s=s.replace(" names='__tests__"," names='__tests__")
s=s[:s.index(' cmd=')]+"""
 extra='__tests__/first-z03-platform-selection.test.ts'
 guard='app/admin/platform/go-live/first-z03-actions.ts'
 for f,h in [(extra,'b3b8cf5b5e4d09a476a5bba603d240f802c05b970c4a79e7a15e3e8cd8fe79bb'),(guard,'2612573e1bb00e7d61abe291a4d8006702ee287dcc8f7e62e5a52bc2cbd205a1')]:
  (t/f).write_bytes(pin(D.parent/'gate1137/work'/f,h))
 tests=[extra]+['__tests__/'+n+'.test.ts' for n in ['first-z03-owner-ui','monthly-draft-settings','monthly-metering-windows','ediel-metering-autopilot-completeness']]
 report=sp.run(['node','--max-old-space-size=700',str(libs/'vitest/vitest.mjs'),'run','--no-cache','--maxWorkers=1',*tests],cwd=t,stdout=sp.PIPE,stderr=sp.STDOUT)
 (D/'unit.log').open('xb').write(report.stdout)
 print('unit',report.returncode,flush=True)
 cfg=json.loads((t/'tsconfig.json').read_text())
 del cfg['include']
 cfg['compilerOptions']['incremental']=False
 cfg['files']=['lib/billing/monthlyMeteringWindows.ts','lib/billing/monthlyAutomation.ts',guard,extra]+[str(f.relative_to(t)) for f in (t/'types').glob('**/*.d.ts')]
 (t/'focused.json').open('x').write(json.dumps(cfg))
 types=sp.run(['node','--max-old-space-size=1270',str(libs/'typescript/bin/tsc'),'--noEmit','-p','focused.json'],cwd=t,stdout=sp.PIPE,stderr=sp.STDOUT)
 (D/'types.log').open('xb').write(types.stdout)
 print('types',types.returncode,flush=True)
 raise SystemExit(report.returncode or types.returncode)
"""
P('run.py').open('x').write(s)
