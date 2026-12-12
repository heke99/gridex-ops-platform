// ediel-defect: steg 8 (en UTILTS-runtime per anrop: ren faktaprojektion för matchning)
// The pure fact projection used for business matching must equal the facts and
// normalized payload the full runtime evaluation produces for the same source,
// and must neither count as an evaluation nor seal a runtime owner.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import {
  E66_REGISTRATION_RECEIPT_UNAVAILABLE,
  projectUtiltsRuntimeFacts,
  resetUtiltsRuntimeInvocationCounts,
  runUtiltsRuntimeForMessage,
  utiltsGuideCandidateInvocationCount,
  utiltsRuntimeInvocationCount,
} from '@/lib/ediel/utiltsEngine'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import { s01L359AggregateWire } from '../scripts/helpers/utiltsS01AggregateFixture'

let ordinal = 0
function source(template: EdielMessageRow, raw: string, code = template.message_code, withReceipt = true): EdielMessageRow {
  const id = '184d2bcf-1756-440e-ab5e-' + String(++ordinal).padStart(12, '0')
  const payloadHash = createHash('sha256').update(raw).digest('hex')
  return { ...template, id, message_code: code, raw_payload: raw, company_id: '184d2bcf-1756-440e-ab5e-f17c8cac66a9',
    execution_context_snapshot: withReceipt ? { receivedUtiltsContext: {
      version: 1, contextOrigin: 'database_insert', sourceMessageId: id, companyId: '184d2bcf-1756-440e-ab5e-f17c8cac66a9',
      environment: 'test', messageCode: code, sourceReceivedAt: template.message_received_at!,
      capturedAt: template.message_received_at!, payloadHash,
    } } : {} } as EdielMessageRow
}

const e66 = () => energyHandoffMessage('2026-11-18')
function multiIdeE66(): string {
  const lines = e66().raw_payload!.split('\n')
  const start = lines.findIndex(line => line.startsWith('IDE+24')), close = lines.findIndex(line => line.startsWith('UNT+'))
  const second = lines.slice(start, close).map(line => line.replace('GRIDEX2607E66001', 'GRIDEX2607E66002').replace('QTY+136:500', 'QTY+136:7'))
  lines.splice(close, 0, ...second)
  return recountEdifactUnt(lines.join('\n'))
}
function e30(): EdielMessageRow {
  const template = { ...energyHandoffMessage('2026-11-18'), application_reference: '23-MDR-E30-S' }
  return source(template, recountEdifactUnt(template.raw_payload!.replace('BGM+E66::260', 'BGM+E30::260').replace('23-DDQ-E66-T', '23-MDR-E30-S')), 'E30')
}

function s01(): EdielMessageRow {
  const template = { ...energyHandoffMessage('2026-11-18'), message_code: 'S01', application_reference: '23-DDK-S01-S',
    customer_id: null, site_id: null, metering_point_id: null } as EdielMessageRow
  const raw = s01L359AggregateWire(template.raw_payload!, [{ transactionId: 'GRIDEX2611S01001', latestUpdateDate: '202611181800', quantity: '500' },
    { transactionId: 'GRIDEX2611S01002', latestUpdateDate: '202611181801', quantity: '7' }])
  return source(template, raw, 'S01')
}
function s02(): EdielMessageRow {
  const template = s02PlanningFixture({ company: '184d2bcf-1756-440e-ab5e-f17c8cac66a9', transactions: s02PlanningPair('clean', true) })
  return source(template, template.raw_payload!, 'S02')
}

