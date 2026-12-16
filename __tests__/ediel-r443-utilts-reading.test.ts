import { expect, it, vi } from 'vitest'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

// U25 pp.36–38,59–60,95–99,127–128. D43, D47 and D48. Physical fields only.
// Billing, bilateral authority and comparison to trusted register inventory are separate.
const at = '2026-10-21T11:00:00Z'
const tx = 'GRIDEX2607E66001'
const base = observationHandoffMessage('2026-10-21').raw_payload!
const future = 'DTM+597:202612010000:203'
function body(detail: string, power = false) {
  const wire = recountEdifactUnt(
    base.slice(0, base.indexOf('SEQ++1')) + detail + "'" + base.slice(base.indexOf('UNT+')),
  )
  return power ? wire.replace('8716867000030', '8716867000016').replace('++KWH', '++KWT') : wire
}
function run(rawPayload: string, code = 'E66') {
  return utiltsRegisterKontroll({ at, mottagenAt: at, rawPayload, messageCode: code })
}
for (const [field, qual] of [
  ['530a', '220'],
  ['530b', '42'],
] as const) {
  it('binds ' + field + ' only to its own QTY, date format and unique timezone', () => {
    const logged = (raw: string) => run(raw).loggade.filter((x) => x.falt === field)
    const wire = (child: string) => body("SEQ++1'QTY+" + qual + ":5'" + child, qual === '42')
    const midday = wire('DTM+597:202610211200:203')
    const first = midday.slice(midday.indexOf('UNH+'), midday.indexOf('UNZ+'))
    const utc = first.replace(tx, 'UTC').replace('0200:406', '0000:406')
      .replace('UNH+1+', 'UNH+2+').replace(/UNT\+(\d+)\+1'/, "UNT+$1+2'")
    for (const pair of [first + utc, utc + first]) {
      expect(logged(pair).map(row => row.transaktion)).toEqual(['UTC'])
    }
    const positive = wire(future)
    const second = positive.slice(positive.indexOf("UNH+"), positive.indexOf("UNZ+")).replace(tx, "SECOND").replace("0200:406", "0100:406")
    const combined = positive.replace("UNZ+1", second + "UNZ+2")
    expect(logged(combined).map(x => x.transaktion)).toEqual([tx, "SECOND"])
    expect(logged(combined.replace("SEQ++1", "DTM+735:?+0100:406'SEQ++1")).map(x => x.transaktion)).toEqual(["SECOND"])
    expect(logged(wire("DTM+597:202607010000:203"))).toEqual([])
    expect(logged(wire("DTM+597:202607010000:203'" + future))).toHaveLength(1)
    expect(logged(positive)).toEqual([expect.objectContaining({ transaktion: tx })])
    for (const malformed of [
      wire("PRI+CAL:1'" + future),
      wire("MOA+9:10'" + future),
      wire("SEQ++2'" + future),
      wire("QTY+136:2'" + future),
      wire('DTM+597:202611010000202612010000:719'),
      wire(future + ':1'),
      wire("DTM+597:202702300000:203"),
      wire("DTM+597:999912312359:203").replace("?+0200:406", "-0100:406"),

      positive.replace("DTM+735:?+0200:406'", "DTM+735:?+0100:406'DTM+735:?+0200:406'"),
      positive.replace('0200:406', '0200:203'),
    ]) {
      expect(logged(malformed), malformed).toEqual([])
    }
  })
}
