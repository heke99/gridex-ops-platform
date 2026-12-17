import { describe, expect, it } from 'vitest'
import { selectAgreement, observeAgreementEnd, approvalWatch, assessLifecycle, classifyActorTest, type FunctionScope, type Step, type Review, type Event, type Check } from '@/lib/ediel/rulebook/companyLifecycle'

const scope: FunctionScope = {
  company: 'A', actor: 'supplier-A', model: 'P2', role: 'DDQ', purpose: 'switch', environment: 'production',
  family: 'PRODAT', code: 'Z03L', agent: 'Gridex', route: 'r1', mandate: 'm1', system: 's1', version: 'v1',
}
const at = '2027-03-31T23:59:59.999999Z'
const changed = { ...scope, route: 'r2', mandate: 'm2', version: 'v2' }
const first: Step[] = ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07']
const checks: Record<Step, Check[]> = {
  B01: ['identity','signatories','admins','owners','uniqueCompany'],
  B02: ['registration','agreement','publication','contact'],
  B03: ['bothAgreements','priorApproval','notification','responsibilities','mandate','staff','revocationCheck'],
  B04: ['route','certificate','uniqueAllocation','system'],
  B05: ['typeApproval','caseSelection'],
  B06: ['actorApproval','testResource','portal','testArea','technicalData'],
  B07: ['agreementStarted','bothSignatures','registration','contact','accessBasis','billingParty','exceptions','certificate','route','system','mandate','revocationCheck','typeApproval','actorApproval'],
  B08: ['singleReader','classification','splitAttachments','original','effectRight'],
  B09: ['routePlan','notification','openReplies','newAssignments','cutover','noOverlap'],
  B10: ['changeEffective','oldRightsClosed','original','route','approvalLoss'],
  B11: ['restored','caseSelection','testResource','portal','testArea','technicalData'],
  B12: ['revocation'],
  B13: ['permissions','series','powers','invoices','users','integrations','pendingAcks','processes','successors'],
  B14: ['interfacesClosed','delegationsClosed','routesClosed','obligationsSettled','reconciled'],
  B15: ['retainedBasis','retentionCategory','disclosure','historyPeriod','original'],
}
function event(step: Step, target = scope): Event {
  const keys = step === 'B11' ? [...checks.B11, ...checks.B07] : checks[step]
  return { step, scope: target, at, actorTest: { registered: target, counterparty: '91100', indicator: 'absent' },
    originalDeadline: '2027-04-02T00:00:00Z', evidence: keys.map(key => ({
    key, scope: target, reference: step + '/' + key, from: step === 'B11' ? '2027-03-31T23:00:00Z' : '2027-01-01T00:00:00Z', until: '2027-05-01T00:00:00Z',
  })) }
}
function run(...events: Event[]): Review {
  return assessLifecycle(scope, events)
}
const active = first.map(s => event(s))
const plan = { ...event('B09'), replacement: changed, notifiedOn: '2027-03-17', changeOn: '2027-04-01' }
const change = { ...event('B10', changed), lostOn: '2027-04-01', lostAt: '2027-03-31T22:30:00Z' }
const restored = event('B11', changed)
const closed = [...active, event('B12'), event('B13'), event('B14')]

