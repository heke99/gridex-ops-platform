// ediel-defect: F-E87, F-ERR-531, G2-S02-AVTAL, G2-S02-BILATERAL-DRIFTVAL
import { describe, expect, it } from 'vitest'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { forhamtaUtiltsBilateraltAvtal } from '@/lib/ediel/utilts/bilateralaAvtal'
import { utiltsBilateraltAvtal } from '@/lib/ediel/utilts/bilateralaAvtalCache'
import { periodAt } from '@/lib/ediel/rules/registry'

const at = '2026-11-02T10:00:00Z'
const s02 = (qty: readonly string[], period = '202611010000202711010000') => ["UNA:+.? '", "UNB+UNOC:3+91100:ZZ+21660:ZZ+261101:1000+REF1++23-DDQ-S02-S++1'", "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
  "BGM+S02:SVK:260+S1+9+AB'", "DTM+137:202611011000:203'", "DTM+735:?+0100:406'", "MKS+23+E04::260'", "NAD+MS+91100:SVK:260'", "NAD+MR+21660:SVK:260'", "NAD+DDQ'",
  "IDE+24+T1'", "LOC+172+735999260731000007::9'", `DTM+324:${period}:719'`, "DTM+354:1:802'", "MEA+AAZ++KWH'",
  ...qty.flatMap((q, i) => [`SEQ++${i + 1}'`, `QTY+135:${q}'`]), "UNT+9+1'", "UNZ+1+REF1'"].join('\n')
const tolv = Array.from({ length: 12 }, () => '100')
const mätt = (raw: string, id: string, code = 'S02', bilateraltAvtal: boolean | null = null) =>
  utiltsRegisterKontroll({ rawPayload: raw, messageCode: code, at, bilateraltAvtal }).loggade.filter((m) => m.ruleId === id)

describe('F-E87: antal observationer mot period och upplösning (läge logg)', () => {
  it('tolv månadsvärden för tolv månader ger inget utfall', () => {
    expect(mätt(s02(tolv), 'UTILTS-MOTT-E87-ANTAL')).toEqual([])
    expect(mätt(s02(tolv), 'UTILTS-MOTT-S02-TOLV-MANADER')).toEqual([])
  })
  it('elva värden för tolv månader mäts som 531 E87', () => {
    expect(mätt(s02(tolv.slice(1)), 'UTILTS-MOTT-E87-ANTAL')).toEqual([expect.objectContaining({ vidFel: '531 E87', varde: '11:12', transaktion: 'T1' })])
    expect(mätt(s02(tolv.slice(1)), 'UTILTS-MOTT-S02-TOLV-MANADER')).toEqual([expect.objectContaining({ vidFel: '531 E87', varde: '11' })])
  })
  it('S02 för en kortare period än tolv månader mäts även om antalet stämmer med perioden', () => {
    expect(mätt(s02(['100'], '202611010000202612010000'), 'UTILTS-MOTT-E87-ANTAL')).toEqual([])
    expect(mätt(s02(['100'], '202611010000202612010000'), 'UTILTS-MOTT-S02-TOLV-MANADER')).toHaveLength(1)
    expect(periodAt('UTILTS-MOTT-E87-ANTAL', at).lage).toBe('logg')
  })
})

describe('F-ERR-531: E47 när avtalsstarten inte motsvarar ett pågående byte (läge logg)', () => {
  const e47 = (fran: string) => utiltsRegisterKontroll({ rawPayload: s02(tolv), messageCode: 'S02', at, leveranser: new Map([['T1', { fran, till: null }]]) })
    .loggade.filter((m) => m.ruleId === 'UTILTS-MOTT-E47-BYTE')
  it('start samma dag som den egna leveransen ger inget utfall', () => {
    expect(e47('2026-10-31T23:00:00Z')).toEqual([])
  })
  it('annan start mäts som 531 E47; utan matchad leverans prövas inget', () => {
    expect(e47('2026-12-01T00:00:00+01:00')).toEqual([expect.objectContaining({ vidFel: '531 E47', varde: 'INGET_BYTE' })])
    expect(mätt(s02(tolv), 'UTILTS-MOTT-E47-BYTE')).toEqual([])
  })
})

describe('G2-S02-BILATERAL-DRIFTVAL: negativa värden i S02 (läge logg)', () => {
  it('ett negativt värde mäts utan felkod', () => {
    expect(mätt(s02(tolv), 'UTILTS-MOTT-S02-NEGATIV')).toEqual([])
    expect(mätt(s02(['-5', ...tolv.slice(1)]), 'UTILTS-MOTT-S02-NEGATIV')).toEqual([expect.objectContaining({ erc: null, vidFel: 'IGNORE', varde: 'NEGATIV' })])
  })
})

type Svar = { data: unknown[]; error: null }
function klient(tabeller: Record<string, unknown[]>) {
  const lästa: string[] = []
  const from = (tabell: string) => {
    lästa.push(tabell)
    const filter: [string, unknown][] = []
    const kedja = {
      select: () => kedja,
      eq: (k: string, v: unknown) => (filter.push([k, v]), kedja),
      in: (k: string, v: unknown[]) => (filter.push([k, v]), kedja),
      then: (ok: (s: Svar) => unknown) => ok({ data: (tabeller[tabell] ?? []).filter((rad) => filter.every(([k, v]) => {
        if (!Object.hasOwn(rad as object, k)) return true
        const r = (rad as Record<string, unknown>)[k]
        return Array.isArray(v) ? v.includes(r) : r === v
      })), error: null }),
    }
    return kedja
  }
  return { klient: { from } as never, lästa }
}

