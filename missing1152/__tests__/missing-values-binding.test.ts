import { expect, it } from 'vitest'
import { missingValuesBinding as bind, planMissingValuesEscalation as plan, type InquiryBinding,
  type MissingValuesEscalation as Request } from '../lib/metering/missingValues/escalation'

const scope = {companyId:'tenant-A',environment:'production' as const,gridOwnerId:'network-A'}
const original = {...scope,customerId:'account-A',facilityId:'735999000000000006',meteringPointId:'meter-A',
  periodStart:'2026-10-31T23:00:00Z',periodEnd:'2026-11-30T23:00:00Z',direction:'consumption' as const,
  contractId:'contract-A',contractVersion:'v1',signedVersion:'sv1',resolution:'hour' as const,supplyPeriodId:'supply-A'}
const first=bind(original)
const step=first.caseNumber+'/email'
const originalDecision={...scope,channel:'email' as const,decisionId:'owner-A',verified:true,kind:'first' as const,
  operationKey:step,bindingSha256:first.bindingSha256}
function fixture(x: Partial<Request>={}):Request {
  const b=bind({...original,...x})
  const authorized={...scope,verified:true}
  return {...original,now:'2026-12-07T10:00:00Z',companyName:'Fiktivt bolag',authorized:true,missing:'consumption',
    agreement:{...authorized,status:'none'},contact:{...authorized,email:'unreachable@test.invalid'},e73Allowed:true,
    ownerDeadline:{caseNumber:b.caseNumber,bindingSha256:b.bindingSha256,verified:true,at:'2026-12-03T08:00:00Z'},
    approvals:[originalDecision],history:{complete:true,pins:[b],legacyClear:true,caseNumber:b.caseNumber,
      receipts:[],e73Reply:null,emailReply:'none',taskExists:false},...x}
}
it('skiljer riktning, miljö och bolag åt även när anläggningen är densamma',()=>{
  const keys=[first,bind({...original,direction:'production'}),bind({...original,companyId:'tenant-B'}),bind({...original,environment:'test'})]
  for(const field of ['caseNumber','scopeKey','bindingSha256'] as const)expect(new Set(keys.map(k=>k[field])).size).toBe(4)
  expect(plan(fixture({direction:'production',missing:'production'})).action).toBe('approval_required')
  expect(plan(fixture({missing:'production'})).action).toBe('review')
})
it('samma period i annan tidszon ger samma grund, mikrosekund ändrar perioden',()=>{
  const t=bind({...original,periodStart:'2026-11-01T00:00:00+01:00',periodEnd:'2026-12-01T00:00:00.000000+01:00'})
  expect(t).toEqual(first)
  const offset=bind({...original,periodStart:'2026-10-31T23:00:00.000001Z'})
  expect(offset.caseNumber).not.toBe(first.caseNumber)
  expect(offset.scopeKey).toBe(first.scopeKey)
})
it.each([{contractId:'contract-B'},{contractVersion:'v2'},{signedVersion:'sv2'},{meteringPointId:'meter-B'},
  {supplyPeriodId:'supply-B'},{resolution:'quarter_hour' as const}])('byter aldrig nyckel eller övertar underlag vid %j',change=>{
  const q=fixture(change), latest=bind(q)
  expect(latest.bindingSha256).not.toBe(first.bindingSha256)
  expect(latest.caseNumber).toBe(first.caseNumber)
  expect(latest.scopeKey).toBe(first.scopeKey)
  expect(plan(q)).toMatchObject({action:'approval_required',operationKey:step})
  const signatures=[{...originalDecision,bindingSha256:latest.bindingSha256}]
  const fresh={...q,approvals:signatures}
  expect(plan(fresh)).toMatchObject({action:'draft_email',operationKey:step})
  expect(plan({...fresh,ownerDeadline:fixture().ownerDeadline}).action).toBe('review')
  expect(plan({...fresh,history:fixture().history}).action).toBe('review')
  const old=fixture().history
  expect(plan({...fresh,history:{...old,pins:[first,latest]}}).action).toBe('review')
  expect(plan({...fresh,history:{...q.history,receipts:[{step:'email',operationKey:step,status:'reserved',
    bindingSha256:first.bindingSha256}]}}).action).toBe('review')
})
it.each(['contractId','contractVersion','signedVersion','supplyPeriodId','meteringPointId','direction','resolution'])(
  'ingen gissning vid saknat %s',key=>{
    for(const value of [null,undefined,'','  ']) expect(plan({...fixture(),[key]:value}).action).toBe('review')
  })
it.each([{customerId:'account-B'},{gridOwnerId:'network-B'},{periodStart:'2026-11-15T00:00:00Z'},
 {periodEnd:'2026-11-27T23:00:00Z'}])('samma bokningslås vid konkurrerande %j',change=>{
  const q=fixture(change)
  expect(bind(q).scopeKey).toBe(first.scopeKey)
  expect(bind(q).caseNumber).not.toBe(first.caseNumber)
  expect(plan({...q,history:{...q.history,pins:[first]}}).action).toBe('review')
})
it('äldre eller ofullständig bokning kräver kontroll, även utan synligt utskick',()=>{
  const q=fixture()
  for(const bad of [{pins:[]},{pins:[first,first]},{legacyClear:false},{legacyClear:undefined},
    {pins:[{...first,endMicros:first.startMicros}]}]){
    expect(plan({...q,history:{...q.history,...bad}} as Request).action).toBe('review')
  }
})
it('båda första besluten kräver rätt kanal och exakt avtalsversion',()=>{
  const q=fixture({contractVersion:'v2'})
  const agreement={...scope,status:'active' as const,verified:true,agreementId:'agreement-A',
      validFrom:'2026-10-01T00:00:00Z',validToExclusive:null}
  const decision={...originalDecision,channel:'e73' as const,operationKey:first.caseNumber+'/e73'}
  expect(plan({...q,agreement,approvals:[decision]})).toMatchObject({action:'approval_required',channel:'e73'})
  expect(plan({...q,agreement,approvals:[{...decision,bindingSha256:bind(q).bindingSha256}]})).toMatchObject({
    action:'propose_e73',operationKey:decision.operationKey})
})
it('modell av en låst historik, dubbelt försök och versionsbyte ger ett enda reserverat steg',()=>{
  // Each call is synchronous. Database transaction, locks and unique key must be verified separately.
  const pins:InquiryBinding[]=[]
  const reservations=new Map<string,Request['history']['receipts'][number]>()
  function acquire(q:Request) {
    const b=bind(q)
    const matching=pins.filter(row=>row.scopeKey===b.scopeKey && BigInt(row.startMicros)<BigInt(b.endMicros) &&
      BigInt(row.endMicros)>BigInt(b.startMicros))
    if(!matching.length){pins.push(b);matching.push(b)}
    const action=plan({...q,history:{...q.history,pins:matching,receipts:Array.from(reservations.values())}})
    if(action.action==='draft_email'){
      expect(reservations.has(action.operationKey)).toBe(false)
      reservations.set(action.operationKey,{status:'reserved',step:'email',operationKey:action.operationKey,bindingSha256:b.bindingSha256})
    }
    return action.action
  }
  expect(acquire(fixture())).toBe('draft_email')
  expect(acquire(fixture())).toBe('wait')
  const q=fixture({contractVersion:'v2'})
  expect(acquire({...q,approvals:[{...originalDecision,bindingSha256:bind(q).bindingSha256}]})).toBe('review')
  expect(acquire(fixture({periodStart:'2026-11-02T00:00:00Z'}))).toBe('review')
  expect(pins).toHaveLength(1)
  expect(reservations.size).toBe(1)
})