describe('R44.3 B01–B15 review without dispatch rights', () => {
  const cases = [...active, event('B08'), plan, change, restored, ...['B12','B13','B14','B15'].map(s => event(s as Step, changed))]
  it.each(cases.map((e,i) => [e.step, i] as const))('%s needs its own evidence and cannot borrow an identity', (step,i) => {
    const prefix = cases.slice(0,i), current = cases[i]
    expect(run(...prefix,current).decisions.at(-1)).toMatchObject({ step, outcome: 'supported' })
    for (const proof of current.evidence) {
      const evidence = current.evidence.filter(p => p !== proof)
      expect(run(...prefix, { ...current, evidence }).decisions.at(-1)?.missing).toContain(proof.key)
    }
    const foreign = { ...current, scope: { ...current.scope, company: 'B' } }
    expect(run(...prefix, foreign).decisions.at(-1)?.outcome).toBe('review')
  })
  it('B01 ambiguous party and mixed roles require selection first', () => {
    for (const model of ['P6','P7','P5'] as const) {
      const mixed = { ...scope, model }
      expect(assessLifecycle(mixed,[event('B01',mixed)]).phase).toBe('new')
    }
  })
  it('B03 does not accept an expired mandate, even a microsecond at the boundary', () => {
    const input = event('B03')
    const evidence = input.evidence.map(p => p.key === 'mandate' ? { ...p, until: at } : p)
    expect(run(...active.slice(0,2), { ...input, evidence }).phase).toBe('registered')
  })
  it('B05 permits shared system evidence only for identical combinations. B06 never borrows actor approval', () => {
    for (const step of ['B05','B06'] as const) {
      const input = event(step)
      const trial = (other: FunctionScope) => run(...active.slice(0, first.indexOf(step)), { ...input,
        evidence: input.evidence.map(p => ({ ...p, scope: other })) }).decisions.at(-1)?.outcome
      expect(trial({ ...scope, company: 'B', actor: 'B' })).toBe(step === 'B05' ? 'supported' : 'review')
      expect(trial(changed)).toBe('review')
    }
  })
  it('B07 cannot reuse a role from another assignment or a different environment', () => {
    const input = event('B07')
    for (const patch of [{ mandate: 'other' }, { role: 'DGI' as const }, { environment: 'test' as const }, { code: 'Z04' }]) {
      expect(run(...active.slice(0,6), { ...input, evidence: input.evidence.map(p => ({ ...p, scope: { ...scope, ...patch } })) }).phase).toBe('actor')
    }
  })
  it('B09 holds insufficient notice. B10 preserves original deadline and uses actual approval loss for retest', () => {
    expect(run(...active,{ ...plan, notifiedOn: '2027-03-19' }).phase).toBe('active')
    expect(run(...active,plan,{ ...change, lostOn: null }).phase).toBe('retest')
    expect(run(...active,plan,change)).toMatchObject({ phase: 'retest', retestBy: '2027-04-15', originalDeadline: active[0].originalDeadline })
    expect(run(...active,plan,change,event('B11')).phase).toBe('retest')
    expect(run(...active,plan,change,restored).phase).toBe('active')
  })
  it('V27 starts on loss, not the scheduled switch. New evidence is indispensable even after the deadline', () => {
    const lateLoss = { ...change, at: '2027-04-03T11:00:00Z', lostOn: '2027-04-03', lostAt: '2027-04-03T08:00:00Z', originalDeadline: '2027-04-30T12:00:00Z' }
    const lateAttempt = { ...restored, at: '2027-04-20T12:00:00Z' }
    const review = run(...active,plan,lateLoss,lateAttempt)
    expect(review).toMatchObject({ phase: 'retest', retestBy: '2027-04-17', originalDeadline: active[0].originalDeadline })
    expect(review.decisions.at(-1)?.missing).toContain('actorApproval')
    expect(run(...active,plan,{ ...change, lostOn: '2027-04-03' },restored)).toMatchObject({ phase: 'retest', retestBy: null })
  })
  it('B12 revocation blocks planned and retest routes without reopening the old mandate', () => {
    expect(run(...active,plan,event('B12'),change).phase).toBe('restricted')
    expect(run(...active,plan,change,event('B12',changed),restored).phase).toBe('restricted')
  })
  it('B13 missing successors require escalation. B14 and B15 do not reactivate ordinary access', () => {
    const exit = event('B13')
    expect(run(...active,{ ...exit, evidence: exit.evidence.slice(0,-1) }).decisions.at(-1)?.missing).toContain('successors')
    expect(run(...closed,event('B15'),event('B07')).phase).toBe('closed')
  })
})

it.each([['2027-03-31','watch'],['2027-04-01','escalate'],['2027-04-02','investigate']])('V21–22 / G14–16 A26 publication on day %s', (on, action) => {
  expect(approvalWatch('2027-01-01',on)).toEqual({ dueOn: '2027-04-01', action })
  expect(approvalWatch(null,on)).toEqual({ dueOn: null, action: 'review' })
})

it('G09/IN.02 keeps a verified 91100 test separate even without a test flag', () => {
  const request = { scope, registered: scope, counterparty: '91100', indicator: 'absent' as const }
  expect(classifyActorTest(request)).toEqual({ handling: 'test', delivery: false, charge: false })
  for (const patch of [{ registered: null }, { registered: changed }, { registered: { ...scope, company: 'B' } },
    { indicator: 'conflict' as const }, { counterparty: '99999' }, { scope: { ...scope, environment: 'test' as const } }]) {
    expect(classifyActorTest({ ...request, ...patch })).toEqual({ handling: 'review', delivery: false, charge: false })
  }
})

