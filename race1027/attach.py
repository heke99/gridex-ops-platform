"""Generate one in-memory splice only. Stdout with --emit, otherwise digest and syntax checks."""
import hashlib,sys
from pathlib import Path
here=Path(__file__).parent.resolve()
assert __debug__
digest=lambda text: hashlib.sha256(text.encode()).hexdigest()
source=here.parent/"batch1022"/"hooks.py"
base=source.read_text()
assert digest(base)=='9436b5d7c6ea60a4b78aa985bec2c1faccd3db0c4570ee588aa4ac61d0fa6657'
hook=(here/'race.py').read_text()
assert digest(hook)=='24bec2d701bdc3171924dc03f0e8e6ebb975d3f6477f876b76424875e6d53165'
compile(hook,'race.py','exec')
left,right=base.split("        db='case_negative'\n",1)
old="            saved=rpc('ediel_commit_registry_changes_v1',follow)"
assert right.count(old)==1 and "restored register following late error" in right[:right.index(old)]
new="""            pin(j/'race1027/race.py','"""+digest(hook)+"""')
            saved=runpy.run_path(str(j/'race1027/race.py'))['publish'](locals())"""
patched=left+"        db='case_negative'\n"+right.replace(old,new)
assert patched.replace(new,old)==base
compile(patched,'race1027_synthetic.py','exec')
if sys.argv[1:]==["--emit"]:
    sys.stdout.write(patched)
else:
    assert not sys.argv[1:]
    print("base",digest(base),"race.py",digest(hook),"assembled",digest(patched),"syntax ok, not run")
    print(new)