type Case = { name: string; build: () => EdielMessageRow; expect: (runtime: ReturnType<typeof runUtiltsRuntimeForMessage>) => void }
const corpus: Case[] = [
  { name: 'E30', build: e30, expect: runtime => expect(runtime.facts.messageCode).toBe('E30') },
  { name: 'S01 aggregate (two IDE)', build: s01, expect: runtime => {
    expect(runtime.facts.messageCode).toBe('S01'); expect(runtime.facts.transactions).toHaveLength(2) } },
  { name: 'S02 planning (two IDE)', build: s02, expect: runtime => {
    expect(runtime.facts.messageCode).toBe('S02'); expect(runtime.facts.transactions).toHaveLength(2) } },
  { name: 'single-IDE E66', build: () => source(e66(), e66().raw_payload!),
    expect: runtime => expect(runtime.normalizedPayload.edifactTimezoneOffset).toBe('+0200') },
  { name: 'multi-IDE E66', build: () => source(e66(), multiIdeE66()),
    expect: runtime => expect(runtime.facts.transactions).toHaveLength(2) },
  { name: 'monthly observation E66', build: () => source(observationHandoffMessage('2026-11-18'), observationHandoffMessage('2026-11-18').raw_payload!),
    expect: runtime => expect(runtime.facts.transactions).toHaveLength(1) },
  { name: 'E66 with invalid timezone', build: () => source(e66(), e66().raw_payload!.replace('DTM+735:?+0200:406', 'DTM+735:?+2700:406')),
    expect: runtime => expect(runtime.validation.issues.map(issue => issue.code)).toContain('UTILTS_TIMEZONE_INVALID') },
  { name: 'E66 with a syntax error', build: () => source(e66(), e66().raw_payload!.replace(/UNT\+\d+\+1'/, "UNT+99+1'")),
    expect: runtime => expect(runtime.validation.classification).toBe('syntax_rejected') },
  { name: 'E66 with a dangling release character', build: () => source(e66(), e66().raw_payload!.replace(/'$/, '?')),
    expect: runtime => { expect(runtime.validation.classification).toBe('syntax_rejected'); expect(runtime.facts.rawSegments).toEqual([]) } },
]

describe('steg 8: projectUtiltsRuntimeFacts equals the runtime facts', () => {
  it.each(corpus)('$name without a retained policy', ({ build, expect: characterize }) => {
    const message = build()
    const runtime = runUtiltsRuntimeForMessage(message)
    characterize(runtime)
    const projection = projectUtiltsRuntimeFacts(message)
    expect(projection.facts).toEqual(runtime.facts)
    expect(projection.normalizedPayload).toEqual(runtime.normalizedPayload)
    expect(projection.timezoneInvalid).toBe(runtime.validation.issues.some(issue => issue.code === 'UTILTS_TIMEZONE_INVALID'))
  })

  it.each(corpus.filter(item => !item.name.includes('syntax') && !item.name.includes('dangling')))('$name with its retained canonical policy', ({ build }) => {
    const message = build()
    const canonicalPolicy = resolveCanonicalMessagePolicy(message)!
    expect(canonicalPolicy.timeAnchors).toBeTruthy()
    const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy })
    const projection = projectUtiltsRuntimeFacts(message, { canonicalPolicy })
    expect(projection.facts).toEqual(runtime.facts)
    expect(projection.normalizedPayload).toEqual(runtime.normalizedPayload)
    expect(projection.timezoneInvalid).toBe(runtime.validation.issues.some(issue => issue.code === 'UTILTS_TIMEZONE_INVALID'))
  })

  it('E66 whose retained policy finds no qualified registration receipt', () => {
    const message = source(e66(), e66().raw_payload!, 'E66', false)
    const canonicalPolicy = resolveCanonicalMessagePolicy(message)!
    const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy })
    expect(runtime.validation.issues.map(issue => issue.code)).toContain(E66_REGISTRATION_RECEIPT_UNAVAILABLE)
    expect(runtime.normalizedPayload.edifactTimezoneOffset).toBeUndefined()
    const projection = projectUtiltsRuntimeFacts(message, { canonicalPolicy })
    expect(projection.facts).toEqual(runtime.facts)
    expect(projection.normalizedPayload).toEqual(runtime.normalizedPayload)
  })

  it.each([
    ['a foreign message code', (policy: CanonicalEdielPolicy) => ({ ...policy, code: 'E30' }), 'utilts_runtime_policy_context_mismatch'],
    ['an incoherent reference date', (policy: CanonicalEdielPolicy) => ({ ...policy, referenceDate: '2026-09-30' }), 'utilts_runtime_policy_time_context_mismatch'],
    ['an incoherent delivery period', (policy: CanonicalEdielPolicy) => ({ ...policy, timeAnchors: { ...policy.timeAnchors!, measurementPeriods: [] } }), 'utilts_runtime_policy_time_context_mismatch'],
  ] as const)('refuses a retained policy with %s exactly like the runtime', (_label, alter, error) => {
    const message = source(e66(), e66().raw_payload!)
    const canonicalPolicy = alter(resolveCanonicalMessagePolicy(message)!) as CanonicalEdielPolicy
    expect(() => runUtiltsRuntimeForMessage(message, { canonicalPolicy })).toThrow(error)
    expect(() => projectUtiltsRuntimeFacts(message, { canonicalPolicy })).toThrow(error)
  })

  it('reports the invalid timezone that blocks delivery-period matching', () => {
    const message = source(e66(), e66().raw_payload!.replace('DTM+735:?+0200:406', 'DTM+735:?+2700:406'))
    expect(projectUtiltsRuntimeFacts(message).timezoneInvalid).toBe(true)
    expect(projectUtiltsRuntimeFacts(source(e66(), e66().raw_payload!)).timezoneInvalid).toBe(false)
  })

  it('is not counted as a runtime evaluation', () => {
    const message = source(e66(), e66().raw_payload!)
    const canonicalPolicy = resolveCanonicalMessagePolicy(message)!
    resetUtiltsRuntimeInvocationCounts()
    projectUtiltsRuntimeFacts(message, { canonicalPolicy })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(0)
    expect(utiltsGuideCandidateInvocationCount(message.id)).toBe(0)
  })
})
