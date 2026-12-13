import { describe, expect, it } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateRulebookMessage } from '@/lib/ediel/rulebook/validator'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { buildAperakDraft } from '@/lib/ediel/ack'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { s01L359AggregateWire } from '../scripts/helpers/utiltsS01AggregateFixture'

// Originalkälla: Ediel UTILTS & APERAK 25.A-5 (E5SE5A), SHA-256
// b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2.
// Bilaga 1 s.121: fel fördefinierad kod ger ERC 42 med fältnummer i A904.
// Bilaga 1 s.127: SG8/MOA/C516/5025=9 (522), 6345 tre bokstäver A-Z (269a);
// SG10/PRI/C509/5125=CAL (523); SG10/CUX/C504/6347=2 och 6345 tre bokstäver A-Z (269b).
// Formellt korrekt men okänd ISO 4217-kod (t.ex. XYZ) är inte uttryckligen en
// 42-kontroll i tabellen och ska därför inte avvisas här (öppen fråga).
const PRICE = 'PIA+1+Z58:PC:SVK:260+Z51:PT:SVK:260+Z88:OT:SVK:260+Z55:LOD:SVK:260+Z01:BAP:SVK:260'
const AMOUNT = 'PIA+1+Z61:PC:SVK:260+Z90:PT:SVK:260+Z64:OT:SVK:260+Z58:LOD:SVK:260+Z05:BAP:SVK:260'

function source(pia: string, observation: string[]): EdielMessageRow {
  const original = energyHandoffMessage('2026-10-20', '11111111-1111-4111-8111-111111111111')
  const raw = s01L359AggregateWire(original.raw_payload!, [{ transactionId: 'OWN', latestUpdateDate: '202607010040', quantity: '500' }])
  let lines = raw.split('\n').map(line => line.startsWith('PIA+') ? `${pia}'` : line)
  if (pia === AMOUNT) lines = lines.flatMap(line => line.startsWith('MEA+') || line.startsWith('CCI+++E02') || line.startsWith('CAV+E01') ? []
    : line.startsWith('LOC+239+') ? [line, "NAD+BY+11111:SVK:260'", "NAD+SE+22222:SVK:260'"] : [line])
  const quantity = lines.findIndex(line => line.startsWith('QTY+136'))
  lines.splice(quantity, 1, ...observation.map(segment => `${segment}'`))
  const unh = lines.findIndex(line => line.startsWith('UNH+')), unt = lines.findIndex(line => line.startsWith('UNT+'))
  lines[unt] = `UNT+${unt - unh + 1}+1'`
  return { ...original, message_code: 'S01', application_reference: '23-DDK-S01-S', customer_id: null, site_id: null, metering_point_id: null, raw_payload: lines.join('\n') }
}

function runtimes(message: EdielMessageRow) {
  const canonicalPolicy = resolveCanonicalEdielPolicy({ family: 'UTILTS', messageCode: 'S01', direction: 'inbound', referenceDate: '2026-10-20',
    applicationReference: message.application_reference, mode: 'parse' })
  const whole = validateRulebookMessage({ family: 'UTILTS', code: 'S01', direction: 'inbound', mode: 'parse', rawPayload: message.raw_payload!,
    applicationReference: message.application_reference, admissionAt: '2026-10-20T20:00:00Z', companyId: message.company_id, environment: message.environment, messageRow: message })
  return { whole, guideOnly: runUtiltsRuntimeForMessage(message, { canonicalPolicy, guideOnly: true }), full: runUtiltsRuntimeForMessage(message, { canonicalPolicy }) }
}

const monetary = (issues: readonly { aperakFieldCode?: string | null; aperakErcCode?: string | null }[]) =>
  issues.filter(issue => ['522', '523', '269a', '269b'].includes(issue.aperakFieldCode ?? '')).map(issue => [issue.aperakErcCode, issue.aperakFieldCode])

