from pathlib import Path
import hashlib,subprocess as sp,difflib
def sha(x):return hashlib.sha256(x).hexdigest()
repo='../save1048'
tag='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
changes=[
 ('lib/ediel/productionAttestation.ts','../summary1164/productionAttestation.ts','8820212d427b14f963c930f2abc4b0cd3f20f4f50287a562c3ed53128d561b8e'),
 ('lib/ediel/productionReadiness.part-2.ts','../summary1164/productionReadiness.part-2.ts','641c2155439135432b6af9316c06a46051eab887e40ad8d3222f55fa28b81533'),
 ('lib/ediel/productionReadiness.part-3.ts','../summary1164/productionReadiness.part-3.ts','9f3a869290b6c34bea6a0cb5ab753795aa7214a5b1ecf3504c8d6aa16c89873a'),
 ('app/admin/ediel/actors/review/page.tsx','../reload1150/after.tsx','b2c517e36297c52a91358149836ef1df1fc269962b43c11f3741fbc92a5048da'),
 ('lib/actor-registry/registryReviewArchive.ts','../reload1150/after.ts','630cba9f784995e48bb7152c106d0abf208f35c7ad068e1545d94eac1be06948')]
for kind,files in [('roles',changes[:3]),('receipt',changes[3:])]:
 out=[]
 base=Path(kind)
 for name,src,h in files:
  old=sp.check_output(['git','--no-lazy-fetch','-C',repo,'show',tag+':'+name])
  new=Path(src).read_bytes()
  assert sha(new)==h
  t=base/name;t.parent.mkdir(parents=True,exist_ok=True)
  t.open('xb').write(old)
  out.extend(difflib.diff_bytes(difflib.unified_diff,old.splitlines(True),new.splitlines(True),('a/'+name).encode(),('b/'+name).encode()))
 patch=b''.join(out);Path(kind+'.patch').open('xb').write(patch)
 sp.run(['git','apply','--check','--whitespace=error','-'],cwd=base,input=patch,check=True)
 sp.run(['git','apply','--whitespace=error','-'],cwd=base,input=patch,check=True)
 assert all(sha((base/name).read_bytes())==h for name,_,h in files)
 print(kind,len(files),sha(patch))
