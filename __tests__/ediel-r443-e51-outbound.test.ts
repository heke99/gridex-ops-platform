import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { assertRegistryRulebookAllowsSend, assertRulebookAllowsSend } from '@/lib/ediel/rulebook/sendGuards'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'

vi.mock('@/lib/supabase/service', async () => {
  const { createUtiltsFinalValidationIo } = await import('./helpers/utiltsFinalValidationFixture')
  return { supabaseService: { rpc: createUtiltsFinalValidationIo() } }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-21T11:00:00Z'))
})
afterEach(() => { vi.useRealTimers() })

const base = energyHandoffMessage('2026-10-21', 'tenant-a', 'test', 'outbound')
const wire = base.raw_payload!.replace(/[\r\n]/g, '')
const ide = wire.slice(wire.indexOf('IDE+24'), wire.indexOf('UNT+'))
const ddk = "NAD+DDK+77777:SVK:260'"
const ddq = "NAD+DDQ+21660:SVK:260'"
// A17 rows 112–114, 123–126. Product names are catalogue keys only.
const products = {
  U1011Q: 'Z02:PC:SVK:260+V70:PT:SVK:260+X03:OT:SVK:260',
  U108Q: 'Z01:PC:SVK:260+Z60:PT:SVK:260+Z14:OT:SVK:260',
  UT304Q: 'Z01:PC:SVK:260+U65:PT:SVK:260+X28:OT:SVK:260',
  UT305Q: 'Z04:PC:SVK:260+U65:PT:SVK:260+X28:OT:SVK:260',
}
function series(product: keyof typeof products | null, party = '') {
  const pia = product ? 'PIA+1+' + products[product] + "+Z54:LOD:SVK:260+Z04:BAP:SVK:260'" : ''
  return ide.replace('LIN+', party + 'LIN+').replace('DTM+324', pia + 'DTM+324')
}
function payload(...seriesList: string[]) {
  return recountEdifactUnt(wire.replace(ide, seriesList.map((s, i) => s.replace('GRIDEX2607E66001', 'GRIDEX2607E6600' + (i + 1))).join('')))
}
function preflight(rawPayload: string, mode: 'send' | 'parse') {
  return preflightEdielPayload({ rawPayload, messageStandard: 'edifact', mode })
}
async function held(raw_payload: string) {
  const row = { ...base, raw_payload }
  expect.soft(() => assertRulebookAllowsSend(row)).toThrow(/E51/)
  await expect.soft(assertRegistryRulebookAllowsSend(row)).rejects.toThrow(/E51/)
  const result = preflight(raw_payload, 'send')
  expect.soft(result.blocking).toBe(true)
  expect.soft(result.issues).toContainEqual(expect.objectContaining({
    code: 'UTILTS_OUTBOUND_E66_PRODUCT_INVALID', severity: 'error', description: expect.stringContaining('E51'),
  }))
  expect(preflight(raw_payload, 'parse').issues.filter(issue => issue.description.includes('E51'))).toEqual([])
}

for (const product of ['U108Q', 'UT304Q', 'UT305Q'] as const) {
  for (const party of product === 'U108Q' ? ['', ddk] : ['', ddk, ddq, ddk + ddq]) {
    it('E51 holds ' + product + ' with ' + (party || 'no SG5 party'), () => held(payload(series(product, party))))
  }
}
it.each([ddk, ddq])('E51 holds SG5 %s without PIA', party => held(payload(series(null, party))))
it('E51 checks a later IDE independently of the first product', () =>
  held(payload(series('U1011Q'), series('UT305Q', ddq))))
it.each([series(null), series('U1011Q')])('E51 leaves the SG2 DDQ role alone %#', async transaction => {
  const raw_payload = payload(transaction)
  expect(raw_payload).toContain("NAD+DDQ'IDE+24")
  const row = { ...base, raw_payload }
  // The separate canonical and unused-field checks may still stop a synthetic row.
  for (const guard of [assertRulebookAllowsSend, assertRegistryRulebookAllowsSend]) {
    try {
      await guard(row)
    } catch (error) {
      expect(String(error)).toMatch(/Rulebook blockerar skick: (CANONICAL_|UTILTS_FIELD)/)
      expect(String(error)).not.toContain('E51')
    }
  }
  expect(preflight(raw_payload, 'send').issues.filter(issue => issue.description.includes('E51'))).toEqual([])
})

it.each(['una', 'unb'])('E51 follows the tokenizer for a lower-case %s tag', tag => {
  const raw = payload(series('UT304Q'))
  return held(tag === 'una' ? raw.replace(/^UNA/, 'una') : raw.slice(9).replace(/^UNB/, 'unb'))
})
