// ediel-defect: G2-UTILTS-DOKID-UNIK
// Dokument-id (BGM/C106/1004, fält 203) i mottagen UTILTS ska vara unikt över tid för avsändarens
// UTILTS (U 25.A-5 s. 122, matris FK-U-F-050-1-07/S02). Regeln UTILTS-MOTT-203-UNIK mäts i läget logg.
import { describe, expect, it } from 'vitest'
import { forhamtaUtiltsDokumentIdHistorik, matUtiltsDokumentIdUnik, utiltsDokumentIdUnikMatning } from '@/lib/ediel/utilts/dokumentIdHistorik'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { periodAt } from '@/lib/ediel/rules/registry'
import type { EdielMessageRow } from '@/lib/ediel/types'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const at = '2026-11-02T10:00:00Z'
const s02 = (doc: string, sender = '91100', icref = 'REF1') => ["UNA:+.? '", `UNB+UNOC:3+${sender}:ZZ+21660:ZZ+261101:1000+${icref}++23-DDQ-S02-S++1'`, "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
  `BGM+S02:SVK:260+${doc}+9+AB'`, "DTM+137:202611011000:203'", "DTM+735:?+0100:406'", "MKS+23+E04::260'", `NAD+MS+${sender}:SVK:260'`, "NAD+MR+21660:SVK:260'", "NAD+DDQ'",
  "IDE+24+T1'", "LOC+172+735999260731000007::9'", "DTM+324:202611010000202711010000:719'", "DTM+354:1:802'", "MEA+AAZ++KWH'",
  ...Array.from({ length: 12 }, (_, i) => [`SEQ++${i + 1}'`, "QTY+135:100'"]).flat(), "UNT+38+1'", `UNZ+1+${icref}'`].join('\n')

const message = (id: string, raw: string) => ({
  id, company_id: COMPANY, environment: 'test', direction: 'inbound', message_family: 'UTILTS', message_code: 'S02',
  sender_ediel_id: '91100', raw_payload: raw, message_received_at: at, created_at: at, application_reference: '23-DDQ-S02-S',
}) as unknown as EdielMessageRow

/** Records every filter so the test proves the lookup is scoped to the message's own company. */
function klient(rows: { id: string; raw_payload: string }[]) {
  const filters: [string, unknown][] = []
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
    neq: (column: string, value: unknown) => { filters.push([`neq:${column}`, value]); return query },
    limit: async () => ({ data: rows.filter(row => filters.every(([c, v]) => c !== 'neq:id' || row.id !== v)), error: null }),
  }
  return { filters, from: (table: string) => { filters.push(['table', table]); return query } }
}

describe('G2-UTILTS-DOKID-UNIK: återanvänt dokument-id från samma avsändare (läge logg)', () => {
  it('ett dokument-id som avsändaren redan använt i ett annat UTILTS mäts som ERC 42/203', async () => {
    const io = klient([{ id: 'earlier', raw_payload: s02('DOC1', '91100', 'REF0').replace('QTY+135:100', 'QTY+135:200') }])
    const current = message('current', s02('DOC1'))
    await expect(forhamtaUtiltsDokumentIdHistorik(current, io as never)).resolves.toBe(1)
    expect(io.filters).toEqual(expect.arrayContaining([['table', 'ediel_messages'], ['company_id', COMPANY], ['environment', 'test'],
      ['direction', 'inbound'], ['message_family', 'UTILTS'], ['external_reference', 'DOC1'], ['neq:id', 'current']]))
    expect(utiltsDokumentIdUnikMatning(current, at)).toEqual([expect.objectContaining({ ruleId: 'UTILTS-MOTT-203-UNIK', falt: '203', vidFel: 'ERC 42', varde: 'DOC1' })])
    // The processors' entry point reads once per message and returns the logg measurement.
    const again = message('current-2', s02('DOC1'))
    const io2 = klient([{ id: 'earlier', raw_payload: s02('DOC1', '91100', 'REF0').replace('QTY+135:100', 'QTY+135:200') }])
    expect(await matUtiltsDokumentIdUnik(again, at, io2 as never)).toHaveLength(1)
    expect(await matUtiltsDokumentIdUnik(again, at, io2 as never)).toHaveLength(1)
    expect(io2.filters.filter(([c]) => c === 'table')).toHaveLength(1)
    // The runtime itself is unchanged (läge logg): no ACK effect, no measurement inside the engine.
    const runtime = runUtiltsRuntimeForMessage(current)
    expect(runtime.regelMatning?.filter(m => m.ruleId === 'UTILTS-MOTT-203-UNIK') ?? []).toEqual([])
    expect(periodAt('UTILTS-MOTT-203-UNIK', at).lage).toBe('logg')
  })

  it('samma id från en annan juridisk avsändare, en byteidentisk omsändning eller ett nytt id ger inget utfall', async () => {
    const other = message('m-other', s02('DOC2'))
    await forhamtaUtiltsDokumentIdHistorik(other, klient([{ id: 'x', raw_payload: s02('DOC2', '92200') }]) as never)
    expect(utiltsDokumentIdUnikMatning(other, at)).toEqual([])
    const resend = message('m-resend', s02('DOC3'))
    await forhamtaUtiltsDokumentIdHistorik(resend, klient([{ id: 'y', raw_payload: s02('DOC3') }]) as never)
    expect(utiltsDokumentIdUnikMatning(resend, at)).toEqual([])
    const fresh = message('m-fresh', s02('DOC4'))
    await forhamtaUtiltsDokumentIdHistorik(fresh, klient([]) as never)
    expect(utiltsDokumentIdUnikMatning(fresh, at)).toEqual([])
  })

  it('utan förhämtning eller bolag prövas regeln inte', async () => {
    expect(utiltsDokumentIdUnikMatning(message('m-none', s02('DOC5')), at)).toEqual([])
    const io = klient([])
    await expect(forhamtaUtiltsDokumentIdHistorik({ ...message('m-nocompany', s02('DOC6')), company_id: null }, io as never)).resolves.toBeNull()
    expect(io.filters).toEqual([])
  })
})

it('kräver färsk och fullständig dokumenthistorik för S02 även efter ett cachat nollresultat', async () => {
  const m = message('fresh-s02', s02('FRESH'))
  const earlier = { id: 'old', raw_payload: s02('FRESH', '91100', 'REF0') }
  expect(await forhamtaUtiltsDokumentIdHistorik(m, klient([]) as never)).toBe(0)
  const read = (count: number, rows: typeof earlier[], error: unknown = null) => {
    const query = { select: () => query, eq: () => query, neq: () => query,
      limit: async () => ({ count, data: rows, error }) }
    return forhamtaUtiltsDokumentIdHistorik(m, { from: () => query } as never, true)
  }
  expect(await read(51, Array(50).fill({ id: 'other', raw_payload: m.raw_payload }))).toBeNull()
  expect(await read(1, [{ ...earlier, raw_payload: 'invalid' }])).toBeNull()
  expect(await read(1, [earlier])).toBe(1)
  expect(await read(0, [])).toBe(0)
  await expect(read(0, [], new Error('unavailable'))).rejects.toThrow('unavailable')
})
