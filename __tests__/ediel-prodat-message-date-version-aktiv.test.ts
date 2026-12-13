// Strikt avvisning av föregående PRODAT-version sker först när PRODAT-VERSION-MOTTAG är aktiv.
// Registerfixture: samma perioder med lage 'aktiv' (regeln i registret ändras inte).
import {expect,it,vi} from 'vitest'

vi.mock('@/lib/ediel/rules/registry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ediel/rules/registry')>()
  const id = 'PRODAT-VERSION-MOTTAG'
  const original = (actual.getRule as (i: string) => { perioder: readonly Record<string, unknown>[] })(id)
  const aktiv = { ...original, perioder: original.perioder.map((p) => ({ ...p, lage: 'aktiv' })) }
  const getRule = ((rid: string) => rid === id ? aktiv : (actual.getRule as (i: string) => unknown)(rid)) as typeof actual.getRule
  const periodAt = ((rid: string, at: Parameters<typeof actual.periodAt>[1]) => {
    const p = actual.periodAt(rid, at)
    return rid === id ? aktiv.perioder[original.perioder.indexOf(p as never)] : p
  }) as typeof actual.periodAt
  return { ...actual, getRule, periodAt }
})

import {prodatInboundUnhAccepted} from '@/lib/ediel/rulebook/versionSelector'

it('aktiv period: E2SE6A accepted in the window but rejected from 2027-04-15',()=>{
 const ok=(v:string,d:string)=>prodatInboundUnhAccepted(['PRODAT','D','97A','UN',v],d)
 expect([ok('E2SE6A','2027-04-14'),ok('E2SE7A','2027-04-14')]).toEqual([true,true])
 expect([ok('E2SE6A','2027-04-15'),ok('E2SE7A','2027-04-15')]).toEqual([false,true])
 expect(ok('E2SE7A','2027-03-31')).toBe(false)
})