it('P4 client evidence cannot become an external registration or an onward disclosure grant', () => {
  const dgi = { ...scope, actor: 'Gridex', role: 'DGI' as const, model: 'P4' as const, code: 'Z13V', purpose: 'metering' }
  const created = event('B01', dgi), registered = event('B02', dgi)
  expect(assessLifecycle(dgi,[created,registered]).decisions.at(-1)?.missing).toEqual(['internalClientOnly'])
  const internal = { ...registered.evidence[0], key: 'internalClientOnly' as const }
  expect(assessLifecycle(dgi,[created,{ ...registered, evidence: [...registered.evidence,internal] }]).phase).toBe('registered')
})

it('P5 has independent DGI registration and cannot supply proof for a P2 activation', () => {
  const dgi = { ...scope, actor: 'ESCO', model: 'P5' as const, role: 'DGI' as const, code: 'Z13V', purpose: 'metering' }
  expect(assessLifecycle(dgi,first.map(step => event(step,dgi))).phase).toBe('active')
  expect(run(...active.slice(0,6),{ ...event('B07',dgi), scope }).phase).toBe('actor')
})

it('B08 holds a conflicting original centrally without moving the deadline or changing account state', () => {
  const mail = event('B08')
  const review = run(...active,{ ...mail, originalDeadline: '2027-07-01T10:00:00Z',
    evidence: [...mail.evidence, { ...mail.evidence[3], reference: 'conflicting-original' }] })
  expect(review.decisions.at(-1)).toMatchObject({ outcome: 'review', missing: ['original'] })
  expect(review.originalDeadline).toBe(active[0].originalDeadline)
  expect(review.phase).toBe('active')
})

it('B09 rejects a company change and B10 does not retain ordinary access after a known cutover without a loss record', () => {
  expect(run(...active, { ...plan, replacement: { ...changed, company: 'B' } }).phase).toBe('active')
  const missing = { ...change, evidence: change.evidence.filter(p => p.key !== 'approvalLoss') }
  expect(run(...active,plan,missing)).toMatchObject({ phase: 'retest', retestBy: null })
})

it('B08 keeps the first in-scope deadline while the original is ambiguous, including after a retry', () => {
  const opening = active.map(before => ({ ...before, originalDeadline: undefined }))
  const held = { ...event('B08'), evidence: [] }
  expect(run(...opening,held,{ ...held, originalDeadline: '2027-05-01T10:00:00Z' }).originalDeadline).toBe(held.originalDeadline)
  expect(run(...opening,{ ...held, scope: { ...scope, company: 'B' } }).originalDeadline).toBeNull()
})

it('B06 cannot approve an actor test on a non-production route or without the registered proof', () => {
  const target = { ...scope, environment: 'test' as const }
  expect(assessLifecycle(target,first.map(step => event(step,target))).phase).toBe('system')
  expect(run(...active.slice(0,5),{ ...event('B06'), actorTest: undefined }).phase).toBe('system')
})

it('B11 cannot restore from an earlier approval the same day or an unknown order', () => {
  expect(run(...active,plan,{ ...change, lostAt: '2027-03-31T23:10:00Z' },restored).phase).toBe('retest')
  expect(run(...active,plan,{ ...change, lostAt: undefined },restored).phase).toBe('retest')
})

const agreement = { scope, reference: 'EDI-A', decision: 'D1', edition: 'A26', connection: 'new',
  joined: '2026-07-01', published: '2026-07-02', from: '2026-07-01', until: null, disputed: false } as const
