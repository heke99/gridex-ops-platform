import os,fcntl,time,tempfile,sys,json,subprocess as sp, socket
from pathlib import Path
assert os.getcwd()==str(Path(__file__).parent)
for family in (socket.AF_INET,socket.AF_INET6):
 try: socket.socket(family)
 except PermissionError: pass
 else: raise SystemExit('offline only')
exec(Path('base.py').read_text())
pg=Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
assert __debug__ and os.getuid()!=0
def ids(q):return re.sub(r'@(\d+)',lambda m:"'00000000-0000-4000-8000-"+m[1].zfill(12)+"'",q)
sql=ids('\n'.join(ddl)+'\n'+Path('test.sql').read_text()+'\nrollback;')
print(sql.count('CREATE TABLE public.'),'app tables,',sql.count('CREATE TRIGGER '),'triggers,',sql.count('CREATE FUNCTION '),'functions, SQL bytes',len(sql.encode()),'SHA256',hashlib.sha256(sql.encode()).hexdigest(),flush=True)
os.umask(0o077)
with open('/tmp/gridex-heavy820.lock','a') as lock:
 fcntl.flock(lock,fcntl.LOCK_EX)
 with tempfile.TemporaryDirectory(prefix='product940-',dir='/dev/shm') as tmp:
    env=dict(PATH='/usr/bin:/bin', LANG='C.UTF-8', TZ='UTC', HOME=tmp, TMPDIR=tmp)
    def run(*cmd): sp.run(cmd,check=True,env=env,cwd=tmp,stdout=sp.DEVNULL,timeout=12)
    run(pg/'initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','fixture')
    options="-h '' -p 55889 -k "+tmp+" -F -c shared_buffers=8MB -c max_connections=8 -c log_min_error_statement=panic"
    try:
        run(pg/'pg_ctl','-D','data','-l','server.log','-w','-o',options,'start')
        result=sp.run([pg/'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55889','-U','fixture','postgres'],input=sql,text=True,cwd=tmp,env=env,timeout=12)
        if result.returncode:sys.exit(1)
    finally:
        if (Path(tmp)/'data/postmaster.pid').exists():run(pg/'pg_ctl','-D','data','-m','fast','-w','stop')
print('PASS synthetic rows rolled back, cluster disposed')
