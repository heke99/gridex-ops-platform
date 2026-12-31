import os,tempfile,hashlib,subprocess as sp,socket,shutil
from pathlib import Path
assert os.getuid()!=0 and not any(k.startswith('PG') for k in os.environ)
for af in [socket.AF_INET,socket.AF_INET6]:
 try:socket.socket(af)
 except PermissionError:pass
 else:raise RuntimeError('IP must be disabled')
s=Path('/tmp/gridex-maintenance870/supabase/schema.sql').read_bytes().decode()
assert hashlib.sha256(s.encode()).hexdigest()=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
sql='BEGIN;'
for table in ['ediel_go_live_events','ediel_production_readiness_checks']:
 start=s.index('CREATE TABLE public.'+table+' (')
 sql+=s[start:s.index('\n);',start)+3]
sql+=Path('check.sql').read_text()+Path(os.environ['MODEL']+'.sql').read_text()
pg=Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
assert shutil.disk_usage('/dev/shm').free>80*1024**2
with tempfile.TemporaryDirectory(dir='/dev/shm',prefix='pg1162-') as tmp:
 def ctl(c,*a,inp=None):
  sp.run([pg/c,*a],cwd=tmp,stdout=sp.DEVNULL,check=True,input=inp,timeout=35)
 ctl('initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','postgres')
 try:
  ctl('pg_ctl','-D','data','-o',f"-p 55162 -c listen_addresses='' -k {tmp} -c shared_buffers=8MB -c max_connections=12",'-l','output.log','-w','start')
  ctl('psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55162','-U','postgres','-d','postgres',inp=sql.encode())
 finally:
  if Path(tmp,'data/postmaster.pid').exists():ctl('pg_ctl','-D','data','-m','fast','-w','stop')
