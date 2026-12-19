import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { retainDeclaredUtiltsReceipt, utiltsOwnerCompany } from './helpers/utiltsCanonicalOwnerIo'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { measurementQuarter } from '@/lib/ediel/operations/messages166'
import { stockholmDateTimeInputValue } from '@/lib/time/stockholm'
import { MeteringValuesTable } from '@/app/admin/metering/_components'
import type { MeteringValueRow } from '@/lib/cis/types'

vi.mock('@/app/admin/cis/actions', () => ({ ingestMeteringValueAction: vi.fn(), updateGridOwnerDataRequestStatusAction: vi.fn() }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareUtiltsE73Action: vi.fn() }))
vi.mock('@/lib/admin/meteringBusinessData', () => ({ METERING_REQUEST_ROW_LIMIT: 80 }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

// The synthetic report evidence is independent of both DTM+597 and receipt time.
// Feed the prepared observation into the actual view without claiming a database read.
it.each(['12:00', '12:07'])('PROV.A29 E66 retains 11:00 standard time when the Stockholm report is at %s on 2027-07-01', async clock => {
  const base = energyHandoffMessage('2027-07-01', utiltsOwnerCompany)
  const raw = base.raw_payload!
    .replace('260831:1811', '270701:1100')
    .replace('202707011811:203', '202707011100:203')
    .replace('DTM+735:?+0200:406', 'DTM+735:?+0100:406')
    .replace('202607010000202607010015:719', '202707011045202707011100:719')
    .replace('DTM+597:202607010020:203', 'DTM+597:202707011100:203')
    .replace('DTM+597:202607010000:203', 'DTM+597:202707011045:203')
  const message = retainDeclaredUtiltsReceipt({
    ...base, id: '22222222-2222-4222-8222-222222222222', sender_ediel_id: '91100', receiver_ediel_id: '21660',
    raw_payload: raw, message_received_at: '2027-07-01T10:12:00Z', created_at: '2027-07-01T10:13:00Z',
  })
  const policy = resolveCanonicalMessagePolicy(message)!
  const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
  expect(runtime.transactionDispositions, JSON.stringify(runtime.validation.issues)).toMatchObject([{ disposition: 'accepted' }])
  const match = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' }
  const contracts = await prepareUtiltsConsumptionContracts({
    message, runtime, policy, dataRequest: null, allowConsumption: true, fallback: match,
    matches: [{ ...match, transactionReference: 'GRIDEX2607E66001', externalMeteringPointId: '735999260731000007',
      externalGridAreaId: 'TES', matchStatus: 'matched' }],
  })
  expect(contracts).toHaveLength(1)
  const [contract] = contracts
  expect(contract.interpretation).toMatchObject({ offsetMinutes: 60, timestampPolicy: 'explicit-offset-v1' })
  expect(contract.observations).toMatchObject([{ periodStart: '2027-07-01T09:45:00.000Z',
    periodEnd: '2027-07-01T10:00:00.000Z', readAt: '2027-07-01T10:00:00.000Z' }])
  const [obs] = contract.observations
  const scope = { companyId: utiltsOwnerCompany, environment: 'test', legalPartyId: '21660',
    caseId: contract.transactionId, objectId: match.meteringPointId } as const
  const report = { ...scope, at: '2027-07-01T' + clock + ':00+02:00', reference: 'synthetic-report' }
  const reviewed = measurementQuarter(scope, '2027-07-01T10:45:00', report)
  expect(reviewed).toEqual({ start: obs.periodStart, end: obs.periodEnd, reportedAt: report.at })
  expect(Date.parse(report.at) - Date.parse(obs.readAt)).toBe(clock === '12:00' ? 0 : 420000)
  expect(stockholmDateTimeInputValue(new Date(report.at))).toBe('2027-07-01T' + clock)
  expect(measurementQuarter(scope, '2027-07-01T10:45:00', { ...report, companyId: 'other' })).toBeNull()
  const value: MeteringValueRow = {
    id: 'value', customer_id: match.customerId, site_id: match.siteId, metering_point_id: match.meteringPointId,
    source_request_id: null, grid_owner_id: match.gridOwnerId, reading_type: 'consumption', value_kwh: Number(obs.quantity),
    quality_code: null, read_at: obs.readAt, period_start: obs.periodStart, period_end: obs.periodEnd,
    source_system: 'ediel', raw_payload: {}, created_at: message.created_at, created_by: null,
  }
  const html = renderToStaticMarkup(createElement(MeteringValuesTable, { values: [value] }))
  expect(Array.from(html.matchAll(/<time datetime="([^"]+)">([^<]+)<\/time>/gi), m => m.slice(1))).toEqual([
    [obs.readAt, '2027-07-01 12:00'], [obs.periodStart, '2027-07-01 11:45'], [obs.periodEnd, '2027-07-01 12:00'],
  ])
})
