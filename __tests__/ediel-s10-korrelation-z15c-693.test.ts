// ediel-defect: V2-KORRELATION, G2-D-Z15C-693, G-Z13-TREVECKOR
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assessPriorPermissionFlow } from '@/lib/ediel/prodat/prodatPriorPermissionFlow'
import { priorPermissionRegelMatning } from '@/lib/ediel/prodat/priorPermissionRegelMatning'
import { periodAt } from '@/lib/ediel/rules/registry'
import { msg, prior, scopeRecords } from './fixtures/prodat-prior-flow'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
beforeEach(() => { io.from.mockImplementation(() => { throw new Error('NO_LIVE_DATABASE') }) })

const at = '2026-09-20T00:00:00Z'
const original = () => ({ ...msg('Z15'), id: prior().id, created_at: '2026-09-19T00:00:00Z', message_received_at: '2026-09-19T00:00:00Z' })
const med693 = (raw: string, v: string) => raw.replace('693:202609171200', `693:${v}`)

describe('V2-KORRELATION: fel koppling mot eget original mäts som 42/226 (läge logg)', () => {
  it('korrelerat objekt ger inget utfall', () => {
    const message = msg('Z15', 'Z24'), ending = original()
    expect(priorPermissionRegelMatning(assessPriorPermissionFlow(message, scopeRecords(), [ending]), [ending], at)).toEqual([])
  })
  it('fel LI eller saknat original mäts med regelns 42', () => {
    const message = msg('Z15', 'Z24'), ending = original()
    ending.raw_payload = ending.raw_payload!.replace('LI:CASE-ALPHA', 'LI:OTHER')
    const context = assessPriorPermissionFlow(message, scopeRecords(), [ending])
    expect(priorPermissionRegelMatning(context, [ending], at)).toEqual([expect.objectContaining({ ruleId: 'PRODAT-MOTT-KORRELATION-ORIGINAL', falt: '226', vidFel: 'ERC 42', varde: 'CASE-ALPHA' })])
    expect(periodAt('PRODAT-MOTT-KORRELATION-ORIGINAL', at).lage).toBe('logg')
  })
})

describe('G2-D-Z15C-693: DTM+693 mot det annullerade Z15 (läge logg)', () => {
  it('samma eller saknad tidsstämpel ger inget utfall', () => {
    const ending = original()
    ending.raw_payload = med693(ending.raw_payload!, '202609010000')
    const lika = { ...msg('Z15', 'Z24') }
    lika.raw_payload = med693(lika.raw_payload!, '202609010000')
    expect(priorPermissionRegelMatning(assessPriorPermissionFlow(lika, scopeRecords(), [ending]), [ending], at)).toEqual([])
    const utan = { ...msg('Z15', 'Z24') }
    utan.raw_payload = utan.raw_payload!.replace('693:202609171200', '')
    expect(priorPermissionRegelMatning(assessPriorPermissionFlow(utan, scopeRecords(), [ending]), [ending], at)).toEqual([])
  })
  it('avvikande tidsstämpel mäts utan avvisning', () => {
    const ending = original()
    ending.raw_payload = med693(ending.raw_payload!, '202609010000')
    const annan = { ...msg('Z15', 'Z24') }
    annan.raw_payload = med693(annan.raw_payload!, '202609020000')
    const context = assessPriorPermissionFlow(annan, scopeRecords(), [ending])
    expect(context.kind).toBe('correlated')
    expect(priorPermissionRegelMatning(context, [ending], at)).toEqual([expect.objectContaining({ ruleId: 'PRODAT-MOTT-Z15C-693-ORIGINAL', vidFel: 'IGNORE', varde: '202609020000:202609010000' })])
  })
})

describe('G-Z13-TREVECKOR: 326 i Z14 mot Z13:s sändtid plus tre veckor (läge logg)', () => {
  it('godkännande inom tre veckor ger inget utfall', () => {
    const z14 = msg('Z14', 'S17')
    const context = assessPriorPermissionFlow(z14, scopeRecords(), [prior()])
    expect(context.kind).toBe('correlated')
    expect(priorPermissionRegelMatning(context, [prior()], at)).toEqual([])
  })
  it('godkännande efter tre veckor mäts utan avvisning', () => {
    const z14 = msg('Z14', 'S17')
    z14.raw_payload = z14.raw_payload!.replace('693:202609171200', '693:202610110000')
    const context = assessPriorPermissionFlow(z14, scopeRecords(), [prior()])
    expect(priorPermissionRegelMatning(context, [prior()], at)).toEqual([expect.objectContaining({ ruleId: 'Z14-326-TREVECKOR', falt: '326', vidFel: 'IGNORE' })])
    expect(periodAt('Z14-326-TREVECKOR', at).lage).toBe('logg')
  })
})