describe('UTILTS bilaga 1 s.127: kodkontroll för belopp, pris och valuta', () => {
  it.each([
    ['pris med korrekt CAL och CUX+2:SEK', PRICE, ['PRI+CAL:1.2', 'CUX+2:SEK']],
    ['belopp med korrekt MOA+9 och SEK', AMOUNT, ['MOA+9:1.23:SEK']],
    ['formellt korrekt men okänd valutakod behålls som öppen fråga', PRICE, ['PRI+CAL:1.2', 'CUX+2:XYZ']],
  ] as const)('godtar %s utan anvisningsfel på 522/523/269a/269b', (_name, pia, observation) => {
    const { whole, guideOnly, full } = runtimes(source(pia, [...observation]))
    for (const runtime of [guideOnly, full]) {
      expect(runtime.validation.syntaxOk, JSON.stringify(runtime.validation.issues)).toBe(true)
      expect(monetary(runtime.validation.issues), JSON.stringify(runtime.validation.issues)).toEqual([])
    }
    expect(whole.issues.filter(issue => issue.code === 'UTILTS_MONETARY_CODE_INVALID')).toEqual([])
  })

  it.each([
    ['valuta 269b med gemener', '269b', PRICE, ['PRI+CAL:1.2', 'CUX+2:sek']],
    ['valuta 269b med siffra', '269b', PRICE, ['PRI+CAL:1.2', 'CUX+2:SE1']],
    ['CUX/6347 annan kod än 2', '269b', PRICE, ['PRI+CAL:1.2', 'CUX+1:SEK']],
    ['PRI/5125 annan kod än CAL', '523', PRICE, ['PRI+AAA:1.2', 'CUX+2:SEK']],
    ['valuta 269a med gemener', '269a', AMOUNT, ['MOA+9:1.23:sek']],
    ['valuta 269a med siffra', '269a', AMOUNT, ['MOA+9:1.23:S1K']],
    ['MOA/5025 annan kod än 9', '522', AMOUNT, ['MOA+7:1.23:SEK']],
  ] as const)('avvisar %s med ERC 42 och fält %s i negativ APERAK', (_name, field, pia, observation) => {
    const { whole, guideOnly, full } = runtimes(source(pia, [...observation]))
    for (const runtime of [guideOnly, full]) {
      expect(runtime.validation.syntaxOk, JSON.stringify(runtime.validation.issues)).toBe(true)
      expect(monetary(runtime.validation.issues), JSON.stringify(runtime.validation.issues)).toEqual([['42', field]])
      expect(runtime.validation.issues).toContainEqual(expect.objectContaining({ code: 'UTILTS_MONETARY_CODE_INVALID', aperakErcCode: '42', aperakFieldCode: field, referenceNumber: 'OWN' }))
      expect(runtime.transactionDispositions.find(row => row.transactionId === 'OWN')).toMatchObject({ disposition: 'guide_rejected', responseType: 'negative_aperak' })
      expect(runtime.ackPlan.utiltsErrCodes).toEqual([])
    }
    expect(whole.issues).toContainEqual(expect.objectContaining({ code: 'UTILTS_MONETARY_CODE_INVALID', fieldPath: field, blocking: true }))
  })

  it('fyra tecken i CUX/6345 stoppas redan av UNSM-syntaxen an..3 (CONTRL), inte av anvisningskontrollen', () => {
    const { guideOnly } = runtimes(source(PRICE, ['PRI+CAL:1.2', 'CUX+2:SEKK']))
    expect(guideOnly.validation.syntaxOk).toBe(false)
    expect(guideOnly.validation.issues).toContainEqual(expect.objectContaining({ code: 'UNSM_ELEMENT_LENGTH_INVALID', kind: 'syntax' }))
  })

  it('saknad valuta efter PRI+CAL förblir ERC 41/269b och blandas inte med ERC 42', () => {
    const { guideOnly } = runtimes(source(PRICE, ['PRI+CAL:1.2']))
    expect(monetary(guideOnly.validation.issues)).toEqual([['41', '269b']])
  })

  it('negativ APERAK för fel valuta bär ERC 42, fält 269b och den mottagna koden', () => {
    const message = source(PRICE, ['PRI+CAL:1.2', 'CUX+2:sek'])
    const { full } = runtimes(message)
    const errors = full.ackPlan.aperakApplicationErrors.filter(error => error.referenceNumber === 'OWN')
    const wire = tokenizeEdifact(buildAperakDraft({ sourceMessage: message, outcome: 'negative', applicationErrors: errors, relatedTransactionReference: 'OWN' }).rawPayload)
    expect(wire.segments.filter(segment => segment.tag === 'ERC').map(segment => segmentComposite(segment, 1, wire.una)[0])).toContain('42')
    const ftx = wire.segments.filter(segment => segment.tag === 'FTX')
    expect(ftx.map(segment => segmentComposite(segment, 3, wire.una)[0])).toContain('269b')
    expect(ftx.map(segment => segmentComposite(segment, 4, wire.una)[0])).toContain('INCORRECT DATA sek')
  })
})
