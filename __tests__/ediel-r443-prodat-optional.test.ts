import { assertProdatFreeTextSendBoundary, readProdatFreeText } from '@/lib/ediel/prodat/prodatFreeText'
import { resolveProdatRegisterRequirement } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import { resolveProdatSourceSubtypeRequirement } from '@/lib/ediel/prodat/prodatSubtypeRequirement'
import { expect, it } from 'vitest'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { fieldRulePresent, validateFieldMatrixPayload } from '@/lib/ediel/rulebook/fieldMatrix'
import { head } from './fixtures/prodat-identity'
import { characteristic, input, line, qty, raw, type Parts } from './fixtures/prodat-register'

// O cells extracted independently from R44.3 bas/falt.jsonl
// SHA256 46c344d388efb11cda00041f4700fdb9270c7edd53cb641c63ed9bba117874a7
const profiles = [
  ['P26', 'Z01L', 'DDQ', 'Ut', '204 313 301 249 303 IT 237'],
  ['P26', 'Z01LK', 'DDQ', 'Ut', '204 313 301 249 303 IT 237'],
  ['P26', 'Z02L', 'DDQ', 'In', '204 301 249 303 237'],
  ['P26', 'Z02LK', 'DDQ', 'In', '204 301 249 303 237'],
  ['P26', 'Z03L', 'DDQ', 'Ut', '204 301 315 249 303 213 308 IT 237'],
  ['P26', 'Z03LK', 'DDQ', 'Ut', '204 301 315 249 303 213 308 IT 237'],
  ['P26', 'Z03C', 'DDQ', 'Ut', '204 301 315 249 303 213 308 IT 237'],
  ['P26', 'Z04L', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P26', 'Z04LK', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P26', 'Z04C', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P26', 'Z04A', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P26', 'Z04D', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P26', 'Z05L', 'DDQ', 'In', '204 301 249 303 224 308 237'],
  ['P26', 'Z05LK', 'DDQ', 'In', '204 301 249 303 224 308 237'],
  ['P26', 'Z05C', 'DDQ', 'In', '204 301 249 303 224 308 237'],
  ['P26', 'Z06E', 'DDQ', 'In', '204 301 211 249 508 303 213 214 217 218 306 307 220 254 242 224 308 237'],
  ['P26', 'Z06F', 'DDQ', 'In', '204 301 211 303 213 307 220 224 308 237'],
  ['P26', 'Z06G', 'DDQ', 'In', '204 301 211 508 303 213 214 217 218 307 220 224 308 237'],
  ['P26', 'Z08H', 'DDQ', 'Ut', '204 301 249 303 224 308 IT 237'],
  ['P26', 'Z08LK', 'DDQ', 'Ut', '204 301 249 303 224 308 IT 237'],
  ['P26', 'Z09B', 'DDQ', 'Ut', '204 301'],
  ['P26', 'Z09D', 'DDQ', 'Ut', '204 301'],
  ['P26', 'Z09E', 'DDQ', 'Ut', '204 301'],
  ['P26', 'Z09F', 'DDQ', 'Ut', '204 301'],
  ['P26', 'Z09G', 'DDQ', 'Ut', '204 301'],
  ['P26', 'Z10M', 'DDQ', 'In', '204 301 303 213 215 219'],
  ['P26', 'Z13V', 'DGI', 'Ut', '204 301'],
  ['P26', 'Z13VH', 'DGI', 'Ut', '204 301'],
  ['P26', 'Z14V', 'DGI', 'In', '204 301 237'],
  ['P26', 'Z14VH', 'DGI', 'In', '204 301 237'],
  ['P26', 'Z14N', 'DGI', 'In', '204 301'],
  ['P26', 'Z15V', 'DGI', 'In', '204 301 326'],
  ['P26', 'Z15VH', 'DGI', 'In', '204 301 326'],
  ['P26', 'Z15C', 'DGI', 'In', '204 301 326'],
  ['P26', 'Z18V', 'DGI', 'Ut', '204 301 326'],
  ['P26', 'Z03-Z25', 'DDQ', 'Ut', '204 301 315 249 303 213 308 IT 237'],
  ['P26', 'Z04-Z25', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P26', 'Z05-Z25', 'DDQ', 'In', '204 301 249 303 224 308 237'],
  ['P27', 'Z01L', 'DDQ', 'Ut', '204 313 301 249 303 IT 237'],
  ['P27', 'Z01LK', 'DDQ', 'Ut', '204 313 301 249 303 IT 237'],
  ['P27', 'Z02L', 'DDQ', 'In', '204 301 249 303 237'],
  ['P27', 'Z02LK', 'DDQ', 'In', '204 301 249 303 237'],
  ['P27', 'Z03L', 'DDQ', 'Ut', '204 301 315 249 303 213 308 IT 237'],
  ['P27', 'Z03LK', 'DDQ', 'Ut', '204 301 315 249 303 213 308 IT 237'],
  ['P27', 'Z03C', 'DDQ', 'Ut', '204 301 315 249 303 213 308 IT 237'],
  ['P27', 'Z04L', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P27', 'Z04LK', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P27', 'Z04C', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P27', 'Z04A', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P27', 'Z04D', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P27', 'Z05L', 'DDQ', 'In', '204 301 249 303 224 308 237'],
  ['P27', 'Z05LK', 'DDQ', 'In', '204 301 249 303 224 308 237'],
  ['P27', 'Z05C', 'DDQ', 'In', '204 301 249 303 224 308 237'],
  ['P27', 'Z06E', 'DDQ', 'In', '204 301 211 249 508 303 213 214 217 218 306 307 220 254 242 224 308 237'],
  ['P27', 'Z06F', 'DDQ', 'In', '204 301 211 303 213 307 220 224 308 237'],
  ['P27', 'Z06G', 'DDQ', 'In', '204 301 211 508 303 213 214 217 218 307 220 224 308 237'],
  ['P27', 'Z08H', 'DDQ', 'Ut', '204 301 249 303 224 308 IT 237'],
  ['P27', 'Z08LK', 'DDQ', 'Ut', '204 301 249 303 224 308 IT 237'],
  ['P27', 'Z09B', 'DDQ', 'Ut', '204 301'],
  ['P27', 'Z09D', 'DDQ', 'Ut', '204 301'],
  ['P27', 'Z09E', 'DDQ', 'Ut', '204 301'],
  ['P27', 'Z09F', 'DDQ', 'Ut', '204 301'],
  ['P27', 'Z09G', 'DDQ', 'Ut', '204 301'],
  ['P27', 'Z10M', 'DDQ', 'In', '204 301 303 213 215 219'],
  ['P27', 'Z13V', 'DGI', 'Ut', '204 301'],
  ['P27', 'Z13VH', 'DGI', 'Ut', '204 301'],
  ['P27', 'Z14V', 'DGI', 'In', '204 301 237'],
  ['P27', 'Z14VH', 'DGI', 'In', '204 301 237'],
  ['P27', 'Z14N', 'DGI', 'In', '204 301'],
  ['P27', 'Z15V', 'DGI', 'In', '204 301 326'],
  ['P27', 'Z15VH', 'DGI', 'In', '204 301 326'],
  ['P27', 'Z15C', 'DGI', 'In', '204 301 326'],
  ['P27', 'Z18V', 'DGI', 'Ut', '204 301 326'],
  ['P27', 'Z03-Z25', 'DDQ', 'Ut', '204 301 315 249 303 213 308 IT 237'],
  ['P27', 'Z04-Z25', 'DDQ', 'In', '204 301 302 212 249 303 307 220 237'],
  ['P27', 'Z05-Z25', 'DDQ', 'In', '204 301 249 303 224 308 237'],
  ['P27', 'Z13S', 'DGI', 'Ut', '204 301'],
  ['P27', 'Z14S', 'DGI', 'In', '204 301 237'],
  ['P27', 'Z15S', 'DGI', 'In', '204 301 326'],
  ['P27', 'Z18S', 'DGI', 'Ut', '204 301 326'],
] as const
const reason: Record<string, string> = {
  L: 'Z22',
  LK: 'Z23',
  C: 'Z24',
  H: 'Z25',
  A: 'Z26',
  D: 'Z70',
  B: 'Z27',
  E: 'E34',
  F: 'E64',
  G: 'E32',
  M: 'E58',
  N: 'Z96',
  V: 'S17',
  VH: 'S18',
  S: 'S19',
}

const dates: Record<string, string> = { 211: '93', 212: '51', 302: '90', 326: '693' }
const values: Record<string, [string, string, number?]> = {
  214: ['Z02', '1', 3],
  215: ['Z03', '1', 3],
  217: ['Z04', 'Z03'],
  218: ['Z05', '6', 3],
  219: ['Z06', '6', 3],
  220: ['Z09', 'P'],
  242: ['Z14', 'L639Q', 3],
  254: ['Z15', 'Z31'],
  306: ['Z07', 'Z12'],
  // Synthetic bilateral fixture only, not a market code or agreement.
  307: ['Z08', 'TST'],
}
for (const [edition, variant, role, direction, fields] of profiles) {
  const code = variant.slice(0, 3)
  const newer = edition === 'P27'
  const rules = canonicalProdat26AFieldRules(code, {
    at: newer ? '2027-04-15' : '2026-09-17',
    variant: newer ? variant : undefined,
  })
  const application = '23-' + role + '-PRODAT'
  const tx = reason[variant.slice(3).replace('-Z25', 'H')]
  const cases = fields.split(' ').map((field) => ({
    field,
    id: (newer ? 'FK-P27-PF-' : 'FK-PF-') + variant + '-' + (field === 'IT' ? 'NAD-' : '') + field,
  }))
  it.for(cases)('$id', ({ field }, { task }) => {
    const rule = rules.find((r) => r.fieldNumber === (field === 'IT' ? 'INSTALLATION_GROUP' : field))!
    expect(rule).toBeDefined()
    expect(tx).toBeTruthy()
    const check = (add: boolean) => {
      const parts: Parts[] = head()
      if (add && field === '301') parts.unshift(['FTX', 'AAI', '', '', 'Header'])
      if (add && field === '315') parts.splice(1, 0, ['RFF', ['XA', '5560000000']])
      const id = '735123456789012345'
      parts.push(code === 'Z13' || variant === 'Z14N' ? ['LIN', '1'] : line('1', id, undefined, '9'))
      if (add && dates[field]) parts.push(['DTM', [dates[field], '202710010000', '203']])
      if (add && field === '249') parts.push(['DTM', ['329', '19900101', '102']])
      if (add && field === '508') parts.push(['DTM', ['354', '15', '806']])
      if (add && field === '303') parts.push(['FTX', 'ACB', '', '', 'Item'])
      if (add && field === '213') parts.push(qty('100'))
      parts.push(...characteristic('Z13', tx))
      if (add && values[field]) parts.push(...characteristic(...values[field]))
      if (add && field === '224') parts.push(['RFF', ['MG', 'METER']])
      if (add && field === '308') parts.push(['RFF', ['VC', 'REF']])
      if (field === '237' || (add && field === 'IT'))
        parts.push(['NAD', 'IT', [id, '', '9'], '', '', 'Street', 'Town', '', '12345', add ? 'SE' : ''])
      let payload = raw(parts, code).replace('23-DDQ-PRODAT', application)
      if (newer)
        payload = payload.replace('E2SE6A', 'E2SE7A').replace('260917:', '270415:').replace('20260917', '20270415')
      if (!add && field === '204') payload = payload.replace('+D+9+', '+D++')
      if (!add && field === '313') payload = payload.replace("+AB'", "+'")
      if (field === '301' && tx === 'S19' && direction === 'Ut') {
        // Pure pre-I/O boundary. No text-specific bilateral evidence.
        const checkText = () => assertProdatFreeTextSendBoundary({ raw_payload: payload, message_family: 'PRODAT', message_code: code })
        if (add) expect(checkText).toThrow('styrkt bilateral överenskommelse om fritext')
        else expect(checkText).not.toThrow()
        Object.assign(task.meta, { [add ? 'textHeld' : 'omittedAllowed']: true })
      }
      const wire = {
        ...input(payload, code),
        applicationReference: application,
        direction: direction === 'In' ? ('inbound' as const) : ('outbound' as const),
        mode: direction === 'In' ? ('parse' as const) : ('send' as const),
      }
      if (field === '301' && tx === 'S19' && direction === 'In') {
        const read = (segments: string[]) => readProdatFreeText(segments, wire.una, code).filter(f => f.field === '301')
        const header = read(wire.rawSegments)
        expect(header).toHaveLength(add ? 1 : 0)
        if (add) {
          expect(header[0]).toMatchObject({ semantic: true, values: ['Header'], malformed: [] })
          expect(read(wire.rawSegments.filter(s => !s.startsWith('FTX+AAI')).concat('FTX+ACB+++Item'))).toEqual([])
          Object.assign(task.meta, { header })
        }
      }
      const issues = validateFieldMatrixPayload(wire, [rule]).filter((i) => i.blocking)
      return { present: fieldRulePresent(rule, wire), issues: issues.map((i) => i.code + '@' + i.fieldPath) }
    }
    const yes = check(true),
      no = check(false)
    Object.assign(task.meta, { yes, no, usage: rule.requirement, edition, variant, role, direction, tx })
    expect(yes).toEqual({ present: true, issues: [] })
    expect(no).toEqual({ present: false, issues: [] })
    // P26 function-level D is refined by the source subtype or register position.
    const subtype = variant.slice(3)
    if (edition === 'P26' && ['Z06E', 'Z06G'].includes(variant) && ['214', '218'].includes(field)) {
      for (const present of [false, true]) {
        const context = {
          messageCode: code,
          fieldNumber: field,
          subtype,
          registerCount: 2,
          market: 'electricity' as const,
          fieldPresent: present,
          firstFieldPresent: present,
        }
        expect(resolveProdatRegisterRequirement({ ...context, registerPosition: 1 })).toBe('optional')
        for (const fieldPresent of [false, true]) {
          expect(resolveProdatRegisterRequirement({ ...context, fieldPresent, registerPosition: 2 })).toBe(
            present ? 'required' : 'optional',
          )
        }
      }
    } else if (
      edition === 'P26' &&
      ['Z06E', 'Z06G'].includes(variant) &&
      ['508', '217', '306', '254', '242'].includes(field)
    ) {
      expect(
        resolveProdatSourceSubtypeRequirement({
          messageCode: code,
          fieldNumber: field,
          subtype,
          market: 'electricity',
        }),
      ).toBe('optional')
    } else expect(rule.requirement).toBe('optional')
  })
}
