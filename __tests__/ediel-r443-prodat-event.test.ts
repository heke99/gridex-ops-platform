import { it, expect } from 'vitest'
import { evaluateProdatDateEvents } from '@/lib/ediel/rulebook/prodatDateEventPolicy'
import { evaluateProdatDeathStatus } from '@/lib/ediel/rulebook/prodatDeathStatusPolicy'
import { evaluateProdatMeterChange } from '@/lib/ediel/rulebook/prodatMeterChangePolicy'
import { evaluateProdatReportingPermission } from '@/lib/ediel/rulebook/prodatReportingPermissionPolicy'
import { validateProdatEndUserPolicy } from '@/lib/ediel/rulebook/prodatEndUserPolicy'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { fieldRulePresent } from '@/lib/ediel/rulebook/fieldMatrix'
import type { PureSelection } from '@/lib/ediel/prodat/prodatReportingPermissionTypes'
import type { ProdatDateEventObject } from '@/lib/ediel/prodat/prodatDateEvents'
import { changeDateFact } from './fixtures/prodat-date-events'
import { deathRaw, deathBody, deathSelection } from './fixtures/prodat-death-status'
import { meterChange, changeBody, changeRaw, changeFields } from './fixtures/prodat-meter-change'
import { reportingSegments, reportingSelection, reportingZ14Selection } from './fixtures/prodat-reporting-permission'
import { characteristic, input, line, raw } from './fixtures/prodat-register'
import { head } from './fixtures/prodat-identity'

