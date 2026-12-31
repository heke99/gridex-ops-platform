import os, socket, sys, re
from pathlib import Path
assert __debug__ and len(sys.argv) in (2,3) and os.getuid()!=0 and not any(k.startswith('PG') for k in os.environ)
assert Path.cwd()==Path('/workspace/gridex-kontroll/las337/joint1128')
assert sys.argv[1] in ('check','snapshot1062')
for fam in [socket.AF_INET,socket.AF_INET6]:
    try: socket.socket(fam)
    except PermissionError: pass
    else: raise SystemExit('Only allowed under offline.py')
if sys.argv[1]=='snapshot1062':
    assert len(sys.argv)==3 and re.fullmatch('/dev/shm/c1007-[a-zA-Z0-9_]{8}',sys.argv[2])
    d=Path(sys.argv[2])
    assert d.resolve()==d and d!=Path('/dev/shm/c1007-916a2jqg')
    assert (d/'data').resolve()==d/'data' and (d/'data').is_dir()
    assert (d/'data').stat().st_uid==os.getuid() and (d/'data').stat().st_mode & 0o077==0
    sock=d/'.s.PGSQL.55007'
    assert sock.resolve()==sock and sock.is_socket() and sock.stat().st_uid==os.getuid()
    assert d.stat().st_uid==os.getuid() and d.stat().st_mode & 0o077==0
else: assert len(sys.argv)==2
os.environ['F27_PIN']='final'
os.execvp('node',['node','mirror-final.cjs',*sys.argv[1:]])
