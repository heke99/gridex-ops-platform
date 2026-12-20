import { expect, it } from 'vitest'
import { assertProdatFreeTextSendBoundary, prodatFreeTextSendIssues, prodatInterchangeFreeTextSendIssues } from '@/lib/ediel/prodat/prodatFreeText'
import { preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { alphabets, line, raw, type Parts } from './fixtures/prodat-register'
import { head } from './fixtures/prodat-identity'

// R44.3 P26/P27 p.40. One FTX per header and one per SG8, not one per interchange.
const header: Parts = ['FTX', 'AAI', '', '', ['Exempel', 'A+B']]
const item: Parts = ['FTX', 'ACB', '', '', ['Radtext']]
const first = line('1', '735123456789012345', undefined, '9')
const second = line('2', '735123456789012346', undefined, '9')

for (const alphabet of alphabets) {
  it(`allows five literals and independent SG8 parents with ${alphabet}`, () => {
    const full: Parts = ['FTX', 'ACB', '', '', ['1', '2', '3', '4', '5']]
    const raw_payload = raw([header, ...head(), first, full, second, item], 'Z01', alphabet)
    expect(prodatFreeTextSendIssues({ raw_payload })).toEqual([])
  })

  for (const [path, body] of [
    ['FTX[AAI]/C108', [header, header, ...head(), first]],
    ['SG8/FTX[ACB]/C108', [...head(), first, item, second, item, item]],
  ] as const) {
    it(`holds a second ${path} before sending with ${alphabet}`, () => {
      const rawPayload = raw(body, 'Z01', alphabet)
      const message = { raw_payload: rawPayload }
      expect(prodatFreeTextSendIssues(message)).toMatchObject([
        { fieldPath: path, blocking: true, prodatDiagnostic: { kind: 'internal', reason: 'max_one_per_parent' } },
      ])
      expect(() => assertProdatFreeTextSendBoundary(message)).toThrow('PRODAT_FTX_SEND_CONFORMANCE')
      for (const mode of ['parse', 'send'] as const) {
        const result = preflightEdielPayload({ rawPayload, mode })
        expect(result.issues.some(issue => issue.code === 'PRODAT_FTX_SEND_CONFORMANCE')).toBe(mode === 'send')
      }
    })
  }
}

for (const alphabet of alphabets) {
  const [, element, , end] = alphabet
  function interchange(messages: Parts[][]) {
    const envelope = raw([], 'Z01', alphabet)
    const bodies = messages.map((body, i) => {
      const message = raw(body, 'Z01', alphabet)
      return message.slice(message.indexOf('UNH' + element), message.lastIndexOf('UNZ' + element))
        .replace('UNH' + element + 'M', 'UNH' + element + (i + 1))
        .replace(element + 'M' + end, element + (i + 1) + end)
    })
    return envelope.slice(0, envelope.indexOf('UNH' + element)) + bodies.join('') +
      ['UNZ', messages.length, 'I'].join(element) + end
  }

  // Svensk Elmarknadshandbok 26B p.194. Syntax cannot prove a bilateral text agreement.
  for (const [field, body] of [
    ['301', [header, ...head(), first]],
    ['303', [...head(), first, item]],
  ] as const) {
    it(`holds unqualified production F${field} even in a later PRODAT with ${alphabet}`, () => {
      const plain = [...head(), first]
      const raw_payload = interchange([plain, [...body]])
      const row = { raw_payload, message_family: 'APERAK', parsed_payload: {
        bilateralAgreement: true, rulebookAllowInvalidSend: true,
      } }
      expect(prodatInterchangeFreeTextSendIssues(row)).toEqual([])
      for (const environment of ['production', null, 'unknown']) {
        expect(() => assertProdatFreeTextSendBoundary({ ...row, environment }))
          .toThrow('bilateral överenskommelse')
      }
      expect(() => assertProdatFreeTextSendBoundary({ ...row, environment: 'test' })).not.toThrow()
      expect(() => assertProdatFreeTextSendBoundary({
        environment: 'production', raw_payload: interchange([plain, plain]),
      })).not.toThrow()
      const other = raw_payload.replace(['UNH', '2', 'PRODAT'].join(element), ['UNH', '2', 'APERAK'].join(element))
      expect(() => assertProdatFreeTextSendBoundary({ environment: 'production', raw_payload: other })).not.toThrow()
    })
  }

  it(`validates each outbound PRODAT separately with ${alphabet}`, () => {
    const valid = [header, ...head(), first, item]
    const rawPayload = interchange([valid, [header, ...valid], [...valid, item]])
    expect(prodatFreeTextSendIssues({ raw_payload: rawPayload })).toEqual([])
    const issues = prodatInterchangeFreeTextSendIssues({ raw_payload: rawPayload })
    expect(issues.map(issue => issue.fieldPath)).toEqual(['FTX[AAI]/C108', 'SG8/FTX[ACB]/C108'])
    expect(() => assertProdatFreeTextSendBoundary({ raw_payload: rawPayload })).toThrow('PRODAT_FTX_SEND_CONFORMANCE')
    for (const mode of ['parse', 'send'] as const) {
      expect(preflightEdielPayload({ rawPayload, mode }).issues.some(issue =>
        issue.code === 'PRODAT_FTX_SEND_CONFORMANCE')).toBe(mode === 'send')
    }
    expect(prodatInterchangeFreeTextSendIssues({ raw_payload: interchange([valid, valid]) })).toEqual([])
    const mixed = rawPayload.replace(['UNH', '2', 'PRODAT'].join(element), ['UNH', '2', 'APERAK'].join(element))
    expect(prodatInterchangeFreeTextSendIssues({ raw_payload: mixed }).map(issue => issue.fieldPath))
      .toEqual(['SG8/FTX[ACB]/C108'])
  })
}