// R44.3 D09–10 and D12–19. Sender conditions are exercised separately
// from recipient decisions, without requesting authority or sending a message.
const profiles = [
  ['Z05LK', 'Z23', '310'],
  ['Z06E', 'E34', '210 231 232 310'],
  ['Z06F', 'E64', '210'],
  ['Z06G', 'E32', '210'],
  ['Z09D', 'Z70', '210 211'],
  ['Z09E', 'E34', '231 232 310'],
  ['Z10M', 'E58', '210 242 254'],
  ['Z13V', 'S17', '321 323'],
  ['Z13VH', 'S18', '323'],
  ['Z14V', 'S17', '321 323'],
  ['Z14VH', 'S18', '321 323'],
]
for (const edition of ['P26', 'P27'])
  for (const [variant, tx, fields] of profiles) {
    const code = variant.slice(0, 3)
    const profileDirection = ['Z09', 'Z13'].includes(code) ? 'outbound' : 'inbound'
    const role = tx.startsWith('S') ? 'DGI' : 'DDQ'
    const newer = edition === 'P27'
    const rules = canonicalProdat26AFieldRules(code, {
      at: newer ? '2027-04-15' : '2026-09-17',
      variant: newer ? variant : undefined,
    })
    const wire = (payload: string) =>
      input(
        newer
          ? payload.replace('E2SE6A', 'E2SE7A').replace('260917:', '270415:').replace('20260917', '20270415')
          : payload,
        code,
      )
    it.for(
      fields.split(' ').map((field) => ({ field, id: (newer ? 'FK-P27-PF-' : 'FK-PF-') + variant + '-' + field })),
    )('$id', ({ field }, { task }) => {
      const rule = rules.find((r) => r.fieldNumber === field)!
      const result = (message: { rawSegments: string[] }, issues: readonly { code: string }[]) => ({
        present: fieldRulePresent(rule, { ...message, code, family: 'PRODAT', mode: 'parse' }),
        errors: issues.map((i) => i.code),
      })
      function check(present: boolean, trigger = true, invalid = false, wrongRequest = false) {
        if (field === '310') {
          if (code !== 'Z05' && code !== 'Z06' && code !== 'Z09') throw Error('profile')
          const message = wire(
            deathRaw(code, deathBody(tx, present ? characteristic('Z17', invalid ? 'INVALID' : 'Z41') : [])),
          )
          return result(
            message,
            evaluateProdatDeathStatus({
              ...message,
              direction: 'outbound',
              facts: { deathStatus: deathSelection(trigger ? 'death' : 'not_death', code) },
            }).issues,
          )
        }
        if (field === '231' || field === '232') {
          const party = ['NAD', 'UD', ['USER', '', '89'], '', 'Synthetic', 'Street', 'New Town', '', '12345', 'SE']
          if (!present) party[field === '231' ? 8 : 6] = invalid ? ' ' : ''
          const message = wire(
            raw(
              [
                ...head(),
                line('1', 'A'),
                ...characteristic('Z13', trigger ? tx : code === 'Z06' ? 'E32' : 'Z70'),
                ...(trigger ? [party] : []),
              ],
              code,
            ),
          )
          return result(message, validateProdatEndUserPolicy(message, [rule]))
        }
        if (field === '242' || field === '254') {
          const parts = trigger && !(invalid && field === '254') ? changeFields() : []
          if (!present) parts.splice(field === '254' ? 0 : 2, 2)
          if (invalid && field === '242') parts.splice(2, 2, ...characteristic('Z14', 'L639Q', 0))
          const message = wire(changeRaw(changeBody(parts)))
          const selection = meterChange(trigger)
          if (invalid && field === '254') {
            const unchanged = meterChange(false)
            const threshold = unchanged.objects[0].newMeterThreshold
            if (threshold.kind !== 'applicable') throw Error('threshold')
            threshold.below = true
            selection.objects = unchanged.objects
          }
          return result(
            message,
            evaluateProdatMeterChange({
              ...message,
              direction: 'inbound',
              facts: { market: 'electricity', meterChange: selection },
            }).issues,
          )
        }
        if (field === '210' || field === '211') {
          const start = '202610010000',
            end = '202611010000',
            change = trigger ? '202609010000' : start
          const prod = code === 'Z09'
          const signed = (field === '210') === trigger
          const fact: ProdatDateEventObject = prod
            ? {
                kind: 'production_contract',
                direction: 'production',
                meteringPointId: 'A',
                identityAgency: '89',
                contract: { reference: 'contract', revision: '1' },
                event: { kind: signed ? 'signed' : 'ceased', reference: 'event', revision: '1' },
                supplyBoundaryAt: signed ? start : end,
              }
            : {
                ...changeDateFact(),
                kind: 'change_before_supply',
                changeEffectiveAt: change,
                supplyStartsAt: start,
                change: { reference: 'change', revision: '1' },
                contract: { reference: 'contract', revision: '1' },
                supplier: { id: '54321', qualifier: '160', agency: 'SVK' },
              }
          const dates = prod
            ? [
                ...(invalid || (present && field === '210') || (!trigger && signed)
                  ? ['DTM+92:' + start + ':203']
                  : []),
                ...(invalid || (present && field === '211') || (!trigger && !signed) ? ['DTM+93:' + end + ':203'] : []),
              ]
            : [...(present ? ['DTM+92:' + start + ':203'] : []), 'DTM+157:' + change + ':203']
          const message = {
            code,
            rawSegments: [
              'UNH+M+PRODAT:D:97A:UN:' + (newer ? 'E2SE7A' : 'E2SE6A'),
              'BGM+' + code + '+DOC+9+AB',
              'NAD+FR+12345:160:SVK',
              'NAD+DO+' + (invalid && !prod ? '99999' : '54321') + ':160:SVK',
              'LIN+1++A:::89',
              ...dates,
              'CCI++Z13',
              'CAV+' + tx,
            ],
          }
          return result(
            message,
            evaluateProdatDateEvents({
              ...message,
              direction: 'outbound',
              facts: {
                market: 'electricity',
                dateEventObjects: [fact],
                dateEventSource: { kind: 'caller_selection', reference: 'case-A' },
              },
            }).issues,
          )
        }
        const reason = tx === 'S18' ? 'S18' : 'S17'
        const selection: PureSelection = code === 'Z13' ? reportingSelection() : reportingZ14Selection(reason)
        const own = selection.objects[0]
        if (own.term.kind === 'unknown' || own.classification.kind === 'unknown') throw Error('source')
        own.expectedReason = reason
        const bounded = field === '321' ? trigger : reason === 'S18'
        const purpose = field === '323' && trigger
        const declaration = own.term.declaration
        own.term =
          variant === 'Z14VH' && field === '321' && !trigger
            ? { kind: 'unknown' }
            : bounded
              ? { kind: 'bounded', endMinute: '202609191200', declaration }
              : { kind: 'indefinite', declaration }
        own.purpose = purpose
          ? { ...reportingSelection().objects[0].purpose, customer: own.customer }
          : { kind: 'absent', declaration }
        if (own.code === 'Z14') {
          if (own.requestAssociation.kind !== 'known') throw Error('request')
          own.requestAssociation.purpose = purpose
            ? { kind: 'present', code: wrongRequest ? 'B73' : 'B72' }
            : { kind: 'absent' }
        } else if (purpose) own.classification = { kind: 'private', record: own.classification.record }
        const end = (field === '321' ? present : bounded)
          ? invalid && field === '321'
            ? '202609181200'
            : '202609191200'
          : ''
        const value = field === '323' && present ? (invalid ? 'B73' : 'B72') : ''
        const rawSegments =
          code === 'Z13'
            ? reportingSegments(tx, end, value).map((s) => (newer ? s.replace('E2SE6A', 'E2SE7A') : s))
            : [
                'LIN+1++A:::9',
                ...(end ? ['DTM+91:' + end + ':203'] : []),
                'CCI++Z13',
                'CAV+' + tx,
                ...(value ? ['CCI++Z24', 'CAV+' + value] : []),
                'RFF+LI:CASE',
                'NAD+UD+ID::89',
              ]
        return result(
          { rawSegments },
          evaluateProdatReportingPermission({
            code,
            rawSegments,
            direction: 'outbound',
            facts: { reportingPermission: selection },
          }).issues,
        )
      }
      const full = check(true)
      const absent = check(false)
      const off = check(false, false)
      // The market profile and the policy under test can face different directions.
      // F231 and F232 use the direction-independent wire validator.
      const direction = ['231', '232'].includes(field) ? 'wire' : ['242', '254'].includes(field) ? 'inbound' : 'outbound'
      Object.assign(task.meta, { edition, variant, role, profileDirection, direction, tx, full, absent, off })
      expect(full).toEqual({ present: true, errors: [] })
      expect(absent.present).toBe(false)
      const missing: Record<string, string> = {
        210: 'PRODAT_DATE_EVENT_REQUIRED',
        211: 'PRODAT_DATE_EVENT_REQUIRED',
        231: 'FIELD_MATRIX_REQUIRED_FIELD_MISSING',
        232: 'FIELD_MATRIX_REQUIRED_FIELD_MISSING',
        242: 'PRODAT_METER_CHANGE_REQUIRED',
        254: 'PRODAT_METER_CHANGE_REQUIRED',
        310: 'PRODAT_DEATH_STATUS_REQUIRED',
        321: 'PRODAT_REPORTING_REQUIRED',
        323: 'PRODAT_REPORTING_REQUIRED',
      }
      expect(absent.errors).toContain(missing[field])
      expect(off).toEqual({
        present: false,
        errors: variant === 'Z14VH' && field === '321' ? ['PRODAT_REPORTING_UNDETERMINED'] : [],
      })
      const negative = check(!['231', '232', '254'].includes(field), true, true)
      Object.assign(task.meta, { negative })
      const negativeCode: Record<string, string> = {
        210: code === 'Z09' ? 'PRODAT_DATE_EVENT_XOR' : 'PRODAT_DATE_EVENT_ROUTE_MISMATCH',
        211: 'PRODAT_DATE_EVENT_XOR',
        231: missing[field],
        232: missing[field],
        242: 'PRODAT_METER_CHANGE_FIELD_INVALID',
        254: missing[field],
        310: 'PRODAT_DEATH_STATUS_VALUE_INVALID',
        321: 'PRODAT_REPORTING_VALUE_MISMATCH',
        323: 'PRODAT_REPORTING_VALUE_MISMATCH',
      }
      expect(negative.errors).toContain(negativeCode[field])
      if (field === '254') expect(negative.errors).toEqual(['PRODAT_METER_CHANGE_REQUIRED'])
      if (code === 'Z14' && field === '323')
        expect(check(true, true, false, true).errors).toContain('PRODAT_REPORTING_REQUEST_MISMATCH')
    })
  }
