from pathlib import Path
import hashlib,subprocess
roots={'start935':'9c36def7bc415fbf7f21217be06d1b87f53eab1e9698040aac8a2130ea46dbd5',
 'start939':'ae10fa4990cebd96a0816946e103d0da1be654c5938106b244ef7a2c9b8b5971',
 'sign927':'40bf7a20240b2483d997c4b4f5c5381caddf6525df096779173b9a41b2f9a5ed',
 'decision916':'37a6e91efe314f3f8fe6bd728ea8a2d60ceeb06bd59d8d1735da52aa83ce7c7e'}
def frozen(folder,file):
 root=Path('..')/folder
 m=(root/'files.sha256').read_bytes()
 assert hashlib.sha256(m).hexdigest()==roots[folder]
 d=(root/file).read_bytes()
 assert hashlib.sha256(d).hexdigest()+'  '+file in m.decode().splitlines(),file
 return d.decode()
def put(name,data):
 p=Path(name)
 if p.exists():
  assert not p.is_symlink() and p.stat().st_nlink==1 and p.read_text()==data,name
 else:
  with p.open('x') as out:out.write(data)
for name in 'base subject compare attempts fixtures chain origin original-read receipt'.split():put(name+'.sql',frozen('start939',name+'.sql'))
put('preview.sql',frozen('decision916','preview.sql'))
put('switch.ts',frozen('start939','work/lib/customer-contracts/receiptSwitchStart.ts'))
put('time.ts',subprocess.check_output(['git','-C','../issuer973','show','75b659c47:lib/time/stockholm.ts']).decode())
for f in ['seed.sql','frozen.sql']:put(f,frozen('sign927',f))
put('offer_start.sql',frozen('start935','offer_start.sql'))
s=frozen('start939','proof.cjs')
common=frozen('decision916','display.cjs')
prefix=common[:common.index(' const a=await show')]
decision=common[common.index(' const decision='):common.index(' const changes=')]
src=frozen('start935','sqlcheck.cjs')
selection=src[src.index('const selection='):src.index('const old=')]
adapter=Path('../start939/receipt-check.cjs').read_text()
assert hashlib.sha256(adapter.encode()).hexdigest()=='436d8e9f44fbb12be2de785b2ecca244eb72564154c36b9085bd3b1ab8dfbcf2'
schema=adapter[adapter.index(' create schema gridex_production_settings'):adapter.index(' insert into customer_contracts(')]
schema=schema.replace('@72','@104').replace('{"unchanged":true}','{"payment_obligation":{"fixture":true}}')
sign=frozen('start939','work/lib/customer-contracts/onlineSigning.ts')
early=sign[sign.index('async function requestedEarlyStart'):sign.index('export async function finalizeOnlineContractSignature')]
early_start=sign[sign.index('  const accepted = waiting'):sign.index('  if (!receipt) return { waiting: true as const }')]
put('early.ts','export '+early+'\nexport async function record(waiting,result,receipt,earlyStart,pending){\n'+early_start+'\n}')
check=frozen('start939','work/app/sign/contract/[token]/actions.ts')
put('readEarly.ts','export function read(formData){\n'+check[check.index('  const choices ='):check.index('  const methods =')]+'return Number.isSafeInteger(version)?version:null\n}')
put('tables.sql',schema)
put('final.cjs',s[:s.index('async function chain(){')]+selection+Path('collect.inc').read_text()+
 'async function chain(){\n const packets=await collect()\n'+s[s.index(' await main()\n'):s.index(' states.push("update customer_contracts set start_date_source=null')]+
 prefix+decision+Path('model.inc').read_text()+s[s.index('}\nchain().catch'):])