describe('G2-S02-AVTAL: förhämtad bilateral överenskommelse ur tenant_bilateral_agreements (läge logg)', () => {
  const meddelande = { id: 'm1', company_id: 'c1', environment: 'test', sender_ediel_id: '91100', message_code: 'S02', message_received_at: at }
  const avtal = { company_id: 'c1', environment: 'test', capability_code: 'utilts_s02', is_enabled: true, counterparty_actor_id: 'a1', valid_from: '2026-01-01T00:00:00Z', valid_to: null }
  it('läser avtalet för bolag, miljö och avsändare före den synkrona kontrollen', async () => {
    const { klient: k, lästa } = klient({ platform_actor_identifiers: [{ actor_id: 'a1', identifier_value: '91100' }], tenant_bilateral_agreements: [avtal] })
    expect(await forhamtaUtiltsBilateraltAvtal(meddelande, k)).toBe(true)
    expect(lästa).toEqual(['platform_actor_identifiers', 'tenant_bilateral_agreements'])
    expect(utiltsBilateraltAvtal(meddelande)).toBe(true)
    expect(mätt(s02(tolv), 'UTILTS-MOTT-S02-AVTAL', 'S02', utiltsBilateraltAvtal(meddelande))).toEqual([])
  })
  it('utan avtal (eller annat bolag) mäts S02; utan förhämtning prövas inget', async () => {
    const annat = { ...meddelande, id: 'm2' }
    const { klient: k } = klient({ platform_actor_identifiers: [{ actor_id: 'a1', identifier_value: '91100' }], tenant_bilateral_agreements: [{ ...avtal, company_id: 'c2' }] })
    expect(await forhamtaUtiltsBilateraltAvtal(annat, k)).toBe(false)
    expect(mätt(s02(tolv), 'UTILTS-MOTT-S02-AVTAL', 'S02', utiltsBilateraltAvtal(annat))).toEqual([expect.objectContaining({ vidFel: 'IGNORE', varde: 'SAKNAS' })])
    expect(utiltsBilateraltAvtal({ id: 'okand', company_id: 'c1', environment: 'test' })).toBeNull()
    expect(mätt(s02(tolv), 'UTILTS-MOTT-S02-AVTAL', 'S02', null)).toEqual([])
  })
})

describe('S02 – avtalsunderlag vid faktisk mottagning', () => {
  const receipt = { id: 'precise', company_id: 'c1', environment: 'test', sender_ediel_id: '91100',
    message_code: 'S02', message_received_at: '2026-11-02T11:00:00.000005+01:00' }
  const lookup = (start: string, end: string | null) => klient({
    platform_actor_identifiers: [{ actor_id: 'a1', identifier_value: '91100' }],
    tenant_bilateral_agreements: [{company_id: 'c1', environment: 'test', capability_code: 'utilts_s02',
      is_enabled: true, counterparty_actor_id: 'a1', valid_from: start, valid_to: end}],
  }).klient
  const exact = '2026-11-02T10:00:00.000005Z'
  const later = '2026-11-02T10:00:00.000006Z'
  it.each([[later, null, false], [exact, later, true], [at, exact, false]] as const)(
    'prövar start %s och exklusivt slut %s med mikrosekunder', async (start, end, expected) => {
      expect(await forhamtaUtiltsBilateraltAvtal(receipt, lookup(start,end))).toBe(expected)
      expect(utiltsBilateraltAvtal(receipt)).toBe(expected)
    })
  it('återanvänder inte ett besked för en annan avsändare, kod eller mottagningstid', async () => {
    await forhamtaUtiltsBilateraltAvtal(receipt, lookup(at,null))
    for (const change of [{sender_ediel_id:'91101'}, {message_code:'E66'}, {message_received_at:later},
      {environment:'production'}, {company_id:'c2'}]) expect(utiltsBilateraltAvtal({...receipt,...change})).toBeNull()
  })
  it('låter inte ett äldre positivt svar skriva över en senare omläsning', async () => {
    const slow = forhamtaUtiltsBilateraltAvtal(receipt, lookup(at,null))
    const current = forhamtaUtiltsBilateraltAvtal(receipt, lookup(later,null))
    expect(await Promise.all([slow, current])).toEqual([null, false])
    expect(utiltsBilateraltAvtal(receipt)).toBe(false)
  })
  it('väljer inte avtal från en av flera möjliga motparter', async () => {
    const { klient: ambiguous, lästa } = klient({
      platform_actor_identifiers: ['a1','a2'].map(actor_id => ({actor_id, identifier_value:'91100'})),
      tenant_bilateral_agreements: [{company_id: 'c1', environment: 'test', capability_code: 'utilts_s02',
        is_enabled: true, counterparty_actor_id: 'a1', valid_from: at, valid_to: null}],
    })
    expect(await forhamtaUtiltsBilateraltAvtal(receipt, ambiguous)).toBeNull()
    expect(lästa).toEqual(['platform_actor_identifiers'])
    expect(utiltsBilateraltAvtal(receipt)).toBeNull()
  })
  it('saknar besked efter misslyckad omläsning', async () => {
    await forhamtaUtiltsBilateraltAvtal(receipt, lookup(at,null))
    await expect(forhamtaUtiltsBilateraltAvtal(receipt,{from:()=>{throw new Error('offline')}} as never)).rejects.toThrow('offline')
    expect(utiltsBilateraltAvtal(receipt)).toBeNull()
  })
  it.each([null, '2026-02-30T00:00:00Z', '2026-11-02T10:00:00'])('ersätter inte %s med en antagen mottagningstid', async value => {
    expect(await forhamtaUtiltsBilateraltAvtal({...receipt,message_received_at:value,created_at:at},lookup(at,null))).toBeNull()
  })
})