it('V20 selects the edition for a dated decision and preserves the publication anchor into January', () => {
  expect(selectAgreement(scope, [agreement], '2026-07-01')).toBeNull()
  expect(selectAgreement(scope, [agreement], '2026-07-02')).toMatchObject({ edition: 'A26', dueOn: '2026-09-30' })
  const old = { ...agreement, edition: 'AV5686' } as const
  expect(selectAgreement(scope, [old], '2026-07-02')).toBeNull()
  const existing = { ...old, connection: 'additional_role', joined: '2026-06-30' } as const
  expect(selectAgreement(scope, [existing], '2026-12-31')).toMatchObject({ edition: 'AV5686', dueOn: null })
  expect(selectAgreement(scope, [existing], '2027-01-01')).toBeNull()
  expect(selectAgreement(scope, [{ ...existing, edition: 'A26', published: '2026-12-20' }], '2027-01-01'))
    .toMatchObject({ dueOn: '2027-03-20' })
})
it('V20 holds overlap, unclear transition, incomplete evidence or another actor', () => {
  const assess = (rows: Parameters<typeof selectAgreement>[1]) => selectAgreement(scope, rows, '2027-01-01')
  expect(assess([agreement, agreement])).toBeNull()
  for (const patch of [{ decision: '' }, { disputed: true }, { until: '2027-01-01' }, { from: '2027-01-02' },
    { scope: changed }, { scope: { ...scope, company: 'other' } }, { scope: { ...scope, environment: 'test' as const } }])
    expect(assess([{ ...agreement, ...patch }])).toBeNull()
  expect(assess([{ ...agreement, published: null }])).toMatchObject({ dueOn: null, action: 'review' })
})
it('V31 distinguishes ordinary and amended terms, preserving manual review at boundaries', () => {
  const notice = { scope, agreement: 'EDI-A', proof: 'notice', at: '2027-05-01', kind: 'ordinary' } as const
  expect(observeAgreementEnd(scope, [agreement], notice)).toMatchObject({ candidate: '2027-12-31', canTerminate: false })
  expect(observeAgreementEnd(scope, [agreement], { ...notice, at: '2027-08-01' })?.candidate).toBe('2028-12-31')
  const special = { ...notice, kind: 'amendment', received: '2027-04-01' } as const
  expect(observeAgreementEnd(scope, [agreement], special)?.candidate).toBe('2027-06-01')
  for (const received of ['2027-05-02','2027-03-01','2027-02-01'])
    expect(observeAgreementEnd(scope, [agreement], { ...special, received })).toBeNull()
  expect(observeAgreementEnd(scope, [agreement], { ...notice, agreement: 'B' })).toBeNull()
})
it('V31 anchors residual log obligations to actual EDI end, never to a mandate or customer', () => {
  const end = { scope, agreement: 'EDI-A', proof: 'end', kind: 'ended', at: '2028-01-31' } as const
  expect(observeAgreementEnd(scope, [{ ...agreement, until: end.at }], end))
    .toMatchObject({ logReviewOn: '2030-01-31', canDelete: false, canDisclose: false })
  expect(observeAgreementEnd(scope, [agreement], end)).toBeNull()
  expect(observeAgreementEnd(scope, [{ ...agreement, until: end.at }], { ...end, scope: changed })).toBeNull()
})
it('V20 rejects ambiguous noncanonical dates instead of comparing raw strings', () => {
  expect(selectAgreement(scope, [{ ...agreement, from: ' 2028-01-01' }], '2027-01-01')).toBeNull()
})
it('V31 requires the same edition and decision at amendment receipt as at notice', () => {
  const special = { scope, agreement: 'EDI-A', proof: 'changes', kind: 'amendment',
    received: '2027-04-15', at: '2027-05-02' } as const
  const renewed = { ...agreement, from: '2027-05-01' }
  expect(observeAgreementEnd(scope, [renewed], special)).toBeNull()
  expect(observeAgreementEnd(scope, [{ ...agreement, decision: 'old', until: renewed.from }, renewed], special)).toBeNull()
})
it('V31 requires unambiguous continuity throughout the notice window', () => {
  const special = { scope, agreement: 'EDI-A', proof: 'changes', kind: 'amendment',
    received: '2027-04-15', at: '2027-05-02' } as const
  const overlap = { ...agreement, decision: 'second', from: '2027-04-20', until: '2027-04-25' }
  expect(observeAgreementEnd(scope, [agreement, overlap], special)).toBeNull()
  expect(observeAgreementEnd(scope, [agreement, { ...overlap, from: '2027-04-10', until: special.received }], special)?.candidate).toBe('2027-06-02')
  expect(observeAgreementEnd(scope, [agreement, { ...overlap, from: '2027-05-03', until: null }], special)?.candidate).toBe('2027-06-02')
})

it('B10 can complete missing evidence only for the same cutover, without resetting loss or reopening old rights', () => {
  const partial = { ...change, evidence: change.evidence.filter(p => p.key !== 'oldRightsClosed') }
  expect(run(...active, plan, partial, restored).phase).toBe('retest')
  const withoutProof = { ...change, evidence: change.evidence.filter(p => p.key !== 'approvalLoss') }
  expect(run(...active, plan, partial, withoutProof).retestBy).toBe('2027-04-15')
  expect(run(...active, plan, partial, change, restored).phase).toBe('active')
  expect(run(...active, plan, partial, { ...change, lostAt: '2027-03-31T22:10:00Z' }, restored).phase).toBe('retest')
  expect(run(...active, plan, partial, { ...change, scope }, restored).phase).toBe('retest')
  expect(run(...active, plan, partial, event('B12',changed), change, restored).phase).toBe('restricted')
  expect(run(...active, plan, change, change).decisions.at(-1)?.outcome).toBe('review')
})
