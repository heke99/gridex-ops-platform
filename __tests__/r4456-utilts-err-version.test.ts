// r4456: 13.3, V07, VD-02
// ediel-rule: UTILTS-VERSION
import {afterEach, expect, it, vi} from 'vitest'
import {buildAperakDraft, buildUtiltsErrDraft} from '@/lib/ediel/ack'
import {segmentComposite, tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import * as guides from '@/lib/ediel/rulebook/guideRegistry'
import {param} from '@/lib/ediel/rules/registry'
import {energyHandoffMessage} from './helpers/utiltsObservationHandoff'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

for (const tenant of [1,2,3]) it.each([
  ['2027-03-31T21:59:59.999Z','2027-03-31'],
  ['2027-03-31T22:00:00.000Z','2027-04-01'],
])('company ' + tenant + ' uses the UTILTS edition at %s (%s in Stockholm)', (instant, day) => {
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date(instant))
  const sourceMessage = energyHandoffMessage('2027-03-31', '13300000-0000-4000-8000-00000000000' + tenant)
  const original = structuredClone(sourceMessage)
  const versions = param('UTILTS-VERSION','versioner',instant)
  expect(versions).toEqual(['E5SE5A'])
  expect(param('UTILTS-VERSION','anvisning',instant)).toBe('25-A-5')
  // Both sides use the same code. Observe the actual lookup too, so a literal cannot pass.
  const lookup = vi.spyOn(guides, 'edielSendVersion')
  const err = buildUtiltsErrDraft({sourceMessage,messageText:'E51',relatedTransactionReference:'GRIDEX2607E66001'})
  expect(lookup).toHaveBeenCalledWith('UTILTS',day)
  const aperak = buildAperakDraft({sourceMessage,outcome:'positive'})
  for (const [draft, family, release] of [[err,'UTILTS','02B'],[aperak,'APERAK','04A']] as const) {
    const wire = tokenizeEdifact(draft.rawPayload)
    expect(segmentComposite(wire.segments.find(t => t.tag==='UNH'),2,wire.una)).toEqual([family,'D',release,'UN',versions[0]])
    expect(draft.messageVersion).toBe(versions[0])
    expect(draft.relatedMessageId).toBe(sourceMessage.id)
  }
  expect(sourceMessage).toEqual(original)
})

it('stops ERR when the sending register and the active guide disagree', () => {
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date('2027-03-31T22:00:00Z'))
  const sourceMessage = energyHandoffMessage('2027-03-31', '13300000-0000-4000-8000-000000000001')
  vi.spyOn(guides, 'edielSendVersion').mockReturnValue('different')
  expect(() => buildUtiltsErrDraft({sourceMessage,messageText:'E51',relatedTransactionReference:'GRIDEX2607E66001'}))
    .toThrow('utilts_err_version_guide_mismatch')
})
