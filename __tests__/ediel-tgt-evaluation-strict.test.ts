// Den interna bedömningen av ett systemtest: bara provets egna meddelanden, rätt original, rätt variant och rätt ordning.
import { describe, expect, it } from 'vitest'
import type { EdielMessageRow, EdielTestRunRow } from '@/lib/ediel/types'
import { evaluateEdielTgtRun, getEdielTgtNextAction, getEdielTgtTestCaseByCode } from '@/lib/ediel/testing/tgtRegistry.part-4'
import { hasVerifiedPass } from '@/lib/ediel/testing/tgtRunOverview'

const REASON = { V: 'S17', VH: 'S18', N: 'Z96' } as Record<string, string>
const permission = (code: string, variant: string) => `UNA:+.? 'UNB+UNOC:3+1:ZZ+2:ZZ+260918:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${code}+DOC+9'LIN+1'CCI++Z13'CAV+${REASON[variant]}'UNT+5+1'UNZ+1+I'`
function exchange(suite: 'PRODAT' | 'UTILTS', role: 'supplier' | 'esco', code: string) {
  const definition = getEdielTgtTestCaseByCode(suite, role, code)!
  const run = { id: 'run', company_id: 'a', test_suite: suite, role_code: role, test_case_code: code, status: 'running', environment: 'test', environment_type: 'tgt_test',
    approval_version: definition.approvalVersion, created_at: '2026-09-01T00:00:00Z' } as unknown as EdielTestRunRow
  let business = '', error = ''
  const rows = definition.expectedSteps.map((step) => {
    const own = step.family === suite, id = `m${step.stepNo}`
    const variant = step.permissionVariant ?? step.z14Variants?.[0].slice(3)
    const row = { id, company_id: 'a', environment: 'test', test_flag: 1, direction: step.direction, message_family: step.family, message_code: step.code,
      sender_ediel_id: step.direction === 'outbound' ? '2' : '1', receiver_ediel_id: step.direction === 'outbound' ? '1' : '2', status: step.actor === 'gridex' ? 'sent' : 'received',
      ack_outcome: step.outcome ?? null, related_message_id: own ? null : step.family === 'APERAK' && step.actor === 'portal' && error ? error : business,
      raw_payload: own && variant ? permission(step.code, variant) : null, created_at: `2026-09-18T00:00:0${step.stepNo}Z` } as unknown as EdielMessageRow
    if (own) business = id
    if (step.family === 'UTILTS_ERR') error = id
    return row
  })
  const evaluate = (change: Record<string, Partial<EdielMessageRow>> = {}, extra: EdielMessageRow[] = [], links = rows.map((r) => r.id), over: Partial<EdielTestRunRow> = {}) =>
    evaluateEdielTgtRun({ ...run, ...over }, [...rows.map((r) => ({ ...r, ...change[r.id] }) as EdielMessageRow), ...extra], { explicitMessageIds: links })
  return { run, rows, evaluate }
}

describe('meddelandets status och kontroll', () => {
  it.each(['provider_accepted', 'sent', 'delivered', 'acknowledged'] as const)('ett skickat meddelande med status %s räknas som skickat', (status) => {
    expect(exchange('PRODAT', 'supplier', '1.3.1').evaluate({ m1: { status } }).computedStatus).toBe('passed')
  })
  it.each(['draft', 'prepared', 'queued', 'dispatching', 'failed'] as const)('%s räknas inte som skickat', (status) => {
    expect(exchange('PRODAT', 'supplier', '1.3.1').evaluate({ m1: { status } }).computedStatus).not.toBe('passed')
  })
  it('ett underkänt Z14 räcker inte när provet ska besvaras positivt, men är väntat i ett negativt prov', () => {
    const positive = exchange('PRODAT', 'esco', '8.1.1')
    expect(positive.evaluate().computedStatus).toBe('passed')
    expect(positive.evaluate({ m4: { functional_check_status: 'failed' } }).computedStatus).toBe('failed')
    expect(positive.evaluate({ m4: { syntax_check_status: 'failed' } }).computedStatus).toBe('failed')
    const negative = exchange('PRODAT', 'esco', 'E5')
    expect(negative.evaluate({ m1: { functional_check_status: 'failed' } }).computedStatus).toBe('passed')
    expect(negative.evaluate({ m1: { syntax_check_status: 'failed' } }).computedStatus).toBe('failed')
  })
  it('en underkänd funktionskontroll går före en godkänd syntaxkontroll', () => {
    const check = exchange('PRODAT', 'supplier', '1.3.1')
    expect(check.evaluate({ m3: { ack_outcome: null, syntax_check_status: 'ok', functional_check_status: 'failed' } }).computedStatus).toBe('passed')
    expect(check.evaluate({ m2: { ack_outcome: null, syntax_check_status: 'ok', functional_check_status: 'failed' } }).computedStatus).toBe('failed')
  })
})

