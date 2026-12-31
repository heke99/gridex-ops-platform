from preserve import group,checked,save,add,j
from hashlib import sha256
checked('mail901','files.sha256')
checked('joint894','files.sha256')
group('mail901','RESULTAT.md')
group('bill900','bill900.test.ts agentSupplyChain897.ts agentMeterDay897.ts inputs.sha256 first.log')
group('join904','join904.test.ts sources.tsv first.log inbox.sql series.sql inbox.check.sql series.check.sql')
for row in (j/'join904/sources.tsv').read_text().splitlines():
 source,n,name,h=row.split('\t')
 p=j/'join904/sql'/name
 assert sha256(p.read_bytes()).hexdigest()==h
 add(p)
group('paket902','update904.py')
for d in ['release905','meter905','owner905','z03907','plan908']:
 group(d,'files.sha256')
 for line in (j/d/'files.sha256').read_text().splitlines():
  h,p=line.split('  ',1)
  f=(j/d/p).resolve()
  assert sha256(f.read_bytes()).hexdigest()==h
  add(f,(j/d/p).absolute() if not p.startswith('..') else j/p[3:])
group('meter905','README.md check.log')
group('owner905','README.md')
group('paket902','update910.py')
for d in ['z03912','decision916','mail914','meter915','z03916']:
 group(d,'files.sha256')
 for line in (j/d/'files.sha256').read_text().splitlines():
  h,p=line.split('  ',1)
  f=(j/d/p).resolve()
  assert sha256(f.read_bytes()).hexdigest()==h
  add(f,(j/d/p).absolute() if not p.startswith('..') else j/p[3:])
group('ws913','db.log review1.md review2.md types.log lint.log socket.log next.bundle')
group('','review916a.md review916b.md review916c.md')
group('paket902','update920.py')
for d in 'mail917 terms918 scan921 view922 contact923 url924 click925 sign927 plan929 status930 together931 confirmed930 start932 merge933'.split():
 checked(d,'files.sha256')
 if (j/d/'README.md').exists():group(d,'README.md')
for d in ['join919','join928']:
 checked(d,'inputs.sha256')
 group(d,d+'.test.ts first.log sources.tsv')
group('paket902','update934.py')
for d in 'rpc934 start935 pdf936 confirmed937 start939 product940 issuer942 issuer950 presence953 view963 issuer967 view968/v972 client970 issuer972'.split():
 checked(d,'files.sha256')
 if (j/d/'README.md').exists():group(d,'README.md')
group('release937','manifest.tsv before.sql after.sql verify.py')
group('exception954','forward.sql selected.sql guard.inc files.sha256')
group('test973','issuer.bundle direct.log975 lint.log975 filter.log975 types.log975 scope.md security.md')
group('paket902','update976.py')
for d in 'client976 start982 delivery982 delivery1013 timing990 overlap981 overlap985 baseline1000 readiness1000 fast1000 fast1008 identity1006 commit1007 timing1010'.split():
 checked(d,'files.sha256')
group('test1012','whole.md release.md fix.bundle fixed.log types.log lint.log')
group('test973','independent.md release.md whole1.md whole2.md')
group('owner1006','bench2.py changes.py create.py counts.sql fast.sql forward.sql second.log')
group('owner1001','forward.sql quickrun.py legacy.sql make.py qualified.log guard1005.md')
group('registry982','pg.py app.cjs real.cjs load.cjs')
group('roles990','cases.json')
group('batch1011','app.cjs run.sh')
group('guard1013','review.md')
group('scope1011','review.md')
group('proof1014','counts.sql')
group('paket902','update1018.py')
save('isolated1018.zip')
