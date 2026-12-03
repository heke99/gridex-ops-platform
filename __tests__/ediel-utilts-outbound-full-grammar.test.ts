import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: vi.fn() } }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: vi.fn(async () => 'E5SE5A') }))
import { buildUtiltsOutboundDraft } from '@/lib/ediel/utilts'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import { preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { validateRulebookMessage } from '@/lib/ediel/rulebook/validator'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { parseMeteringObservations } from '@/lib/ediel/utilts/meteringObservationParser'
import { parseUtilts } from '@/lib/ediel/utilts/parseUtilts'

const input = (code: 'E66' | 'E73', payload: Record<string, unknown>) => ({
  code, environment: 'test' as const, senderEdielId: '11111', receiverEdielId: '22222',
  applicationReference: '23-DDQ-E66-S', externalReference: 'DOC-OWN', transactionReference: 'TX-OWN',
  payload: { legalSenderEdielId: '33333', legalReceiverEdielId: '44444', meterPointId: '735999100001686670', gridAreaId: 'TES',
    periodStart: '2026-09-30T00:00:00+01:00', periodEnd: '2026-10-01T00:00:00+01:00',
    registrationTime: '2026-10-01T10:00:00+01:00', siteType: 'Consumption', ...payload },
})

describe('actual UTILTS outbound producer full selected 02B grammar', () => {
  it('keeps field 512 in SG5 and omits DTM+597 from emitted energy values', async () => {
    const draft = await buildUtiltsOutboundDraft(input('E66', { quantity: 5, readingAt: '2026-10-01T00:00:00+01:00' }))
    const wire = tokenizeEdifact(draft.rawPayload!)
    const sequence = wire.segments.find(segment => segment.tag === 'SEQ')!
    const registrations = wire.segments.filter(segment => segment.tag === 'DTM' && segmentComposite(segment, 1, wire.una)[0] === '597')
    expect(registrations).toHaveLength(1)
    expect(registrations[0].index).toBeLessThan(sequence.index)
    expect(draft.rawPayload).toContain("SEQ++1'QTY+136:5'")
  })

  it('accepts a meter reading timestamp and blocks an energy timestamp in a prepared E66', async () => {
    const draft = await buildUtiltsOutboundDraft(input('E66', { quantity: 5 }))
    const raw = draft.rawPayload!
    const withReading = recountEdifactUnt(raw.replace("QTY+136:5'", [
      'QTY+136:5', 'SEQ++2', 'RFF+AES:101', 'RFF+MG:SYNTHETIC', 'QTY+220:10000',
      'DTM+597:202610010000:203', 'CCI+++E22::260', 'CAV+E27::260',
    ].join("'") + "'"))
    const extra = recountEdifactUnt(withReading.replace("QTY+136:5'", "QTY+136:5'DTM+597:202602310099:203'"))
    const context = {
      family: 'UTILTS', code: 'E66', direction: 'outbound', mode: 'send',
      environment: 'test', admissionAt: '2026-11-18T12:00:00Z',
    } as const
    const ordinary = validateRulebookMessage({ ...context, rawPayload: withReading })
    expect(ordinary.blocking, JSON.stringify(ordinary.issues)).toBe(false)
    expect(validateUnsmGrammar(extra)).toMatchObject({ qualification: 'qualified', syntaxOk: true })
    const checked = validateRulebookMessage({ ...context, rawPayload: extra })
    expect(checked.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'UTILTS_OUTBOUND_ENERGY_TIMESTAMP_NOT_USED', blocking: true }),
    ]))
    expect(checked.blocking).toBe(true)
  })

  it.each(['E66', 'E73'] as const)('writes the source-required active-energy product in its own %s SG5 before dates and observations', async code => {
    // Swedish U5 p80: LIN is used for both E66 and E73. Its C212 owns
    // 7140=8716867000030 (active energy), 3055=9 (GS1); 7143/1131 are unused.
    const draft = await buildUtiltsOutboundDraft(input(code, code === 'E66' ? { quantity: 5 } : {}))
    const raw = draft.rawPayload!, wire = tokenizeEdifact(raw)
    const products = wire.segments.filter(segment => segment.tag === 'LIN')
    expect(products).toHaveLength(1)
    expect(segmentComposite(products[0], 3, wire.una)).toEqual(['8716867000030', '', '', '9'])
    const ide = wire.segments.find(segment => segment.tag === 'IDE')!
    const locations = wire.segments.filter(segment => segment.tag === 'LOC')
    const delivery = wire.segments.find(segment => segment.tag === 'DTM' && segmentComposite(segment, 1, wire.una)[0] === '324')!
    expect(products[0].index).toBeGreaterThan(ide.index)
    expect(locations.every(segment => segment.index < products[0].index)).toBe(true)
    expect(products[0].index).toBeLessThan(delivery.index)
    expect(validateUnsmGrammar(raw)).toMatchObject({ qualification: 'qualified', syntaxOk: true })
    expect(preflightEdielPayload({ rawPayload: raw, messageStandard: 'edifact', mode: 'send' }).issues
      .some(issue => issue.code === 'UTILTS_FIELD_506_MISSING')).toBe(false)
    if (code === 'E73') expect(raw).not.toMatch(/'(SEQ|QTY|MEA)\+/)
  })

  it.each(['KWH', 'MWH', 'GWH'])('keeps the declared %s active-energy unit with the explicit source product', async unit => {
    // U5 p85 lists these energy units. WH/WHR is not in that national list.
    const draft = await buildUtiltsOutboundDraft(input('E66', { quantity: 5, unit, productId: '8716867000030' }))
    expect(draft.rawPayload).toContain("LIN+++8716867000030:::9'")
    expect(draft.rawPayload).toContain(`MEA+AAZ++${unit}'`)
    expect(draft.rawPayload).toContain("QTY+136:5'")
  })

  it.each([
    ['15', '2026-09-30T00:15:00+01:00', '2026-09-29T23:15:00.000Z'],
    ['60', '2026-09-30T01:00:00+01:00', '2026-09-30T00:00:00.000Z'],
  ])('round trips an E66 observation with a resolution of %s minutes', async (resolution, periodEnd, expectedEnd) => {
    const draft = await buildUtiltsOutboundDraft(input('E66', { resolution, periodEnd, quantity: 5, readingFrequency: 'monthly' }))
    const raw = draft.rawPayload!

    expect(parseMeteringObservations(parseUtilts(raw))).toMatchObject([{
      measurementResolution: `PT${resolution}M`,
      periodStart: '2026-09-29T23:00:00.000Z',
      periodEnd: expectedEnd,
      quantity: 5,
      unit: 'KWH',
    }])
    expect(raw).toContain(`DTM+354:${resolution}:806'`)
    expect(validateUnsmGrammar(raw).syntaxOk).toBe(true)
  })

  it.each([
    { resolution: '1440' },
    { readingFrequency: 'daily' },
    { readingFrequency: 'monthly' },
  ])('refuses an unsupported daily E66 resolution from %j', async payload => {
    await expect(buildUtiltsOutboundDraft(input('E66', { ...payload, quantity: 5 })))
      .rejects.toThrow('utilts_outbound_e66_daily_resolution_requires_agreement')
  })

  it.each(['E66', 'E73'] as const)('%s refuses an explicit power, amount, unknown or malformed product instead of relabelling it as energy', async code => {
    for (const productId of ['8716867000016', '7331507000020', 'not-a-product', 8716867000030]) {
      await expect(buildUtiltsOutboundDraft(input(code, { productId, ...(code === 'E66' ? { quantity: 5 } : {}) })))
        .rejects.toThrow('utilts_outbound_active_energy_product_required')
    }
  })

  it.each(['E66', 'E73'] as const)('%s refuses unsupported energy spelling, power and reactive-energy units', async code => {
    for (const unit of ['WH', 'WHR', 'KWT', 'K3']) {
      await expect(buildUtiltsOutboundDraft(input(code, { unit, ...(code === 'E66' ? { quantity: 5 } : {}) })))
        .rejects.toThrow('utilts_outbound_active_energy_unit_required')
    }
  })

  it('places transaction FTX before SG7/SG8 instead of after its own QTY observation', async () => {
    const draft = await buildUtiltsOutboundDraft(input('E66', { quantity: 5, readingType: 'E12' }))
    const raw = draft.rawPayload!
    const proof = validateUnsmGrammar(raw)
    expect(proof.qualification).toBe('qualified')
    expect(proof.sources[0].key).toBe('UTILTS:D:02B:UN')
    expect(proof.syntaxOk, JSON.stringify(proof.issues)).toBe(true)
    expect(raw.indexOf('FTX+ZZZ')).toBeLessThan(raw.indexOf('CCI+'))
    expect(raw.indexOf('FTX+ZZZ')).toBeLessThan(raw.indexOf('SEQ++1'))
    expect(raw).toContain("SEQ++1'QTY+136:5'")
    expect(raw).toContain("NAD+MS+33333:SVK:260'NAD+MR+44444:SVK:260'")
    expect(raw).not.toContain('NAD+MS+11111')
    expect(preflightEdielPayload({ rawPayload: raw, messageStandard: 'edifact', mode: 'send' }).issues
      .some(issue => issue.code.startsWith('UNSM_'))).toBe(false)
  })

  it.each(['quantity', 'valueKwh', 'requestedQuantity'])('refuses %s on E73 because the selected national Request table contains no observation quantity', async field => {
    // Source U §3.7.3 pp62–65 defines request fields through513 and no QTY.
    // Adding SEQ would make a syntactically valid observation with invented
    // request semantics; the producer must reject the unsupported input.
    await expect(buildUtiltsOutboundDraft(input('E73', { [field]: 5 })))
      .rejects.toThrow('utilts_request_quantity_not_source_supported')
  })

  it('creates a request without fabricated SEQ/QTY and still selects its own full directory', async () => {
    const draft = await buildUtiltsOutboundDraft(input('E73', {}))
    expect(draft.rawPayload).not.toMatch(/'(SEQ|QTY)\+/)
    expect(validateUnsmGrammar(draft.rawPayload!).syntaxOk).toBe(true)
  })

  it('holds missing legal source parties despite valid transport identities', async () => {
    await expect(buildUtiltsOutboundDraft(input('E66', { legalSenderEdielId: null, quantity: 5 })))
      .rejects.toThrow('utilts_legal_parties_source_required')
  })
})
