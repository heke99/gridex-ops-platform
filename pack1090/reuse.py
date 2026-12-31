import os,hashlib,subprocess
from pathlib import Path as P
def h(f):return hashlib.sha256(f.read_bytes()).hexdigest()
for a,b,x in [('verify877/supabase/schema.sql','capture839/verified-schema.sql','e43a5f62630e37d7212d71ad'),('extra715/run/supabase/schema.sql','release633-QpehFAGE/b/supabase/schema.sql','bc0f926db97bb62a140ace70')]:
 f,g=P(a),P(b)
 assert f.is_file() and g.is_file() and f.resolve()==f.absolute() and g.resolve()==g.absolute() and f.stat().st_nlink==1
 assert f.stat().st_mode==g.stat().st_mode and f.read_bytes()==g.read_bytes() and h(g).startswith(x)
 assert all(subprocess.run(['git','-C',str(q.parent),'rev-parse','--is-inside-work-tree'],capture_output=True).returncode==128 for q in (f,g))
 print(a,b,h(g),f.stat().st_size,flush=True)
 link=f.with_suffix('.reuse')
 link.symlink_to(os.path.relpath(g,f.parent))
 assert link.resolve()==g.resolve() and h(link)==h(f)
 link.replace(f)
 assert f.resolve()==g.resolve() and h(g)==h(f)
