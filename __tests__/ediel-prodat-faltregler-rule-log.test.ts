// ediel-rule: PRODAT-MOTT-227-KUNDID, PRODAT-MOTT-205-FRAMTID
// Registrets PRODAT-fältregler i läget logg mäts i mottagningen och sparas per bolag.
import { describe, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { recordCanonicalProdatRuleLog, type EdielRuleLogWriter } from '@/lib/ediel/measurement/loggMatning'
import { periodAt } from '@/lib/ediel/rules/registry'
import { raw, type Parts } from './fixtures/prodat-register'
import { head, own, source } from './fixtures/prodat-identity'

const company = '00000000-0000-4000-8000-0000000000c2'
const ud = (id: readonly string[]): Parts => ['NAD', 'UD', id, '', 'Synthetic', 'Street', 'City', '', '12345', 'SE']
const z05l = (id: readonly string[]) => ({ ...source(raw([...head(), ...own('1', '735123456789012345', 'CASE').map((p) => (p[0] === 'NAD' ? ud(id) : p))], 'Z05'), 'Z05'), company_id: company })
const bad = ['19900101', 'SE2', '260'], good = ['001', '', '89']

describe('registrets fältregler i mottagningen (läge logg)', () => {
  it('bedömda logg-regler och underkända utfall följer beslutet, utan regler i läget aktiv', () => {
    const message = z05l(bad)
    const d = resolveCanonicalRuntimeDecision(message)
    expect(d.prodatRegelMatning?.underkanda).toContainEqual({ ruleId: 'PRODAT-MOTT-227-KUNDID', vidFel: 'ERC 42' })
    expect(d.prodatRegelMatning?.bedomda).toEqual(expect.arrayContaining(['PRODAT-MOTT-227-KUNDID', 'PRODAT-MOTT-205-FRAMTID']))
    for (const id of [...d.prodatRegelMatning!.bedomda, ...d.prodatRegelMatning!.underkanda.map((u) => u.ruleId)])
      expect(periodAt(id, message.message_received_at!).lage).toBe('logg')
  })
  it('kvittensen och besluten är oförändrade av ett underkänt logg-utfall', () => {
    const a = resolveCanonicalRuntimeDecision(z05l(bad)), b = resolveCanonicalRuntimeDecision(z05l(good))
    expect(b.prodatRegelMatning?.underkanda.some((u) => u.ruleId === 'PRODAT-MOTT-227-KUNDID')).toBe(false)
    // Kvittensen ekar kundnumret i referenserna; allt annat ska vara identiskt.
    const plan = (d: typeof a) => JSON.parse(JSON.stringify(d.responsePlan).replaceAll('19900101', '001'))
    expect(plan(a)).toEqual(plan(b))
    expect([a.applicationDecision, a.functionalDecision]).toEqual([b.applicationDecision, b.functionalDecision])
    expect(a.prodatProcessingDisposition).toEqual(b.prodatProcessingDisposition)
  })
  it('utfallet sparas i meddelandets bolag', async () => {
    const message = z05l(bad)
    const write = vi.fn<EdielRuleLogWriter>(async () => ({ error: null }))
    await expect(recordCanonicalProdatRuleLog(message, resolveCanonicalRuntimeDecision(message), write)).resolves.toMatchObject({ status: 'recorded' })
    expect(write.mock.calls[0][0]).toBe(company)
    expect(write.mock.calls[0][1]).toContainEqual(expect.objectContaining({ rule_id: 'PRODAT-MOTT-227-KUNDID', outcome: 'would_reject', error_code: 'ERC 42' }))
    expect(write.mock.calls[0][1]).toContainEqual(expect.objectContaining({ rule_id: 'PRODAT-MOTT-205-FRAMTID', outcome: 'passed' }))
  })
})

describe('mätningen ingår inte i beslutets serialisering', () => {
  it('beslutets JSON saknar prodatRegelMatning', () => {
    const d = resolveCanonicalRuntimeDecision(z05l(bad))
    expect(d.prodatRegelMatning).toBeDefined()
    expect(Object.keys(d)).not.toContain('prodatRegelMatning')
    expect(JSON.stringify(d)).not.toContain('prodatRegelMatning')
  })
})
