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
save('isolated904.zip')
