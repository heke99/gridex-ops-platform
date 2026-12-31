from pathlib import Path
src=Path('../review1070/verify.py').read_text()
exec(src[:src.index('for name,e in v.items():')])
raw=Path('preprofile.log').read_text()
mods=json.loads(raw[raw.index('{'):])
assert len(mods)==27
for name,dig in mods.items():
 assert sha(source(name))==dig,name
 ref=j/'combined1067/work'/name
 if ref.exists(): assert sha(ref.read_bytes())==dig,name
 print(dig,name)
print('Verified all runtime modules for joint version.')
