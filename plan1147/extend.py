from pathlib import Path as P
import hashlib
q=P(__file__).parent.parent/'plan1139/extend.py'
assert hashlib.sha256(q.read_bytes()).hexdigest()=='bcaf41ae1470ef01f4cf284a402a21d477c7926ac5469ce056f02a5f0ee8c60d'
exec(compile(q.read_text().rsplit("save('delta.json'",1)[0],str(q),'exec'))
prev=json.loads(checked('plan1139/delta.json','479c4385983cb4fb08f66b79ad92ed5e5ec1e73068d4e1a89efa4cbcd0a5861e'))
assert tree(i)==prev['previewOnly']=='607e13bb3cd8ccf8d9a8d27720a3e9ba0867477d'
assert prev['changes']==list(delta.values()) and prev['append']==append
checked('point1145/proposal.patch','252a161034297d595afb3f0611c2c0d4786dc0a55e59eff8e4421764f48c439f')
for p,area,b,h in [
 ('lib/billing/monthlyMeteringWindows.ts','point1145','fe647e0dc55f76beb0449fa3b64b2b1501666e33','abad40d93ba0779d62504440676889a261ee4ab93ff0820a1c79da1b6e0f90b7'),
 ('lib/billing/monthlyAutomation.ts','point1145','cb04d8995d7308a45f49ab868759995054c6d5cf','ceb7bb8fde0622ae58f5de390c7641c71679f2511830a6bbb276dea92aa9d855'),
 ('lib/customers/dataTasks.ts','strict1143','592f4f5a974bda765aa71100d6234bc70d41cbb5','4997265968b55adbfe6f34dc5a3d8013e77449a83b451987cc4aaf84f2a6efdd'),
 ('__tests__/monthly-metering-windows.test.ts','points1142','ceb841418ca7cc469d1b3282cef4c7a738ec9e94','5a845afc587ec7c5e46cf4296321832b0a3b9a4d44cd86c13a170dbcc230fe6e'),
 ('__tests__/customer-data-task-strict.test.ts','strict1143',None,'511b080152685c1879423e332d50722eb3993baf6402f713c46314ed17e040f0')]:
 f=area+'/work/'+p
 if b is not None:assert oid(get(plan['A'],p))==b
 if area=='points1142':assert P(f).read_bytes().startswith(get(plan['A'],p))
 add(p,f,b,h)
assert len(set(delta)|set(prior))==339
save('delta.json',dict(tree=t,basePlan='plan1064/plan.json',basePreview=plan['previewOnlyTreeWithoutDB01AndExports'],changes=list(delta.values()),append=append,previewOnly=tree(i)))
print('Preview including point1145',tree(i),len(set(delta)|set(prior)))
