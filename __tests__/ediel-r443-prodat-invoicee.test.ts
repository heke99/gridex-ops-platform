import { expect, it } from 'vitest'
import {
  assertInvoiceeOwnership,
  invoiceeMandatory,
  type ProdatInvoiceeObject,
  type InvoiceeAddress,
} from '@/lib/ediel/prodat/prodatInvoicee'
import { evaluateProdatInvoicee } from '@/lib/ediel/rulebook/prodatInvoiceePolicy'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { fieldRulePresent } from '@/lib/ediel/rulebook/fieldMatrix'
import { characteristic, input, line, raw, type Parts } from './fixtures/prodat-register'
import { head } from './fixtures/prodat-identity'

// R44.3 bas/falt.jsonl D04–D06. Seven cells per variant in both editions.
// sha256 46c344d388efb11cda00041f4700fdb9270c7edd53cb641c63ed9bba117874a7
const variants = [
  'Z03L',
  'Z03LK',
  'Z03C',
  'Z03-Z25',
  'Z04L',
  'Z04LK',
  'Z04C',
  'Z04A',
  'Z04D',
  'Z04-Z25',
  'Z05L',
  'Z05LK',
  'Z05C',
  'Z05-Z25',
  'Z06E',
  'Z06F',
  'Z06G',
  'Z08H',
  'Z08LK',
  'Z09E',
]
const reasons: Record<string, string> = {
  L: 'Z22',
  LK: 'Z23',
  C: 'Z24',
  H: 'Z25',
  A: 'Z26',
  D: 'Z70',
  E: 'E34',
  F: 'E64',
  G: 'E32',
}
const positions: Record<string, number> = { 250: 2, 251: 4, 252: 5, 253: 8, 317: 6, 318: 9 }
const point = '735123456789012345'
const address = (street: string): InvoiceeAddress => ({
  lines: [street, '', ''],
  postalCode: '12345',
  city: 'Town',
  country: 'SE',
  representation: { convention: 'synthetic-postal-v1', reference: 'case-A', mode: 1 },
})
function selection(street = 'Other'): ProdatInvoiceeObject {
  return {
    meteringPointId: point,
    identityAgency: '9',
    endUser: { identity: { id: 'USER', qualifier: '', agency: '89' }, address: address('Street') },
    invoicee: {
      identity: { id: 'BILL', qualifier: '', agency: '89' },
      nameLines: ['Synthetic'],
      address: address(street),
      availability: 'available',
    },
    event: { state: 'none', reference: 'case-A' },
    source: { kind: 'caller_selection', companyId: 'tenant-A', reference: 'case-A' },
  }
}

