import { expect, it } from 'vitest'
import { resolveProdatRegisterRequirement } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import { validateProdatRegisterPolicy } from '@/lib/ediel/rulebook/prodatRegisterPolicy'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { fieldRulePresent, validateFieldMatrixPayload } from '@/lib/ediel/rulebook/fieldMatrix'
import { characteristic, input, line, raw, type Parts } from './fixtures/prodat-register'
import { head } from './fixtures/prodat-identity'

// R44.3 bas/falt.jsonl D07, D08, D11. P26 and P27 pp17,19–20.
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
  M: 'E58',
}
const point = '735123456789012345'
for (const edition of ['P26', 'P27'])
  for (const variant of ['Z04L', 'Z04LK', 'Z04C', 'Z04A', 'Z04D', 'Z04-Z25', 'Z06E', 'Z06F', 'Z06G', 'Z10M']) {
    const newer = edition === 'P27'
    const code = variant.slice(0, 3)
    const subtype = variant.slice(3).replace('-Z25', 'H')
    const tx = reasons[subtype]
    const special = ['Z06E', 'Z06G'].includes(variant)
    const rules = canonicalProdat26AFieldRules(code, {
      at: newer ? '2027-04-15' : '2026-09-17',
      variant: newer ? variant : undefined,
    })
    const cases = (special ? ['258', '259'] : ['258', '214', '218', '259']).map((field) => ({
      field,
      id: (newer ? 'FK-P27-PF-' : 'FK-PF-') + variant + '-' + field,
    }))
    it.for(cases)('$id', ({ field }, { task }) => {
      const rule = rules.find((r) => r.fieldNumber === field)!
      const index = field === '258'
      const requirement = (count: number | undefined, readings: boolean | undefined, position = 1, first = false) =>
        resolveProdatRegisterRequirement({
          messageCode: code,
          fieldNumber: field,
          subtype,
          registerCount: 2,
          registerPosition: position,
          firstFieldPresent: first,
          fieldPresent: true,
          market: 'electricity',
          meterReadingsSentInUtilts: readings,
          expectedRegisterCount: count,
        })
      const yes = requirement(2, true)
      const no = requirement(1, false)
      const unknown = requirement(undefined, undefined)
      expect(yes).toBe(special && !index ? 'optional' : 'required')
      expect(no).toBe(index || field === '259' ? 'forbidden' : 'optional')
      expect(unknown).toBe('undetermined')
      expect(requirement(2, true, 2, true)).toBe('required')
      if (special && !index) expect(requirement(2, true, 2, false)).toBe('optional')
      function check(first: boolean, second: boolean, readings = true, extra?: 'duplicate' | 'reset' | 'single') {
        const parts: Parts[] = [...head()]
        for (const [i, present] of [first, second].entries()) {
          parts.push(
            line(String(i + 1), point, !index || present ? String(i + 1) : undefined, '9'),
            ...characteristic('Z13', tx),
          )
          if (!index && present)
            parts.push(
              ...(field === '214'
                ? characteristic('Z02', '1', 3)
                : field === '218'
                  ? characteristic('Z05', '6', 3)
                  : characteristic('Z16', i ? '112' : '111', 3)),
            )
        }
        if (extra) {
          const other = '735123456789012346'
          parts.push(line('3', other, extra === 'single' ? undefined : '1', '9'), ...characteristic('Z13', tx))
          if (extra !== 'single')
            parts.push(line('4', other, extra === 'reset' ? '2' : '1', '9'), ...characteristic('Z13', tx))
        }
        let payload = raw(parts, code)
        if (newer)
          payload = payload.replace('E2SE6A', 'E2SE7A').replace('260917:', '270415:').replace('20260917', '20270415')
        const wire = input(payload, code)
        const result = validateProdatRegisterPolicy({
          ...wire,
          direction: 'inbound',
          rules: [rule],
          requireIndependentInventory: false,
          facts: {
            market: 'electricity',
            registerObjects: [
              {
                meteringPointId: point,
                identityAgency: '9',
                expectedRegisterCount: 2,
                meterReadingsSentInUtilts: readings,
              },
            ],
          },
        })
        if (!index && first && !second)
          expect(result.issues.filter((i) => i.blocking)).toMatchObject([
            {
              code: 'PRODAT_DEPENDENT_FIELD_MISSING',
              prodatDiagnostic: {
                kind: 'field',
                fieldNumber: field,
                errorKind: 'missing',
                occurrence: { lineIndex: 1 },
              },
            },
          ])
        return {
          present: fieldRulePresent(rule, wire),
          errors: (index
            ? validateFieldMatrixPayload({ ...wire, direction: 'inbound' }, [rule]).filter(
                (i) => i.code === 'PRODAT_REGISTER_STRUCTURE_INVALID',
              )
            : result.issues
          )
            .filter((i) => i.blocking)
            .map((i) => i.code),
        }
      }
      const full = check(true, true)
      const absent = check(false, false)
      const partial = check(true, false)
      expect(full).toEqual({ present: true, errors: [] })
      expect(absent.present).toBe(false)
      expect(partial.errors.length).toBeGreaterThan(0)
      if (index) {
        expect(check(true, true, true, 'duplicate').errors).toContain('PRODAT_REGISTER_STRUCTURE_INVALID')
        expect(check(true, true, true, 'reset').errors).toEqual([])
        expect(check(true, true, true, 'single').errors).toEqual([])
        expect(absent.errors).toContain('PRODAT_REGISTER_STRUCTURE_INVALID')
      } else {
        expect(absent.errors.length === 0).toBe(special)
        expect(check(false, false, false).errors).toEqual([])
      }
      Object.assign(task.meta, { edition, variant, direction: 'inbound', tx, yes, no, unknown, full, absent, partial })
    })
  }
