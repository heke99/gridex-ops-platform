// ediel-defect: G2-Z05H-FALTFEL
// PRODAT-MOTT-Z05H-FALTFEL (läge logg) sparas per bolag i ediel_rule_log_measurements.
import { describe, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { recordCanonicalProdatRuleLog } from '@/lib/ediel/measurement/loggMatning'
import { raw, type Parts } from './fixtures/prodat-register'
import { head, own, source } from './fixtures/prodat-identity'

const REGEL = 'PRODAT-MOTT-Z05H-FALTFEL'
const company = '00000000-0000-4000-8000-0000000000c1'
const ud = (id: readonly string[]): Parts => ['NAD', 'UD', id, '', 'Synthetic', 'Street', 'City', '', '12345', 'SE']
const z05h = (id: readonly string[], companyId: string | null = company) => {
  const body = own('1', '735123456789012345', 'CASE').map((p) => (p[0] === 'NAD' ? ud(id) : JSON.stringify(p) === JSON.stringify(['CAV', ['Z22']]) ? ['CAV', ['Z25']] as Parts : p))
  return { ...source(raw([...head(), ...body], 'Z05'), 'Z05'), company_id: companyId }
}
const bad = ['19900101', 'SE2', '260'], good = ['001', '', '89']
const z05hRows = (rows: readonly Record<string, unknown>[]) => rows.filter((r) => r.rule_id === REGEL)

describe('Z05H-fältfel sparas i mätningen (PRODAT-MOTT-Z05H-FALTFEL, läge logg)', () => {
  it('ett belagt fältfel sparas som skulle avvisa i meddelandets bolag', async () => {
    const message = z05h(bad)
    const decision = resolveCanonicalRuntimeDecision(message)
    const write = vi.fn(async (_c: string, _r: readonly Record<string, unknown>[]) => ({ error: null }))
    await expect(recordCanonicalProdatRuleLog(message, decision, write)).resolves.toMatchObject({ status: 'recorded' })
    expect(write).toHaveBeenCalledWith(company, expect.anything())
    expect(z05hRows(write.mock.calls[0][1])).toEqual([expect.objectContaining({ ediel_message_id: message.id, outcome: 'would_reject', error_code: 'ERC 42', message_code: 'Z05', counterparty: '12345' })])
  })
  it('en Z05H utan fältfel sparas som godkänd', async () => {
    const message = z05h(good)
    const write = vi.fn(async (_c: string, _r: readonly Record<string, unknown>[]) => ({ error: null }))
    await recordCanonicalProdatRuleLog(message, resolveCanonicalRuntimeDecision(message), write)
    expect(z05hRows(write.mock.calls[0][1])).toEqual([expect.objectContaining({ outcome: 'passed', error_code: '' })])
  })
  it('mätningen ändrar varken beslut eller kvittens', () => {
    const a = resolveCanonicalRuntimeDecision(z05h(bad)), b = resolveCanonicalRuntimeDecision(z05h(good))
    expect(a.applicationDecision).toBe('manual_review')
    expect(a.responsePlan).toEqual(b.responsePlan)
    expect(a.prodatProcessingDisposition).toEqual(b.prodatProcessingDisposition)
  })
  it('ett meddelande utan bolag ger ingen skrivning', async () => {
    const message = z05h(bad, null)
    const write = vi.fn(async () => ({ error: null }))
    await expect(recordCanonicalProdatRuleLog(message, resolveCanonicalRuntimeDecision(message), write)).resolves.toEqual({ status: 'skipped', rows: 0 })
    expect(write).not.toHaveBeenCalled()
  })
  it('ett fel eller undantag vid sparandet kastar aldrig', async () => {
    const message = z05h(bad)
    const decision = resolveCanonicalRuntimeDecision(message)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(recordCanonicalProdatRuleLog(message, decision, async () => ({ error: new Error('db') }))).resolves.toMatchObject({ status: 'failed' })
    await expect(recordCanonicalProdatRuleLog(message, decision, async () => { throw new Error('boom') })).resolves.toMatchObject({ status: 'failed' })
    warn.mockRestore()
  })
})
