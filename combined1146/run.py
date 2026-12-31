"""One disposable test checkout. Execute ONLY via run.sh under the offline wrapper."""
from pathlib import Path
from hashlib import sha256,sha1
import json,os,shutil,socket,subprocess as sp,tempfile,sys
D=Path(__file__).resolve().parent
assert __debug__ and sys.argv[1:]==['run']
for domain in (socket.AF_INET,socket.AF_INET6):
 try:socket.socket(domain)
 except PermissionError:pass
 else:raise SystemExit('IP socket access must be denied before creating a fixture')
tag='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
g=['git','--no-lazy-fetch','-C',str(D.parent/'save1048')]
base=Path('/tmp/gridex-bild536')
def pin(f,h):
 block=f.read_bytes()
 assert sha256(block).hexdigest()==h,f
 return block
pin(base/'package-lock.json','662eafe2ff93a1aeb35357f31a06526218a5018fd36a46beabe356c47205dae5')
assert json.loads((base/'node_modules/vitest/package.json').read_text())['version']=='4.1.9'
assert shutil.disk_usage('/dev/shm').free>768*1024**2
with tempfile.TemporaryDirectory(prefix='bill1134-',dir='/dev/shm') as tmp:
 t=Path(tmp)
 os.environ.update(HOME=tmp,TMPDIR=tmp)
 names='__tests__/monthly-draft-settings.test.ts __tests__/monthly-metering-windows.test.ts __tests__/ediel-metering-autopilot-completeness.test.ts __tests__/first-z03-owner-ui.test.ts lib scripts config components app supabase __tests__/helpers __tests__/fixtures __tests__/setup.ts docs types tsconfig.json package-lock.json package.json vitest.config.ts __tests__/r4456-internal-customer-to-draft.test.ts'.split()
 rows=sp.check_output(g+['ls-tree','-rz',tag,'--',*names]).split(b'\0')
 assert len(rows)>7000
 with sp.Popen(g+['cat-file','--batch'],stdin=sp.PIPE,stdout=sp.PIPE) as obj:
  for row in rows:
   if not row:continue
   info,name=row.split(b'\t',1)
   mode,kind,oid=info.split()
   assert kind==b'blob' and mode in [b'100644',b'100755']
   f=t/name.decode()
   assert f.is_relative_to(t) and '..' not in f.parts
   obj.stdin.write(oid+b'\n')
   obj.stdin.flush()
   head=obj.stdout.readline().split()
   assert head[0]==oid and head[1]==b'blob'
   block=obj.stdout.read(int(head[2]))
   assert obj.stdout.read(1)==b'\n' and sha1(b'blob '+head[2]+b'\0'+block).hexdigest()==oid.decode()
   f.parent.mkdir(parents=True,exist_ok=True)
   with f.open('xb') as out:out.write(block)
  obj.stdin.close()
  assert obj.wait()==0
 pin(t/'package-lock.json','662eafe2ff93a1aeb35357f31a06526218a5018fd36a46beabe356c47205dae5')
 pin(t/'supabase/schema.sql','483deb67a66844685d03335a2b7177dbf2fbeacf264a4d220c087283558ffd4c')
 pin(t/'__tests__/r4456-internal-customer-to-draft.test.ts','dd51c6a9c6caca85f609a7a5ed0691a3faf1ea63faec8dd93f0d25644e862d70')
 for name,h in [('monthlyMeteringWindows.ts','abad40d93ba0779d62504440676889a261ee4ab93ff0820a1c79da1b6e0f90b7'),('monthlyAutomation.ts','ceb7bb8fde0622ae58f5de390c7641c71679f2511830a6bbb276dea92aa9d855')]:
  (t/'lib/billing'/name).write_bytes(pin(D.parent/'point1145/work/lib/billing'/name,h))
 # Module caches belong to this temporary directory. No hard links.
 libs=t/'node_modules'; libs.mkdir()
 for child in (base/'node_modules').iterdir():
  if not child.name.startswith('.'):
   (libs/child.name).symlink_to(child.resolve())
 print('Prepared independent sources and isolated Vitest cache',tag,flush=True)

 extra='__tests__/first-z03-platform-selection.test.ts'
 guard='app/admin/platform/go-live/first-z03-actions.ts'
 for f,h in [(extra,'b3b8cf5b5e4d09a476a5bba603d240f802c05b970c4a79e7a15e3e8cd8fe79bb'),(guard,'2612573e1bb00e7d61abe291a4d8006702ee287dcc8f7e62e5a52bc2cbd205a1')]:
  (t/f).write_bytes(pin(D.parent/'gate1137/work'/f,h))
 tests=[extra]+['__tests__/'+n+'.test.ts' for n in ['first-z03-owner-ui','monthly-draft-settings','monthly-metering-windows','ediel-metering-autopilot-completeness']]
 strict='__tests__/customer-data-task-strict.test.ts'
 tasks='lib/customers/dataTasks.ts'
 windows='__tests__/monthly-metering-windows.test.ts'
 for f,h in [(strict,'511b080152685c1879423e332d50722eb3993baf6402f713c46314ed17e040f0'),(tasks,'4997265968b55adbfe6f34dc5a3d8013e77449a83b451987cc4aaf84f2a6efdd'),(windows,'5a845afc587ec7c5e46cf4296321832b0a3b9a4d44cd86c13a170dbcc230fe6e')]:
  data=pin(D.parent/('points1142/work' if f==windows else 'strict1143/work')/f,h)
  if f==windows:assert data.startswith((t/f).read_bytes())
  (t/f).write_bytes(data)
 tests.append(strict)
 (t/'check.cjs').write_bytes((D/'check.cjs').read_bytes())
 report=sp.run(['node','--max-old-space-size=700',str(libs/'vitest/vitest.mjs'),'run','--no-cache','--maxWorkers=1',*tests],cwd=t,stdout=sp.PIPE,stderr=sp.STDOUT)
 (D/'unit.log').open('xb').write(report.stdout)
 print('unit',report.returncode,flush=True)
 cfg=json.loads((t/'tsconfig.json').read_text())
 del cfg['include']
 cfg['compilerOptions']['incremental']=False
 cfg['files']=['lib/billing/monthlyMeteringWindows.ts','lib/billing/monthlyAutomation.ts',guard,extra,tasks,strict,windows]+[str(f.relative_to(t)) for f in (t/'types').glob('**/*.d.ts')]
 (t/'focused.json').open('x').write(json.dumps(cfg))
 types=sp.run(['node','--max-old-space-size=1664','check.cjs'],cwd=t,stdout=sp.PIPE,stderr=sp.STDOUT)
 (D/'types.log').open('xb').write(types.stdout)
 print('types',types.returncode,flush=True)
 raise SystemExit(report.returncode or types.returncode)
