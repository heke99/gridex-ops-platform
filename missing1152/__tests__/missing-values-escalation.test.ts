import { describe, expect, it } from 'vitest'
import {
  missingValuesCaseNumber, missingValuesBinding,
  planMissingValuesEscalation as plan,
  type MissingValuesEscalation as Input,
} from '../lib/metering/missingValues/escalation'

const scope = { companyId: 'company-a', environment: 'production' as const, gridOwnerId: 'grid-a' }
const trusted = { ...scope, verified: true }
const question = { ...scope, direction: 'consumption' as const, meteringPointId:'m1', supplyPeriodId:'s1',
  contractId:'c1', contractVersion:'v1', signedVersion:'sv1', resolution:'hour' as const, customerId: 'customer-private', facilityId: '735999000000000006',
  periodStart: '2026-10-31T23:00:00Z', periodEnd: '2026-11-30T23:00:00Z' }
const pin=missingValuesBinding(question)
const {bindingSha256}=pin
const caseNumber = missingValuesCaseNumber(question)
const active = { ...trusted, status: 'active' as const, agreementId: 'signed',
  validFrom: '2026-10-01T00:00:00Z', validToExclusive: '2027-01-01T00:00:00Z' }
const address = 'matning@grid.example'
const e73 = { bindingSha256, step: 'e73' as const, operationKey: caseNumber + '/e73', status: 'sent' as const,
  sentAt: '2026-12-07T09:00:00Z', receiptId: 'sent-request', agreementId: 'signed', agreedReplyDeadline: null }
const email = { bindingSha256, step: 'email' as const, operationKey: caseNumber + '/email', status: 'sent' as const,
  sentAt: '2026-12-07T12:00:00Z', receiptId: 'sent-mail', recipient: address }
const reply = { kind: 'E16' as const, receivedAt: '2026-12-07T09:01:00Z', receiptId: e73.receiptId, verified: true }
const history: Input['history'] = { pins:[pin], legacyClear:true, caseNumber, complete: true, receipts: [], e73Reply: null,
  emailReply: 'none', taskExists: false }
const permission = { ...trusted, decisionId: 'owner', channel: 'email' as const, kind: 'established' as const,
  firstReceiptId: 'sent-first' }
function input(x: Partial<Input> = {}): Input {
  return { ...question, now: '2026-12-07T10:00:00Z', companyName: 'Testbolag AB',
    authorized: true, missing: 'consumption', ownerDeadline: { bindingSha256, caseNumber, verified: true, at: '2026-12-03T08:00:00Z' },
    agreement: { ...trusted, status: 'none' }, e73Allowed: true, contact: { ...trusted, email: address },
    approvals: [permission, { ...permission, channel: 'e73' }], history, ...x }
}

describe('Tidsfrister, identitet och aktuellt bilateralt avtal', () => {
  it.each([null, active])('väntar till efter nätägarens tidsfrist även när E73 vore möjlig', agreement => {
    const at = '2026-12-08T10:00:00.123456Z'
    const q = input({ agreement: agreement ?? input().agreement, ownerDeadline: { bindingSha256, caseNumber, verified: true, at }, now: at })
    expect(plan(q)).toEqual({ action: 'wait', reason: 'grid_owner_deadline' })
    expect(plan({ ...q, now: '2026-12-08T10:00:00.123457Z' }).action).toBe(agreement ? 'propose_e73' : 'draft_email')
  })

  it('respekterar e73Timing men fördröjer inte mejl utan avtal', () => {
    const now = '2026-12-06T22:59:59Z'
    expect(plan(input({ now })).action).toBe('draft_email')
    expect(plan(input({ now, agreement: active }))).toEqual({ action: 'wait', reason: 'e73_timing' })
    expect(plan(input({ now: '2026-12-06T23:00:00Z', agreement: active, contact: null }))).toEqual({
      action: 'propose_e73', caseNumber, operationKey: e73.operationKey, decisionId: 'owner', agreementId: 'signed',
    })
  })

  it.each<Partial<Input>>([
    { agreement: null }, { agreement: { ...active, companyId: 'company-b' } },
    { agreement: { ...active, gridOwnerId: 'grid-b' } }, { agreement: { ...active, environment: 'test' } },
    { agreement: { ...active, verified: false } }, { agreement: { ...active, validToExclusive: input().now } },
    { agreement: { ...active, validFrom: '2027-01-01T00:00:00Z' } }, { agreement: active, e73Allowed: false },
    { ownerDeadline: null }, { ownerDeadline: { bindingSha256, caseNumber: 'other', at: e73.sentAt, verified: true } },
    { authorized: false }, { facilityId: '735999000000000005' }, { periodEnd: '2026-11-31T23:00:00Z' },
    { history: { ...history, complete: false } }, { history: { ...history, caseNumber: 'other' } },
    { missing: 'partial' },
  ])('stoppar oklart underlag %j', x => expect(plan(input(x)).action).toBe('review'))

  it('ger samma ärende och steg vid dubbelklick och omkörning med andra tidszoner', () => {
    const q = input()
    expect(plan(q)).toEqual(plan(input()))
    expect(plan({ ...q, periodEnd: '2026-12-01T00:00:00+01:00' })).toMatchObject({ operationKey: email.operationKey })
    expect(new Set([question, { ...question, companyId: 'company-b' }, { ...question, customerId: 'customer-b' },
      { ...question, gridOwnerId: 'grid-b' }, { ...question, periodEnd: '2026-11-29T23:00:00Z' },
      { ...question, environment: 'test' as const }].map(missingValuesCaseNumber)).size).toBe(6)
  })
})

