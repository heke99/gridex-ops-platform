// SIM-01, SIM-03, SIM-04, SIM-11 och SIM-18: vad som avvisas i ett mottaget E66 och med vilket svar.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { periodAt } from '@/lib/ediel/rules/registry'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { addE66SeriesBasis, type E66BasisIssue } from '@/lib/ediel/utilts/e66SeriesBasis'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { isSingleSeriesRejection, withPointRejections } from '@/lib/inbound-mail/preparePointDelivery'

const structure = vi.hoisted(() => vi.fn())
const received = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/sources/datedSourceMeasurements', () => ({ readDatedSourceMeasurements: received }))
vi.mock('@/lib/ediel/sources/qualifiedCustomerStructure', () => ({ readQualifiedCustomerStructure: structure }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
beforeEach(() => { structure.mockReset(); received.mockReset().mockRejectedValue(new Error('unavailable')) })

const reference = 'GRIDEX2607E66001', point = '735999260731000007'
const run = (basisIssue?: E66BasisIssue) => runUtiltsRuntimeForMessage({ ...energyHandoffMessage(), parsed_payload: { utiltsTransactionMatches: [{
  transactionReference: reference, externalMeteringPointId: point, meteringPointId: 'meter-a', gridOwnerId: 'grid-a', matchStatus: 'matched', basisIssue,
}] } })

describe('SIM-01 och SIM-03: avsändaren och leveransen', () => {
  it.each([['sender_not_grid_owner', 'E55'], ['outside_supply', 'E50'], ['longer_than_day', 'E50']] as const)('%s ger UTILTS-ERR %s', (issue, code) => {
    const runtime = run(issue)
    expect(runtime.ackPlan).toMatchObject({ shouldSendUtiltsErr: true, utiltsErrCodes: [code], contrlOutcome: 'positive' })
    expect(runtime.transactionDispositions).toEqual([expect.objectContaining({ disposition: 'processability_rejected', responseType: 'utilts_err' })])
  })
  it('rätt avsändare inom leveransen godkänns', () => {
    expect(run().ackPlan).toMatchObject({ shouldSendUtiltsErr: false, aperakOutcome: 'positive' })
  })
})

describe('registrets svar för varje serie', () => {
  const period = { start: '2026-12-09T23:00:00.000Z', end: '2026-12-10T23:00:00.000Z' }, twoDays = { ...period, end: '2026-12-11T23:00:00.000Z' }
  const ask = async (row: Partial<{ sender: 'foreign' | 'unclear' | null; supply: 'outside' | 'unclear' | null }>, options: { period?: typeof period; service?: boolean; resolution?: [string, string]; readings?: boolean; unclear?: boolean } = {}) => {
    const match = { transactionReference: 'T1', meteringPointId: 'm1', customerId: 'c1', siteId: 's1' } as Parameters<typeof addE66SeriesBasis>[0]['matches'][number]
    const [resolution, resolutionFormat] = options.resolution ?? ['15', '806']
    const read = vi.fn(async () => [{ transactionId: 'T1', sender: null, supply: null, ...row }])
    await addE66SeriesBasis({ companyId: 'co', actorUserId: 'a', environment: 'test', service: options.service ?? false, matches: [match], read,
      facts: { transactions: [{ transactionId: 'T1', resolution, resolutionFormat, quantities: [{ qualifier: '136' }, ...(options.readings ? [{ qualifier: '220' }] : [])] }] } as never, periods: new Map([['T1', options.period ?? period]]) })
    expect(read).toHaveBeenCalledWith([{ transactionId: 'T1', meteringPointId: 'm1', ...(options.period ?? period) }])
    return options.unclear ? match.basisUnclear : match.basisIssue
  }
  const settled = (settlementMethod: string) => structure.mockResolvedValue({ status: 'selected', fields: { settlementMethod } })

  it('fel nätägare går före fel period', async () => {
    expect(await ask({ sender: 'foreign', supply: 'outside' })).toBe('sender_not_grid_owner')
    expect(await ask({ supply: 'outside' })).toBe('outside_supply')
    expect(await ask({})).toBeUndefined()
  })
  it('två dygn i kvartar eller timmar avvisas bara för en dygnsavräknad anläggning', async () => {
    settled('Z32')
    expect(await ask({}, { period: twoDays })).toBe('longer_than_day')
    expect(await ask({}, { period: twoDays, resolution: ['1', '805'] })).toBe('longer_than_day')
    expect(await ask({})).toBeUndefined()
    expect(await ask({}, { period: { start: '2026-10-24T22:00:00.000Z', end: '2026-10-25T23:00:00.000Z' } })).toBeUndefined()
    expect(await ask({}, { period: twoDays, resolution: ['1', '802'] })).toBeUndefined()
    expect(await ask({}, { period: twoDays, service: true })).toBeUndefined()
    settled('Z31')
    expect(await ask({}, { period: twoDays })).toBeUndefined()
    structure.mockResolvedValue({ status: 'unavailable', reason: 'x' })
    expect(await ask({}, { period: twoDays })).toBeUndefined()
  })
  it('en serie med mätarställningar får omfatta flera dygn', async () => {
    settled('Z32')
    expect(await ask({}, { period: twoDays, readings: true })).toBeUndefined()
    expect(await ask({}, { period: twoDays, readings: true, unclear: true })).toBeUndefined()
  })
  it('oklart underlag är aldrig ett nej, och ett styrkt fel går före', async () => {
    expect(await ask({ sender: 'unclear' })).toBeUndefined()
    expect(await ask({ sender: 'unclear' }, { unclear: true })).toBe('e66_sender_unclear')
    expect(await ask({ supply: 'unclear' }, { unclear: true })).toBe('e66_supply_unclear')
    expect(await ask({ sender: 'unclear', supply: 'outside' })).toBe('outside_supply')
    expect(await ask({ sender: 'unclear', supply: 'outside' }, { unclear: true })).toBeUndefined()
    // Dygnsvärden för mer än ett dygn utan mätarställningar: källorna säger olika (Svk25).
    settled('Z32')
    const days = { period: twoDays, resolution: ['1', '804'] as [string, string] }
    expect(await ask({}, days)).toBeUndefined()
    expect(await ask({}, { ...days, unclear: true })).toBe('e66_day_length_unclear')
    expect(await ask({}, { ...days, unclear: true, readings: true })).toBeUndefined()
    settled('Z31')
    expect(await ask({}, { ...days, unclear: true })).toBeUndefined()
  })
  it('utan granskat underlag räcker det bekräftade bytet, om inget mottaget säger något annat', async () => {
    structure.mockResolvedValue({ status: 'unavailable', reason: 'dated_structure_owned_period_missing' })
    const object = { objectId: point, identityAgency: '9' }, business = { owner: 'inbound-z04-switch-confirmation-v1', companyId: 'co', environment: 'test',
      meteringPointId: 'm1', customerId: 'c1', effectiveFrom: { utc: '2026-11-30T23:00:00.000Z' } }
    const stored = (methods: Array<string | null>, change: object = {}, unresolvedSources = false) => received.mockResolvedValue({ unresolvedSources,
      sources: [{ objects: [{ object, disposition: 'accepted', business: { ...business, ...change } }] }],
      versions: methods.map(settlementMethod => ({ wire: { object }, measurements: { settlementMethod } })) })
    stored(['Z32'])
    expect(await ask({}, { period: twoDays })).toBe('longer_than_day')
    stored(['Z32', 'Z32'])
    expect(await ask({}, { period: twoDays })).toBe('longer_than_day')
    for (const unknown of [() => stored(['Z31']), () => stored(['Z31', 'Z32']), () => stored(['Z32', null]), () => stored(['Z32'], {}, true),
      () => stored(['Z32'], { meteringPointId: 'm2' }), () => stored(['Z32'], { companyId: 'annat' }), () => stored(['Z32'], { effectiveFrom: { utc: '2026-12-10T23:00:00.000Z' } })]) {
      unknown()
      expect(await ask({}, { period: twoDays })).toBeUndefined()
    }
  })
})

describe('SIM-04: en ensam serie får samma svar som en serie bland flera', () => {
  it('ett bearbetningsfel får sin kod och ett godkänt värde går inte denna väg', () => {
    const rejected = run('sender_not_grid_owner')
    expect(isSingleSeriesRejection(rejected.ackPlan, rejected.transactionDispositions)).toBe(true)
    expect(withPointRejections([{ transactionId: reference, disposition: 'processability_rejected' }] as never, rejected.ackPlan, null, []))
      .toEqual([expect.objectContaining({ rejection: { scope: 'transaction', codes: ['E55'] } })])
    const accepted = run()
    expect(isSingleSeriesRejection(accepted.ackPlan, accepted.transactionDispositions)).toBe(false)
  })
  it('ett negativt CONTRL har ingen serie att svara på', () => {
    const rejected = run('outside_supply')
    expect(isSingleSeriesRejection({ ...rejected.ackPlan, contrlOutcome: 'negative' }, rejected.transactionDispositions)).toBe(false)
  })
})

describe('SIM-11: huvudet i en fil från en svensk avsändare', () => {
  const raw = energyHandoffMessage().raw_payload!.replace('DTM+735:?+0200:406', 'DTM+735:?+0100:406')
  const errors = (payload: string, at: string) => utiltsRegisterKontroll({ rawPayload: payload, messageCode: 'E66', at }).aktivaHuvud
    .map(({ aperakErcCode, aperakFieldCode }) => `${aperakErcCode}/${aperakFieldCode}`)
  const summer = raw.replace('?+0100:406', '?+0200:406'), role = raw.replace('23-DDQ-E66-T', '23-DGI-E66-T')

  it('+0200 och fel roll avvisas från 2026-12-31 och mäts bara dessförinnan', () => {
    expect([errors(raw, '2026-12-31T10:00:00Z'), errors(summer, '2026-12-31T10:00:00Z'), errors(role, '2026-12-31T10:00:00Z')])
      .toEqual([[], ['42/206'], ['42/311']])
    expect([errors(summer, '2026-12-30T10:00:00Z'), errors(role, '2026-12-30T10:00:00Z')]).toEqual([[], []])
    for (const rule of ['UTILTS-MOTT-206-SVENSK-OFFSET', 'UTILTS-MOTT-311-ROLL']) {
      expect([periodAt(rule, '2026-12-30T22:59:00Z').lage, periodAt(rule, '2026-12-30T23:00:00Z').lage]).toEqual(['logg', 'aktiv'])
    }
  })
})