describe('varianten läses ur originalet för Z13, Z15 och Z18', () => {
  it.each([['E3', 'm1', 'Z13', 'VH'], ['E4', 'm1', 'Z13', 'V'], ['E7', 'm1', 'Z15', 'VH'], ['E8', 'm1', 'Z18', 'VH'], ['9.1.2', 'm4', 'Z15', 'VH']])('%s', (code, id, message, wrong) => {
    const prov = exchange('PRODAT', 'esco', code)
    expect(prov.evaluate().computedStatus).toBe('passed')
    expect(prov.evaluate({ [id]: { raw_payload: permission(message, wrong) } }).computedStatus).toBe('failed')
  })
})

describe('UTILTS använder bara provets egna meddelanden', () => {
  const prov = exchange('UTILTS', 'esco', 'U3.1.1')
  it('ett okopplat E66 från en annan körning fyller inte steget', () => {
    expect(prov.evaluate().computedStatus).toBe('passed')
    expect(prov.evaluate({}, [], []).matches[0].status).toBe('missing')
  })
  it('en kvittens på ett annat meddelande godtas inte', () => {
    expect(prov.evaluate({ m2: { related_message_id: 'annat' } }).computedStatus).not.toBe('passed')
    expect(prov.evaluate({ m3: { receiver_ediel_id: '9' } }).computedStatus).not.toBe('passed')
  })
  it.each(['UE1', 'UE2'])('%s är klart först när portalen har kvitterat felmeddelandet', (code) => {
    const ue = exchange('UTILTS', 'esco', code)
    expect(ue.evaluate().computedStatus).toBe('passed')
    expect(ue.evaluate({ m4: { status: 'cancelled' } }).computedStatus).toBe('in_progress')
    expect(ue.evaluate({ m4: { related_message_id: 'm1' } }).computedStatus).toBe('in_progress')
  })
})

it('ett svar som kom före frågan eller svarar på något annat ger inte ett klart prov', () => {
  const prov = exchange('PRODAT', 'esco', '8.1.1')
  expect(prov.evaluate({ m4: { created_at: '2026-09-17T00:00:00Z' } }).computedStatus).not.toBe('passed')
  expect(prov.evaluate({ m4: { related_message_id: 'annat' } }).computedStatus).not.toBe('passed')
  expect(prov.evaluate({ m4: { related_message_id: 'm1' } }).computedStatus).toBe('passed')
})

it('ett prov som startades med ett äldre facit märks och räknas inte som kontrollerat', () => {
  const prov = exchange('PRODAT', 'supplier', '1.3.1')
  const [now, old] = [prov.evaluate(), prov.evaluate({}, [], undefined, { approval_version: 'TGT 5.0' })]
  expect([now.definitionChanged, old.definitionChanged]).toEqual([false, true])
  expect([hasVerifiedPass(prov.run, new Map([['run', now]])), hasVerifiedPass(prov.run, new Map([['run', old]]))]).toEqual([true, false])
  expect(getEdielTgtNextAction(old).title).toContain('Facit har ändrats')
})