describe('Första beslutet är separat för E73 och mejl', () => {
  it('kräver rätt kanal och ett verifierat beslut för just den första frågan', () => {
    const first = { bindingSha256, ...trusted, channel: 'e73' as const, kind: 'first' as const, operationKey: e73.operationKey, decisionId: 'first' }
    expect(plan(input({ approvals: [first] }))).toMatchObject({ action: 'approval_required', channel: 'email' })
    expect(plan(input({ approvals: [permission], agreement: active }))).toMatchObject({ action: 'approval_required', channel: 'e73' })
    expect(plan(input({ approvals: [first], agreement: active }))).toMatchObject({ action: 'propose_e73', decisionId: 'first' })
    const approveMail = { ...first, channel: 'email' as const, operationKey: email.operationKey }
    expect(plan(input({ approvals: [approveMail] })).action).toBe('draft_email')
    for (const decision of [{ ...first, operationKey: 'other' }, { ...first, companyId: 'company-b' },
      { ...first, environment: 'test' as const }, { ...first, verified: false }]) {
      expect(plan(input({ approvals: [decision], agreement: active })).action).toBe('approval_required')
    }
    expect(plan(input({ approvals: [permission, permission] })).action).toBe('review')
  })
})

describe('Efter bekräftat E73', () => {
  it.each(['E16', 'rejected'] as const)('föreslår exakt ett mejl efter %s, med särskilt beslut', kind => {
    const q = input({ agreement: active, history: { ...history, receipts: [e73], e73Reply: { ...reply, kind } } })
    expect(plan(q)).toMatchObject({ action: 'draft_email', reason: kind, operationKey: email.operationKey })
    expect(plan({ ...q, approvals: [{ ...permission, channel: 'e73' }] })).toMatchObject({ action: 'approval_required', channel: 'email' })
  })

  it.each([{ ...reply, verified: false }, { ...reply, receiptId: 'wrong' },
    { ...reply, receivedAt: '2026-12-07T08:59:59Z' }, { ...reply, kind: 'other' as const }])(
    'godtar bara knutna och kontrollerade svar %j', e73Reply =>
      expect(plan(input({ history: { ...history, receipts: [e73], e73Reply } })).action).toBe('review'))

  it('respekterar avtalad tid även efter intern bevakning', () => {
    const agreedReplyDeadline = '2026-12-15T10:00:00Z'
    const q = input({ now: agreedReplyDeadline, history: { ...history, receipts: [{ ...e73, agreedReplyDeadline }] } })
    expect(plan(q)).toEqual({ action: 'wait', reason: 'agreed_reply_deadline' })
    expect(plan({ ...q, now: '2026-12-15T10:00:01Z' })).toMatchObject({ action: 'draft_email', reason: 'agreed_timeout' })
  })

  it('utan avtalad svarstid är E40 en intern uppföljning', () => {
    const q = input({ now: '2026-12-14T22:59:59Z', history: { ...history, receipts: [e73] } })
    expect(plan(q)).toEqual({ action: 'wait', reason: 'internal_follow_up' })
    expect(plan({ ...q, now: '2026-12-14T23:00:00Z' })).toMatchObject({ action: 'draft_email', reason: 'internal_follow_up' })
  })
})

