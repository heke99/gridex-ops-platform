import { it, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: vi.fn(() => { throw new Error('NO_DB') }), from: vi.fn(() => { throw new Error('NO_DB') }) } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
function show(label: string, m: any) {
  try {
    const d: any = resolveCanonicalRuntimeDecision(m)
    const ap = d.responsePlan.find((p: any) => p.family === 'APERAK')
    out.push(`## ${label}: app=${d.applicationDecision} aperak=${ap ? ap.outcome : '-'} errs=${JSON.stringify((ap?.applicationErrors ?? []).map((e: any) => e.ercCode + '/' + e.fieldCode))}`)
  } catch (e: any) { out.push(`## ${label}: THROW ${String(e?.message ?? e).slice(0, 150)}`) }
}
function patch(raw: string, q: string, cav: string) {
  const re = new RegExp("CCI\\+\\+" + q + "'CAV\\+[^']*'")
  if (!re.test(raw)) throw Error('nopair ' + q)
  return raw.replace(re, `CCI++${q}'CAV+${cav}'`)
}
const out: string[] = []
it('slutgranskning', () => {
  const b: any = structuralOwnerSource('Z06', 'E64')
  const r: string = b.raw_payload
  out.push('BASE-CCI', (r.match(/CCI\+\+Z1[45]'CAV\+[^']*'|CCI\+\+Z04'CAV\+[^']*'/g) || []).join(' '))
  show('Z06F bas', b)
  show('Z06F 254 i fel position (:::Z32)', { ...b, raw_payload: patch(r, 'Z15', ':::Z32') })
  show('Z06F 217 i fel position (:::Z04)', { ...b, raw_payload: patch(r, 'Z04', ':::Z04') })
  show('Z06F 254=Z99', { ...b, raw_payload: patch(r, 'Z15', 'Z99') })
  show('Z06F 217=Z02 (giltig kod)', { ...b, raw_payload: patch(r, 'Z04', 'Z02') })
  show('Z06F 205 år 2099', { ...b, raw_payload: r.replace(/DTM\+137:\d{4}/, 'DTM+137:2099') })
  show('Z06F utan 313', { ...b, raw_payload: r.replace(/(BGM\+Z06\+[^+']*\+9)\+AB/, '$1') })
  require('node:fs').writeFileSync('<JMF>/slut/prov/ut.txt', out.join('\n'))
})
