from pathlib import Path
import hashlib
def put(name,body):
 p=Path(name);p.parent.mkdir(parents=True,exist_ok=True)
 if p.exists():assert p.read_bytes()==body
 else:
  with p.open('xb') as f:f.write(body)
for root,sha in [('view963','2614ba4ae03164191f1374b068f41344209519fd71a1ad86ef8365c85e1b0b5f'),('issuer972','51dc005aeb8c792b31023ffacf63702f7c3696139506fd272065919fae36a638')]:
 folder=Path("../../"+root)
 manifest=folder/'files.sha256'
 assert hashlib.sha256(manifest.read_bytes()).hexdigest()==sha
 for line in manifest.read_text().splitlines():
  h,p=line.split('  ')
  data=(folder/p).read_bytes()
  assert hashlib.sha256(data).hexdigest()==h
  if root=='view963' and p.endswith('InventoryProof.ts'):continue
  if p.startswith(('lib/','app/')): put(p,data)
  if p.endswith('inventory-proof.test.ts'): src=data.decode()
  if p=='vitest.config.mjs':put(p,data.replace(b'alias:[',b"alias:[{find:'node-forge',replacement:'/tmp/gridex-forge867/1.7.0/node_modules/node-forge/lib/index.js'},"))
boiler=src[:src.index('const proof = ()')].replace('{ from }','{ from, rpc }')
boiler=boiler.replace("  first = signed('02')","""  for(let n=0;n<11;n++){
    real.push(signed((40+n).toString()))
    past.push(signed((60+n).toString(),other,true,-8,-1))
  }
  first = signed('02')""")
tail=Path('combined.inc').read_text()
put('__tests__/ediel-issuer-inventory-panel.test.ts',(boiler+tail).encode())
s=Path('../../issuer972/lib/time/stockholm.ts').read_bytes()
assert hashlib.sha256(s).hexdigest()=='1e817c9f7d56e4b1d04504d9e13d46ba4d6737d8b34b2c18c4c6853bca90257f'
put('lib/time/stockholm.ts',s)