for (const edition of ['P26', 'P27'])
  for (const variant of variants) {
    const code = variant.slice(0, 3)
    const direction = ['Z04', 'Z05', 'Z06'].includes(code) ? 'inbound' : 'outbound'
    const subtype = variant.slice(3).replace('-Z25', 'H')
    const tx = reasons[subtype]
    const newer = edition === 'P27'
    const rules = canonicalProdat26AFieldRules(code, {
      at: newer ? '2027-04-15' : '2026-09-17',
      variant: newer ? variant : undefined,
    })
    const cases = ['NAD-IV', ...Object.keys(positions)].map((field) => ({
      field,
      id: (newer ? 'FK-P27-PF-' : 'FK-PF-') + variant + '-' + field,
    }))
    it.for(cases)('$id', ({ field }, { task }) => {
      const target = field === 'NAD-IV' ? 'INVOICEE_GROUP' : field
      const rule = rules.find((r) => r.fieldNumber === target)!
      expect(rule.requirement).toBe('dependent')
      const check = (
        mode: 'full' | 'absent' | 'missing' | 'sparse' | 'blankFirst',
        fact = selection(),
        side: typeof direction = direction,
      ) => {
        const parts: Parts[] = [...head(), line('1', point, undefined, '9'), ...characteristic('Z13', tx)]
        const party: (string | string[])[] = [
          'NAD',
          'IV',
          ['BILL', '', '89'],
          '',
          'Synthetic',
          'Other',
          'Town',
          '',
          '12345',
          'SE',
        ]
        if (mode === 'missing') party[positions[field]] = ''
        if (mode === 'sparse' || mode === 'blankFirst') party[5] = [mode === 'sparse' ? '.' : '', 'Other']
        if (mode !== 'absent') parts.push(party)
        let payload = raw(parts, code)
        if (newer)
          payload = payload.replace('E2SE6A', 'E2SE7A').replace('260917:', '270415:').replace('20260917', '20270415')
        const wire = input(payload, code)
        const result = evaluateProdatInvoicee({ ...wire, direction: side, facts: { invoiceeObjects: [fact] } })
        return {
          present: fieldRulePresent(rule, wire),
          status: result.statuses.get(target),
          errors: result.issues
            .filter((i) => i.blocking)
            .map((i) => ({
              code: i.code,
              field: i.prodatDiagnostic?.kind === 'field' ? i.prodatDiagnostic.fieldNumber : null,
            })),
        }
      }
      const full = check('full'),
        absent = check('absent', selection('Street'))
      Object.assign(task.meta, { edition, variant, direction, tx, field, full, absent })
      expect(full.present).toBe(true)
      expect(full.errors).toEqual([])
      expect(absent.present).toBe(false)
      expect(absent.errors).toEqual([])
      expect(absent.status).toBe('not_required')
      if (field === 'NAD-IV') {
        expect(invoiceeMandatory(selection(), code, subtype)).toBe(true)
        expect(invoiceeMandatory(selection('Street'), code, subtype)).toBe(false)
        const unknown = selection('Street')
        unknown.invoicee.address.city = null
        expect(invoiceeMandatory(unknown, code, subtype)).toBeNull()
        expect(check('absent', unknown, 'outbound').errors.map((i) => i.code)).toContain(
          'PRODAT_DEPENDENT_CONDITION_UNDETERMINED',
        )
        if (variant === 'Z06E') {
          const changed = selection('Street')
          changed.event = {
            state: 'changed_to_same',
            process: 'grid_owner_to_supplier_z06e',
            effectiveAt: newer ? '2027-04-15' : '2026-09-17',
            reference: 'case-A',
            previousInvoicee: address('Previous'),
          }
          expect(invoiceeMandatory(changed, code, subtype)).toBe(true)
          expect(check('absent', changed, 'outbound').errors.map((i) => i.code)).toContain('PRODAT_INVOICEE_REQUIRED')
        }
        const different = check('absent')
        Object.assign(task.meta, { different })
        if (direction === 'outbound') expect(different.errors.map((i) => i.code)).toContain('PRODAT_INVOICEE_REQUIRED')
        else expect(different.errors).toEqual([])
        expect(check('absent', selection(), 'outbound').errors.map((i) => i.code)).toContain('PRODAT_INVOICEE_REQUIRED')
      } else if (field === '252') {
        const missing = check('missing')
        Object.assign(task.meta, { missing })
        if (direction === 'outbound')
          expect(missing.errors.map((i) => i.code)).toContain('PRODAT_INVOICEE_VALUE_MISMATCH')
        else expect(missing.errors).toEqual([])
        expect(missing.present).toBe(false)
        expect(check('missing', selection(), 'outbound').errors.map((i) => i.code)).toContain(
          'PRODAT_INVOICEE_VALUE_MISMATCH',
        )
        const sparse = selection()
        sparse.invoicee.address.lines = ['', 'Other', '']
        expect(check('sparse', sparse).errors).toEqual([])
        expect(check('blankFirst', sparse).errors.map((i) => i.code)).toContain('PRODAT_INVOICEE_FORMAT_INVALID')
        const unavailable = selection()
        unavailable.invoicee.address.lines = ['', '', '']
        unavailable.invoicee.availability = 'unavailable'
        expect(check('missing', unavailable, 'outbound').errors).toEqual([])
        expect(check('full', unavailable, 'outbound').errors.map((i) => i.code)).toContain(
          'PRODAT_INVOICEE_ADDRESS_FORBIDDEN',
        )
      } else {
        expect(full.status).toBe('required')
        const missing = check('missing')
        Object.assign(task.meta, { missing })
        expect(missing.present).toBe(false)
        expect(missing.errors).toContainEqual({ code: 'PRODAT_INVOICEE_FORMAT_INVALID', field })
      }
    })
  }
it('rejects another tenant’s invoicee facts', () => {
  expect(() => assertInvoiceeOwnership([selection()], { companyId: 'tenant-A', code: 'Z03' })).not.toThrow()
  expect(() => assertInvoiceeOwnership([selection()], { companyId: 'tenant-B', code: 'Z03' })).toThrow()
})