describe('Rätt nätägare, minimalt innehåll och högst en påminnelse', () => {
  it('tar bara med efterfrågade uppgifter', () => {
    const production = missingValuesBinding({...question,direction:'production'})
    const caseNumber = production.caseNumber
    const q = input({ missing: 'production', direction:'production',
      history:{...history,caseNumber,pins:[production]},
      ownerDeadline: {...input().ownerDeadline!,caseNumber,bindingSha256:production.bindingSha256} })
    const p = plan(q)
    expect(p).toMatchObject({ action: 'draft_email', reason: 'no_agreement', caseNumber, to: address, replyToReceiptId: null })
    if (p.action !== 'draft_email') throw new Error('expected draft')
    expect(p.subject).toContain(caseNumber)
    for (const value of [caseNumber, q.periodStart, q.periodEnd, q.facilityId, q.companyName,
      'mätvärden för produktion', 'i första hand', 'Ediel', 'Excel', 'CSV']) expect(p.body).toContain(value)
    for (const value of [q.customerId, q.companyId, q.gridOwnerId]) expect(p.body).not.toContain(value)
    expect(caseNumber).toMatch(/^GX-MV-[A-P]{32}$/)
  })

  it.each<Partial<Input>>([
    { contact: null }, { contact: { ...trusted, verified: false, email: address } },
    { contact: { ...trusted, companyId: 'company-b', email: address } },
    { contact: { ...trusted, gridOwnerId: 'other', email: address } },
    { contact: { ...trusted, email: address + '\nCc: other@grid.example' } },
    { contact: { ...trusted, email: address + ',other@grid.example' } },
    { companyName: 'Test AB\nFel' }, { companyName: 'Test REDACTED_NUMBER' },
  ])('stoppar felaktig kontakt eller personuppgifter %j', x => expect(plan(input(x)).action).toBe('review'))

  const now = '2026-12-14T23:00:00Z'
  const reminder = { ...email, step: 'reminder' as const, sentAt: now, operationKey: caseNumber + '/reminder', receiptId: 'reminded' }
  const q = input({ now, history: { ...history, receipts: [email], emailReply: 'auto_reply' } })
  it('ett autosvar räknas inte som svar och påminnelsen knyts till det bekräftade brevet', () => {
    expect(plan({ ...q, now: '2026-12-14T22:59:59Z' })).toEqual({ action: 'wait', reason: 'five_business_days' })
    expect(plan(q)).toMatchObject({ action: 'draft_reminder', operationKey: reminder.operationKey,
      to: address, replyToReceiptId: email.receiptId, subject: expect.stringContaining(caseNumber) })
    expect(plan({ ...q, contact: { ...trusted, email: 'ny@grid.example' } }).action).toBe('review')
    expect(plan({ ...q, history: { ...q.history, emailReply: 'review' } }).action).toBe('review')
    expect(plan({ ...q, missing: 'none' })).toEqual({ action: 'wait', reason: 'resolved' })
  })

  it('räknar bort helger, julafton och röda dagar', () => {
    const christmas = { ...history, receipts: [{ ...email, sentAt: '2026-12-21T11:00:00Z' }] }
    expect(plan(input({ history: christmas, now: '2026-12-30T22:59:59Z' })).action).toBe('wait')
    expect(plan(input({ history: christmas, now: '2026-12-30T23:00:00Z' })).action).toBe('draft_reminder')
  })

  it('ett internt ärende efter bekräftad påminnelse, ingen mer kontakt', () => {
    const h = { ...history, receipts: [email, reminder] }
    expect(plan({ ...q, history: h })).toEqual({ action: 'task', caseNumber, operationKey: caseNumber + '/task' })
    expect(plan({ ...q, history: { ...h, taskExists: true } })).toEqual({ action: 'wait', reason: 'existing_task' })
    expect(plan({ ...q, history: { ...h, receipts: [reminder] } }).action).toBe('review')
    expect(plan({ ...q, history: { ...h, receipts: [email, email] } }).action).toBe('review')
  })

  it.each(['e73', 'email', 'reminder'] as const)('inget nytt förslag vid reserverad eller oklar %s', step => {
    const pending = { bindingSha256, step, operationKey: caseNumber + '/' + step }
    const receipts = step === 'reminder' ? [email] : []
    expect(plan({ ...q, history: { ...history, receipts: [...receipts, { ...pending, status: 'reserved' }] } }))
      .toEqual({ action: 'wait', reason: 'already_reserved' })
    expect(plan({ ...q, history: { ...history, receipts: [...receipts, { ...pending, status: 'uncertain' }] } }).action).toBe('review')
  })
})
