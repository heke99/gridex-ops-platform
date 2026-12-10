// ediel-defect: 27A-GLOBAL
// ediel-rule: PRODAT-MOTT-Z06-217-KOD
//
// Reservplanen för 27.A (rättningsplanen steg 7): en felaktig 27.A-regel sätts i läget logg via
// utgåvan, och meddelandet hålls med larm. Prövas med PRODAT-MOTT-Z06-217-KOD (aktiv från
// 2027-04-01, FK-P27-PF-Z06F-217): i den gällande utgåvan ger fel 217 i Z06F ERC 42/A904 217;
// i en reservutgåva där 27.A-perioden har läget logg och `reserv: 'hall'` skapas ingen negativ
// APERAK, meddelandet går till intern granskning och larmet rule_reserve_hold går till bolaget.
// Syntetiska meddelanden.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Regel } from '@/lib/ediel/rules/defineRule'

const io = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: () => { throw new Error('unexpected database access') } } }))
const REGEL = 'PRODAT-MOTT-Z06-217-KOD'
/** Reservutgåvan: samma regel, med 27.A-perioden i läget logg och reservplanens parameter. */
function reservutgava() {
  vi.doMock('@/lib/ediel/rules/index.generated', async (importOriginal) => {
    const original = await importOriginal<typeof import('@/lib/ediel/rules/index.generated')>()
    const ALL_RULES = original.ALL_RULES.map((rule) => {
      if (rule.id !== REGEL) return rule
      const regel = rule as Regel
      return { ...regel, perioder: regel.perioder.map((p) => (p.giltigFran === '2027-04-01' ? { ...p, lage: 'logg' as const, params: { ...p.params, reserv: 'hall' } } : p)) }
    })
    return { ...original, ALL_RULES }
  })
}

import { raw, line, characteristic, type Parts } from './fixtures/prodat-register'
import { head } from './fixtures/prodat-identity'

const AT = '2027-04-02T12:00:00Z'
const POINT = '735123456789012345'
const z06 = (c217: string): Parts[] => [
  ...head(),
  line('1', POINT, undefined, '9'), ['DTM', ['157', '202704010000', '203']], ['DTM', ['354', '15', '806']],
  ...characteristic('Z13', 'E64'), ...characteristic('Z04', c217), ...characteristic('Z12', 'D', 3),
  ...characteristic('Z15', 'Z32'), ['CCI', '', 'Z14'], ['CAV', ['', '', '', 'L641Q']],
  ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']],
  ['NAD', 'IT', [POINT, '', '9'], '', '', 'Street', 'City', '', '12345', 'SE'],
  ['NAD', 'Z02', ['54321', '160', 'SVK'], '', '', '', '', '', '', 'SE'],
]
const wire = (c217: string) => raw(z06(c217), 'Z06').replace('E2SE6A', 'E2SE7A')

async function utgava(reserv: boolean) {
  vi.resetModules()
  if (reserv) reservutgava()
  else vi.doUnmock('@/lib/ediel/rules/index.generated')
  const { evaluateProdatFaltregler } = await import('@/lib/ediel/prodat/mottagning/registerregler')
  const { tokenizeEdifact } = await import('@/lib/ediel/core/edifactTokenizer')
  const { projectProdatDiagnostics } = await import('@/lib/ediel/prodat/prodatDiagnosticProjection')
  const { validateRulebookMessage } = await import('@/lib/ediel/rulebook/validator')
  const { raiseRuleReserveHoldAlarm } = await import('@/lib/ediel/ruleReserveHoldAlarm')
  const { periodAt } = await import('@/lib/ediel/rules/registry')
  const regler = (c217: string) => {
    const t = tokenizeEdifact(wire(c217))
    return evaluateProdatFaltregler({ code: 'Z06', subtype: 'F', rawSegments: t.segments.map((s) => s.raw), una: t.una, at: AT })
  }
  const validera = (c217: string) => validateRulebookMessage({ family: 'PRODAT', direction: 'inbound', rawPayload: wire(c217), mode: 'parse', admissionAt: AT })
  return { regler, validera, projectProdatDiagnostics, raiseRuleReserveHoldAlarm, period: periodAt(REGEL, AT) }
}

