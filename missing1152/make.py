from pathlib import Path as P
import difflib
source=P('../saknade644-TR3KdIQz/b')
def write(file,old,new):
 out=P(file)
 if out.exists():assert out.read_text()==new
 else:out.open('x').write(new)
 return ''.join(difflib.unified_diff(old.splitlines(1),new.splitlines(1),'a/'+file,'b/'+file))
file='lib/metering/missingValues/escalation.ts'
x=old=(source/file).read_text()
x=x.replace('type Question = Scope & {', '''type Question = Scope & {
  direction: 'consumption' | 'production'
  meteringPointId: string; supplyPeriodId: string; resolution: 'hour' | 'quarter_hour'
  contractId: string; contractVersion: string; signedVersion: string;''')
x=x.replace("kind: 'first'; operationKey: string","kind: 'first'; operationKey: string; bindingSha256: string")
x=x.replace('type Receipt = { operationKey: string }','type Receipt = { operationKey: string; bindingSha256: string }')
x=x.replace('ownerDeadline: { caseNumber:', 'ownerDeadline: { bindingSha256: string; caseNumber:')
x=x.replace('    complete: boolean','    complete: boolean\n    pins: readonly InquiryBinding[]\n    legacyClear: boolean')
x=x[:x.index('/** Kanonisk tid')]+P('identity.inc').read_text()+x[x.index('function trusted'):]
x=x.replace('  const caseNumber = missingValuesCaseNumber(q)',"""  const basis = missingValuesBinding(q)
  if (q.direction !== q.missing || !exactPin(basis, history)) return review('check_original_request')
  const {caseNumber,bindingSha256} = basis""")
x=x.replace('ownerDeadline.verified !== true','ownerDeadline.bindingSha256 !== bindingSha256 || ownerDeadline.verified !== true')
x=x.replace('receipt.operationKey !== operation','receipt.bindingSha256 !== bindingSha256 || receipt.operationKey !== operation')
x=x.replace("a.kind === 'first' && a.operationKey","a.kind === 'first' && a.bindingSha256 === bindingSha256 && a.operationKey")
patch=write(file,old,x)
file='__tests__/missing-values-escalation.test.ts'
x=old=(source/file).read_text()
x=x.replace('  missingValuesCaseNumber,','  missingValuesCaseNumber, missingValuesBinding,')
x=x.replace('const question = { ...scope,',"""const question = { ...scope, direction: 'consumption' as const, meteringPointId:'m1', supplyPeriodId:'s1',
  contractId:'c1', contractVersion:'v1', signedVersion:'sv1', resolution:'hour' as const,""")
x=x.replace('const caseNumber =','const pin=missingValuesBinding(question)\nconst {bindingSha256}=pin\nconst caseNumber =',1)
for n in ['e73','email','pending','first']:
 x=x.replace('const '+n+' = { ', 'const '+n+' = { bindingSha256, ')
x=x.replace('ownerDeadline: { caseNumber','ownerDeadline: { bindingSha256, caseNumber').replace('= { caseNumber, complete: true','= { pins:[pin], legacyClear:true, caseNumber, complete: true')
x=x.replace("    const q = input({ missing: 'production' })","""    const production = missingValuesBinding({...question,direction:'production'})
    const caseNumber = production.caseNumber
    const q = input({ missing: 'production', direction:'production',
      history:{...history,caseNumber,pins:[production]},
      ownerDeadline: {...input().ownerDeadline!,caseNumber,bindingSha256:production.bindingSha256} })""")
patch+=write(file,old,x)
if P('proposal.patch').exists():assert P('proposal.patch').read_text()==patch
else:P('proposal.patch').open('x').write(patch)
