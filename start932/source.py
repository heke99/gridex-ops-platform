from pathlib import Path
import hashlib,subprocess
rev='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
sources={
'components/admin/customers/contracts/ContractForms.tsx':'631-640 793-795 1235-1241',
'components/admin/customers/contracts/actions.ts':'657 872-892 1045 1145 1236 1415 1515',
'lib/customer-contracts/db.ts':'908-916 939 1169',
'components/admin/customers/CustomerIntakeForm.tsx':'552 1126-1157',
'app/admin/customers/actions.part-1.ts':'887-900 922-926 988-989',
'app/admin/customers/actions.part-2.ts':'921-923 1075-1081',
'lib/website/customerApplicationCore.ts':'12-21 397-400 412-413',
'lib/website/customerApplicationSchemas.ts':'842-863',
'lib/website/customerApplicationProcess.ts':'260-278',
'lib/website/applicationReview.ts':'319-351 604-606 781-789',
'lib/website/customerApplicationOnboarding.ts':'188-190 337-341',
'app/sign/contract/[token]/page.tsx':'179-180',
'lib/customer-operations/supplierSwitchOrchestration.ts':'40-57',
'lib/ediel/production/z03StartAuthority.ts':'42-54',
'supabase/schema.sql':'8343-8344 8350 123638-123656 125163-125166 134709 134745-134756 184252-184263',
'supabase/migrations/20270120679208_signed_contract_source_check.sql':'26 81 421-423',
'__tests__/normal-switch-explicit-start.test.ts':'295-321',
'../z03916/chain.sql':'33-34 39-41',
'../sign927/final.log':'1-4'}
with open('sources.txt','w') as stream:
 for path,sets in sources.items():
  b=Path(path).read_bytes() if path.startswith('../') else subprocess.check_output(['git','-C','../execution879','show',rev+':'+path])
  print(hashlib.sha256(b).hexdigest(),path,file=stream)
  rows=b.decode().splitlines()
  for cell in sets.split():
   nums=list(map(int,cell.split('-')))
   for i in range(nums[0],nums[-1]+1): print(i,rows[i-1],file=stream)