beforeEach(() => {
  io.rpc.mockReset()
  io.rpc.mockResolvedValue({ data: null, error: null })
})

describe('27A-GLOBAL: reservplan för en felaktig 27.A-regel', { timeout: 60_000 }, () => {
  it('gällande utgåva: 27.A-perioden är aktiv och fel 217 ger ERC 42 med A904 217', async () => {
    const u = await utgava(false)
    expect(u.period).toMatchObject({ giltigFran: '2027-04-01', lage: 'aktiv' })
    const r = u.regler('ZZ')
    expect(r.issues.map((i) => i.code)).toContain('EDIEL_RULE_FIELD_INVALID')
    expect(r.hallna).toEqual([])
    expect(u.projectProdatDiagnostics(r.issues).applicationErrors).toContainEqual(expect.objectContaining({ ercCode: '42', fieldCode: '217' }))
  })

  it('reservutgåvan: läget logg, ingen negativ APERAK, meddelandet hålls för intern granskning', async () => {
    const u = await utgava(true)
    expect(u.period).toMatchObject({ giltigFran: '2027-04-01', lage: 'logg', params: { reserv: 'hall' } })
    const r = u.regler('ZZ')
    expect(r.issues.map((i) => i.code)).not.toContain('EDIEL_RULE_FIELD_INVALID')
    expect(r.hallna.map((post) => post.ruleId)).toEqual([REGEL])
    expect(r.issues).toContainEqual(expect.objectContaining({ code: 'EDIEL_RULE_RESERVE_HOLD', blocking: true, fieldPath: REGEL }))
    const projected = u.projectProdatDiagnostics(r.issues)
    expect(projected.applicationErrors).toEqual([])
    expect(projected.disposition).toMatchObject({ kind: 'internal_review', reasons: [expect.objectContaining({ code: 'EDIEL_RULE_RESERVE_HOLD' })] })
    const validering = u.validera('ZZ')
    expect(validering.blocking).toBe(true)
    expect(u.projectProdatDiagnostics(validering.issues).applicationErrors.filter((e) => e.fieldCode === '217')).toEqual([])
  })

  it('reservutgåvan håller inte ett korrekt meddelande', async () => {
    const u = await utgava(true)
    const r = u.regler('Z04')
    expect(r.hallna).toEqual([])
    expect(r.issues.map((i) => i.code)).not.toContain('EDIEL_RULE_RESERVE_HOLD')
  })

  it('hållningen ger larmet rule_reserve_hold till bolaget; ett misslyckat larm släpper inte meddelandet', async () => {
    const u = await utgava(true)
    const issues = u.regler('ZZ').issues
    for (const companyId of ['00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-000000000a03']) {
      await expect(u.raiseRuleReserveHoldAlarm({ companyId, environment: 'production', messageId: 'M1', issues, now: new Date(AT) })).resolves.toBe(true)
      expect(io.rpc).toHaveBeenLastCalledWith('gridex_raise_ediel_drift_alarm_v1', expect.objectContaining({
        p_company_id: companyId, p_environment: 'production', p_alarm_kind: 'rule_reserve_hold', p_alarm_key: `rules:${REGEL}`, p_severity: 'critical',
        p_details: expect.objectContaining({ messageId: 'M1', ruleIds: [REGEL] }),
      }))
    }
    io.rpc.mockResolvedValueOnce({ data: null, error: { message: 'nere' } })
    await expect(u.raiseRuleReserveHoldAlarm({ companyId: 'c', environment: 'test', issues })).resolves.toBe(false)
    await expect(u.raiseRuleReserveHoldAlarm({ companyId: 'c', environment: 'test', issues: [] })).resolves.toBe(false)
  })
})
