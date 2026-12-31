import os, socket, sys, re
from pathlib import Path
assert __debug__ and len(sys.argv)==2 and os.getuid()!=0 and not any(k.startswith('PG') for k in os.environ)
assert Path.cwd()==Path('/workspace/gridex-kontroll/las337/fakemail1072')
assert sys.argv[1] in ('check','snapshot1062')
for fam in [socket.AF_INET,socket.AF_INET6]:
    try: socket.socket(fam)
    except PermissionError: pass
    else: raise SystemExit('Only allowed under offline.py')
if sys.argv[1]=='snapshot1062':
    d=Path('/dev/shm/c1007-916a2jqg')
    sock=d/'.s.PGSQL.55007'
    assert sock.resolve()==sock and sock.is_socket() and sock.stat().st_uid==os.getuid()
    assert d.stat().st_uid==os.getuid() and d.stat().st_mode & 0o077==0
os.execvp('node',['node','archive.cjs',sys.argv[1]])
