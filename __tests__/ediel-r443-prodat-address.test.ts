import { expect, it } from 'vitest'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { fieldRulePresent } from '@/lib/ediel/rulebook/fieldMatrix'
import { evaluateProdatEndUserAddress } from '@/lib/ediel/rulebook/prodatEndUserAddressPolicy'
import { validateProdatOptionalInstallationPolicy } from '@/lib/ediel/rulebook/prodatOptionalInstallationPolicy'
import { prodatInstallationNadSegment } from '@/lib/ediel/prodat/render/segments'
import { readProdatParty, prodatPartySyntaxIssues } from '@/lib/ediel/prodat/prodatPartyFields'
import { characteristic, input, line, raw } from './fixtures/prodat-register'
import { head } from './fixtures/prodat-identity'

// R44.3 D00–03, P26/P27 page 23. Z14S is P27 only.
const point = '735123456789012345'
const reasons: Record<string, string> = {
  L: 'Z22',
  LK: 'Z23',
  C: 'Z24',
  A: 'Z26',
  D: 'Z70',
  H: 'Z25',
  E: 'E34',
  F: 'E64',
  G: 'E32',
  V: 'S17',
  VH: 'S18',
  S: 'S19',
}
for (const edition of ['P26', 'P27'])
  for (const variant of 'Z01L Z01LK Z02L Z02LK Z03L Z03LK Z03C Z03-Z25 Z04L Z04LK Z04C Z04A Z04D Z04-Z25 Z05L Z05LK Z05C Z05-Z25 Z06E Z06F Z06G Z08H Z08LK Z09E Z14V Z14VH Z14S'.split(
    ' ',
  )) {
    if (variant === 'Z14S' && edition !== 'P27') continue
    const code = variant.slice(0, 3)
    const choice = ['Z01', 'Z03', 'Z08'].includes(code)
    const direction = choice || code === 'Z09' ? 'outbound' : 'inbound'
    const role = code === 'Z14' ? 'DGI' : 'DDQ'
    const tx = reasons[variant.slice(3).replace('-Z25', 'H')]
    const newer = edition === 'P27'
    const rules = canonicalProdat26AFieldRules(code, {
      at: newer ? '2027-04-15' : '2026-09-17',
      variant: newer ? variant : undefined,
    })
    const fields = [
      ...(!['Z06F', 'Z06G', 'Z14V', 'Z14VH', 'Z14S'].includes(variant) ? ['229'] : []),
      ...(choice ? ['233', '234'] : []),
      ...(code !== 'Z09' ? ['235', '236'] : []),
    ]
    it.for(fields.map((field) => ({ field, id: (newer ? 'FK-P27-PF-' : 'FK-PF-') + variant + '-' + field })))(
      '$id',
      ({ field }, { task }) => {
        const rule = rules.find((r) => r.fieldNumber === field)!
        function message(segment: string) {
          let payload = raw(
            [
              ...head(),
              line('1', point, undefined, '9'),
              ...characteristic('Z13', tx),
              ...(segment ? [['MARKER']] : []),
            ],
            code,
          )
            .replace('MARKER', segment)
            .replace('23-DDQ-PRODAT', '23-' + role + '-PRODAT')
          if (newer)
            payload = payload.replace('E2SE6A', 'E2SE7A').replace('260917:', '270415:').replace('20260917', '20270415')
          return { ...input(payload, code), direction: direction as 'inbound' | 'outbound' }
        }
        Object.assign(task.meta, { edition, variant, role, direction, tx })
        if (field === '229') {
          // Check the sender's independent source separately even for received profiles.
          function check(address: string, availability: 'available' | 'unavailable' | 'unknown') {
            const wire = message('NAD+UD+USER::89++Synthetic+' + address + '+City++12345+SE')
            const result = evaluateProdatEndUserAddress({
              ...wire,
              facts: {
                endUserAddressObjects: [
                  {
                    meteringPointId: point,
                    identityAgency: '9',
                    endUser: { id: 'USER', qualifier: '', agency: '89' },
                    availability,
                    addressLines: availability === 'available' ? ['', 'Street', 'Floor'] : [],
                    source: { kind: 'caller_selection', companyId: 'tenant-A', reference: 'case-A' },
                  },
                ],
              },
            })
            return {
              present: fieldRulePresent(rule, wire),
              status: result.status,
              errors: result.issues.map((i) => i.code),
            }
          }
          const full = check('.:Street:Floor', 'available')
          const absent = check('', 'unavailable')
          expect(full).toEqual({ present: true, status: 'required', errors: [] })
          expect(absent).toEqual({ present: false, status: 'not_required', errors: [] })
          expect(check('', 'available').errors).toContain('PRODAT_END_USER_ADDRESS_VALUE_MISMATCH')
          expect(check('Street', 'unavailable').errors).toContain('PRODAT_END_USER_ADDRESS_FORBIDDEN')
          expect(check(':Street', 'available').errors).toContain('PRODAT_END_USER_ADDRESS_FORMAT_INVALID')
          expect(check('', 'unknown').status).toBe('undetermined')
          Object.assign(task.meta, { full, absent })
          return
        }
        const base = {
          meterPointId: point,
          addressLines: ['', 'Street', 'Floor'],
          postalCode: '123 45',
          city: 'New Town',
        }
        const segment = prodatInstallationNadSegment(base)
        function check(value: string) {
          const wire = message(value)
          const party = readProdatParty('IT', wire.rawSegments, wire.una)
          const errors = choice ? validateProdatOptionalInstallationPolicy(wire, rules).map((i) => i.code) : []
          return {
            present: fieldRulePresent(rule, wire),
            errors,
            city: party.city,
            postalCode: party.postalCode,
            lines: party.addressLines,
            syntax: prodatPartySyntaxIssues(wire.rawSegments, wire.una).filter((i) => i.fieldNumber === field),
          }
        }
        const full = check(segment)
        const absent = check(
          field === '235'
            ? prodatInstallationNadSegment({ ...base, postalCode: null })
            : field === '236'
              ? prodatInstallationNadSegment({ ...base, city: null })
              : '',
        )
        expect(full).toMatchObject({
          present: true,
          errors: [],
          syntax: [],
          city: 'New Town',
          postalCode: '12345',
          lines: ['.', 'Street', 'Floor'],
        })
        expect(absent).toMatchObject({ present: false, errors: [], syntax: [] })
        if (field === '233')
          expect(check(segment.replace(point, '735123456789012346')).errors).toContain(
            'PRODAT_DEPENDENT_OPTIONAL_INSTALLATION_ID_INVALID',
          )
        if (field === '234') {
          expect(check(segment.replace('.:Street', ':Street')).errors).toContain(
            'PRODAT_DEPENDENT_OPTIONAL_INSTALLATION_FORMAT_INVALID',
          )
          expect(check(segment.replace('Floor', 'Floor:Extra')).errors).toContain(
            'PRODAT_DEPENDENT_OPTIONAL_INSTALLATION_FORMAT_INVALID',
          )
        }
        if (field === '235') expect(absent).toMatchObject({ city: 'New Town', postalCode: null })
        if (field === '236') expect(absent).toMatchObject({ city: null, postalCode: '12345' })
        Object.assign(task.meta, { full, absent })
      },
    )
  }

it('formats only the NAD+IT wire copy and preserves the source address and country', () => {
  const addressLines = Object.freeze(['  ', 'Street', 'Floor'])
  const source = { meterPointId: point, addressLines, postalCode: '123\u00a0456\u202f789', country: 'FI' }
  expect(prodatInstallationNadSegment(source)).toContain('+.:Street:Floor+++123456789+FI')
  expect(source.addressLines).toEqual(['  ', 'Street', 'Floor'])
  expect(source.postalCode).toBe('123\u00a0456\u202f789')
})
it.each(['123\t45', '123\n45', '12345 67890'])('rejects invalid NAD+IT postcodes %j', postalCode => {
  expect(() => prodatInstallationNadSegment({ meterPointId: point, postalCode })).toThrow('prodat_party_field_invalid')
})
