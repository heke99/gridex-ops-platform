// masterplan: GOV-01, AT-GOV-01
// ediel-rule: Z02-SVAR-FRIST, Z14-SVAR-FRIST, Z06F-MATMETOD-FRIST, Z10M-FRIST, Z03L-SANDFONSTER, Z03LK-SANDFONSTER, Z03C-SANDFONSTER-L, Z03C-SANDFONSTER-LK, Z13V-STARTFONSTER, Z13VH-PERIODFONSTER
// Frister och sändfönster läses ur Ediel-regelregistret (lib/ediel/rules/frist). Värdena
// här är karakteriseringen av den borttagna lib/ediel/rulebook/deadlinePolicy.ts: samma
// fönster och längder före och efter flytten, nu med regelns id och utgåva som källa.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  canonicalDeadlineForAction,
  canonicalDeadlineForMessage,
  canonicalSupplierSwitchSendPolicyProjection,
  canonicalZ01BusinessResponseDeadlineMinutesProjection,
} from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { editionHash, evaluateRule, getRule, param, resolveRuleAlias, ruleOrigin } from '@/lib/ediel/rules/registry'

const now = new Date('2026-08-28T10:00:00Z')

describe('frister ur regelregistret (tidigare deadlinePolicy.ts)', () => {
  it('deadlinePolicy.ts har ingen egen frist kvar och fristerna är handskrivna registerregler', () => {
    // Filen är en tunn adapter så länge fasadens blob är fastlåst i DB01:s native-kvitto.
    const adapter = fs.readFileSync(path.join(process.cwd(), 'lib/ediel/rulebook/deadlinePolicy.ts'), 'utf8')
    expect(adapter).not.toMatch(/CANONICAL_EDIEL_DEADLINE_RULES|within_after|calendar_months|\b(?:14|21|30|40)\b/)
    expect(() => canonicalDeadlineForMessage({ family: 'PRODAT', code: 'Z03', subtype: 'L' })).toThrow('ediel_deadline_catalog_replaced_by_rule_registry')
    expect(canonicalZ01BusinessResponseDeadlineMinutesProjection()).toBe(30)
    for (const id of ['Z02-SVAR-FRIST', 'Z14-SVAR-FRIST', 'Z06F-MATMETOD-FRIST', 'Z10M-FRIST', 'Z03L-SANDFONSTER', 'Z03LK-SANDFONSTER',
      'Z03C-SANDFONSTER-L', 'Z03C-SANDFONSTER-LK', 'Z13V-STARTFONSTER', 'Z13VH-PERIODFONSTER']) {
      expect(ruleOrigin(id)).toBe('handskriven')
      expect(getRule(id).kategori).toBe('frist')
    }
  })

  it('svarsfristerna har samma längd som katalogen hade', () => {
    const at = '2026-12-10T12:00:00Z'
    expect([param('Z02-SVAR-FRIST', 'langd', at), param('Z02-SVAR-FRIST', 'enhet', at)]).toEqual([30, 'minuter'])
    expect([param('Z14-SVAR-FRIST', 'langd', at), param('Z14-SVAR-FRIST', 'enhet', at)]).toEqual([21, 'kalenderdagar'])
    expect([param('Z06F-MATMETOD-FRIST', 'langd', at), param('Z06F-MATMETOD-FRIST', 'enhet', at)]).toEqual([40, 'kalenderdagar'])
    expect([param('Z10M-FRIST', 'langd', at), param('Z10M-FRIST', 'enhet', at)]).toEqual([10, 'arbetsdagar'])
  })

  it('Z02-fristen utvärderas från Z01:s sändtid: 30 minuter, löpande tid', () => {
    const at = '2026-12-10T09:00:00Z'
    expect(evaluateRule('Z02-SVAR-FRIST', { utlosandeVariant: 'Z01L', z02MottagenAt: '2026-12-10T09:30:00Z' }, at).utfall).toEqual({ status: 'pass', detalj: { fristTill: '2026-12-10T09:30:00.000Z' } })
    expect(evaluateRule('Z02-SVAR-FRIST', { utlosandeVariant: 'Z01LK', z02MottagenAt: '2026-12-10T09:30:01Z' }, at).utfall.status).toBe('fail')
    expect(evaluateRule('Z02-SVAR-FRIST', { utlosandeVariant: 'Z03L', z02MottagenAt: null }, at).utfall.status).toBe('not_applicable')
  })

  it('Z03-varianterna har var sitt fönster i stället för att L-fristen används för inflytt och återtag', () => {
    expect(canonicalSupplierSwitchSendPolicyProjection({ subtype: 'L' })).toMatchObject({
      subtype: 'L', maxAdvanceMonths: 14, minimumLeadCalendarDays: 14, latestRelativeToStartDays: -14,
      rule: { ruleId: 'Z03L-SANDFONSTER', editionHash: editionHash(), matrisId: ['V28-FRIST-06'] },
    })
    expect(canonicalSupplierSwitchSendPolicyProjection({ subtype: 'LK' })).toMatchObject({
      subtype: 'LK', maxAdvanceMonths: 14, minimumLeadCalendarDays: 0, latestRelativeToStartDays: 0, rule: { ruleId: 'Z03LK-SANDFONSTER' },
    })
    expect(canonicalSupplierSwitchSendPolicyProjection({ subtype: 'C', cancellationOfSubtype: 'L' })).toMatchObject({
      subtype: 'C', maxAdvanceMonths: null, minimumLeadCalendarDays: 4, latestRelativeToStartDays: -4, rule: { ruleId: 'Z03C-SANDFONSTER-L' },
    })
    expect(canonicalSupplierSwitchSendPolicyProjection({ subtype: 'C', cancellationOfSubtype: 'LK' })).toMatchObject({
      subtype: 'C', maxAdvanceMonths: null, minimumLeadCalendarDays: 0, latestRelativeToStartDays: 0, rule: { ruleId: 'Z03C-SANDFONSTER-LK' },
    })
    expect(() => canonicalSupplierSwitchSendPolicyProjection({ subtype: 'C' })).toThrow('canonical_supplier_switch_cancellation_context_required')
  })

  it('Z03L: 14 dagar till 14 månader från sändningsdagen, deterministiskt', () => {
    const z03l = (requestedDate: string) => canonicalDeadlineForAction({ actionType: 'start_supplier_switch', requestedDate, now })
    expect(z03l('2026-09-10')).toMatchObject({ ok: false, earliestAllowedDate: '2026-09-11', latestAllowedDate: '2027-10-28' })
    expect(z03l('2026-09-10').issues).toEqual(['Leveransstart för Z03L måste ligga minst 14 kalenderdagar framåt (2026-09-11 eller senare).'])
    expect(z03l('2026-09-11').ok).toBe(true)
    expect(z03l('2027-10-28').ok).toBe(true)
    expect(z03l('2027-10-29').issues).toEqual(['Leveransstart för Z03L får ligga högst 14 månader framåt (2027-10-28 eller tidigare).'])
    expect(z03l('2027-10-28').rule).toMatchObject({ ruleId: 'Z03L-SANDFONSTER' })
  })

  it('Z13VH: tre år bakåt, nätavtalets start och historiskt slut', () => {
    const vh = (historicalStartDate: string, historicalEndDate: string, networkContractStartDate?: string) =>
      canonicalDeadlineForAction({ actionType: 'request_historical_metering_access', historicalStartDate, historicalEndDate, networkContractStartDate, now })
    expect(vh('2023-08-28', '2026-08-27')).toMatchObject({ ok: true, earliestAllowedDate: '2023-08-28', latestAllowedDate: '2026-08-27', rule: { ruleId: 'Z13VH-PERIODFONSTER' } })
    expect(vh('2023-08-27', '2026-08-27').ok).toBe(false)
    expect(vh('2025-02-28', '2026-08-27', '2025-03-01')).toMatchObject({ ok: false, earliestAllowedDate: '2025-03-01' })
    expect(vh('2025-03-01', '2026-08-28', '2025-03-01').issues).toEqual(['Historisk Z13VH-period måste sluta senast igår.'])
  })

  it('Z13V: start tidigast tre år bakåt och senast idag; Z18V har inget datumfönster', () => {
    const v = (requestedDate: string) => canonicalDeadlineForAction({ actionType: 'request_metering_access', requestedDate, now })
    expect(v('2026-08-28')).toMatchObject({ ok: true, earliestAllowedDate: '2023-08-28', latestAllowedDate: '2026-08-28', rule: { ruleId: 'Z13V-STARTFONSTER' } })
    expect(v('2026-08-29').issues).toEqual(['Z13V startdatum får inte ligga efter idag.'])
    expect(v('2023-08-27').issues).toEqual(['Z13V startdatum får inte ligga före 2023-08-28.'])
    expect(canonicalDeadlineForAction({ actionType: 'terminate_metering_access', now })).toMatchObject({ ok: true, rule: null })
    expect(canonicalDeadlineForAction({ actionType: 'unknown', now })).toMatchObject({ ok: false, rule: null })
  })

  it('varje frist i den borttagna katalogen finns i registret (handskriven eller genererad ur matrisen)', () => {
    // Katalogens rader (H 26B §10.2.1 och §11.3) → matrisrader i den låsta v55-exporten.
    const katalog: Record<string, string> = {
      Z02L: 'TF-02', Z03L: 'V28-FRIST-06', Z03LK: 'TF-04', Z03C: 'V22-C-09', Z04A: 'TF-06', Z04D: 'TF-07', Z04L: 'TF-08',
      Z04LK: 'TF-08', Z04C: 'TF-09', Z05L: 'TF-10', Z05LK: 'TF-11', Z05C: 'TF-12', Z06E: 'TF-13', Z06F: 'TF-15', Z06G: 'PR-08',
      Z08H: 'TF-16', Z09B: 'TF-17', Z09D: 'TF-18', Z09E: 'PR-08', Z09F: 'TF-19', Z09G: 'TF-19', Z10M: 'TF-20', Z13V: 'V30-TID-KÄLLA-01', Z13VH: 'V30-TID-KÄLLA-02',
      Z14V: 'R-Z13V-X-001', Z14VH: 'R-Z13V-X-001', Z14N: 'R-Z13V-X-001', Z15V: 'TF-23', Z15VH: 'TF-23', Z15C: 'TF-24', Z18V: 'TF-25',
    }
    for (const [variant, matrisId] of Object.entries(katalog)) {
      expect(resolveRuleAlias(`matris:${matrisId}`), `${variant} (${matrisId})`).not.toEqual([])
    }
  })

  it('registrets regler är frysta: en ändring i minnet ändrar inte fristen', () => {
    const period = getRule('Z02-SVAR-FRIST').perioder[0]
    expect(Reflect.set(period.params as object, 'langd', 1)).toBe(false)
    expect(param('Z02-SVAR-FRIST', 'langd', '2026-12-10T12:00:00Z')).toBe(30)
    expect(Reflect.set(getRule('Z03L-SANDFONSTER').perioder[0].params.fran as object, 'antal', 1)).toBe(false)
    expect(canonicalSupplierSwitchSendPolicyProjection({ subtype: 'L' }).minimumLeadCalendarDays).toBe(14)
    expect(Object.isFrozen(canonicalSupplierSwitchSendPolicyProjection({ subtype: 'L' }).rule)).toBe(true)
  })

  it('operativ kod läser inte normativa fristtabeller ur databasen', () => {
    const deadlineCalculator = fs.readFileSync(path.join(process.cwd(), 'lib/ediel/calendar/deadlineCalculator.ts'), 'utf8')
    const scheduler = fs.readFileSync(path.join(process.cwd(), 'lib/operations/supplierSwitchScheduler.ts'), 'utf8')
    const historicalAction = fs.readFileSync(path.join(process.cwd(), 'lib/operations/businessActions/requestHistoricalMeteringAccess.ts'), 'utf8')
    expect(deadlineCalculator).toContain('canonicalDeadlineForAction')
    expect(deadlineCalculator).not.toContain(".from('ediel_business_deadline_rules')")
    expect(scheduler).toContain('canonicalSupplierSwitchSendPolicyProjection')
    expect(scheduler).not.toContain(".from('market_process_policies')")
    expect(historicalAction).not.toContain('setUTCFullYear')
  })
})
