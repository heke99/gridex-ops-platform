// r443: NOT NULL-konvergens
// metering_points.metering_point_id är NOT NULL utan default i prod (meter_point_id är
// nullable). De tre app-skrivarna infogade bara meter_point_id, så varje ny mätpunkt stoppades
// i prod med 23502. Skrivarna anropas här med falska klienter; den infångade nyttolasten
// infogas i PGlite med prodens kolumndefinition och samma semantik som PostgREST (bara de
// skickade nycklarna, explicit null blir NULL). Nyttolasten utan den nya nyckeln (som före
// rättelsen) stoppas; den rättade går igenom. Ägarbeslut (strikt): en masterdata-mätpunkt
// kräver sitt id; formulärets validering och skrivaren avvisar den utan id med ett tydligt
// svenskt meddelande innan något skrivs.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const captured = vi.hoisted(() => ({ inserts: [] as Array<Record<string, unknown>> }))

function fakeClient() {
  const chain = (result: () => unknown) => {
    const node: Record<string, unknown> = {}
    for (const m of ['select', 'eq']) node[m] = () => node
    node.maybeSingle = () => Promise.resolve({ data: null, error: null })
    node.single = () => Promise.resolve(result())
    return node
  }
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'a4430000-0000-4000-8000-000000000099' } } }) },
    from: (table: string) => {
      if (table !== 'metering_points') throw new Error(`unexpected_table_${table}`)
      return {
        ...chain(() => ({ data: null, error: null })),
        insert: (payload: Record<string, unknown>) => {
          captured.inserts.push(payload)
          return chain(() => ({ data: { id: 'mp-row', ...payload }, error: null }))
        },
        update: () => { throw new Error('unexpected_update') },
      }
    },
  }
}

vi.mock('@/lib/supabase/service', () => ({ supabaseService: fakeClient() }))
vi.mock('@/lib/ediel/testing/tgtTestData', () => ({ getEdielTgtTestDataForCase: () => null }))

import { upsertMeteringPoint } from '@/lib/customer-operations/automation.part-2'
import { saveMeteringPoint } from '@/lib/masterdata/db'
import { METER_POINT_ID_REQUIRED_MESSAGE, meteringPointInputSchema } from '@/lib/masterdata/validators'
import { buildPortalTestData, ensureMeteringPoint, type CreateEdielPortalTestCustomerInput } from '@/lib/ediel/portalTestCustomer'

const T = 30_000
const COMPANY = 'a4430000-0000-4000-8000-000000000001'
const CUSTOMER = 'a4430000-0000-4000-8000-000000000020'
const SITE = 'a4430000-0000-4000-8000-000000000040'
const GRID_OWNER = 'a4430000-0000-4000-8000-000000000050'
const POINT = '735999999999999001'

let db: PGlite

// Prodens definition av identitetskolumnerna (read-only katalogläsning 2026-12-21); övriga
// kolumner som skrivarna skickar tas med som text.
async function insertLikePostgrest(payload: Record<string, unknown>) {
  const keys = Object.keys(payload)
  const extra = keys.filter((k) => !['meter_point_id', 'metering_point_id'].includes(k))
  await db.exec(`drop table if exists public.metering_points;
    create table public.metering_points (id uuid primary key default gen_random_uuid(),
      meter_point_id text, metering_point_id text not null,
      normalized_metering_point_id text generated always as (coalesce(meter_point_id, metering_point_id)) stored,
      ${extra.map((k) => `"${k}" text`).join(', ')})`)
  const cols = keys.map((k) => `"${k}"`).join(', ')
  return db.query(`insert into public.metering_points (${cols}) select ${cols} from json_populate_record(null::public.metering_points, $1)
    returning meter_point_id, metering_point_id, normalized_metering_point_id`, [JSON.stringify(payload)])
}

function withoutNewKey(payload: Record<string, unknown>) {
  const before = { ...payload }
  delete before.metering_point_id
  return before
}

beforeAll(async () => { db = new PGlite() }, T)
afterAll(async () => { await db.close() })
beforeEach(() => { captured.inserts.length = 0 })

describe('r443 metering_points.metering_point_id-skrivare', () => {
  it('upsertMeteringPoint (kundautomation) skriver mätpunkts-id i båda fälten', async () => {
    await upsertMeteringPoint({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, meterPointId: POINT,
      facilityId: POINT, gridOwnerId: GRID_OWNER, priceAreaCode: 'SE3', gridAreaCode: 'TES' })
    expect(captured.inserts).toHaveLength(1)
    const [payload] = captured.inserts
    expect(payload).toMatchObject({ meter_point_id: POINT, metering_point_id: POINT })
    await expect(insertLikePostgrest(withoutNewKey(payload))).rejects.toThrow(/null value in column "metering_point_id"/)
    expect((await insertLikePostgrest(payload)).rows).toEqual([
      { meter_point_id: POINT, metering_point_id: POINT, normalized_metering_point_id: POINT }])
  }, T)

  it('saveMeteringPoint (masterdata) skriver ett angivet id i båda fälten', async () => {
    await saveMeteringPoint(fakeClient() as never, {
      company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, meter_point_id: POINT, site_facility_id: null,
      ediel_reference: null, status: 'draft', measurement_type: 'consumption', reading_frequency: 'hourly',
      grid_owner_id: GRID_OWNER, price_area_code: 'SE3', start_date: null, end_date: null, is_settlement_relevant: true,
    } as never)
    const [payload] = captured.inserts
    expect(payload).toMatchObject({ meter_point_id: POINT, metering_point_id: POINT, data_quality_status: 'complete' })
    await expect(insertLikePostgrest(withoutNewKey(payload))).rejects.toThrow(/null value in column "metering_point_id"/)
    expect((await insertLikePostgrest(payload)).rows).toEqual([
      { meter_point_id: POINT, metering_point_id: POINT, normalized_metering_point_id: POINT }])
  }, T)

  it('saveMeteringPoint utan id avvisas med svenskt meddelande innan något skrivs', async () => {
    for (const meterPointId of [null, '', '   ']) {
      await expect(saveMeteringPoint(fakeClient() as never, {
        company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, meter_point_id: meterPointId, site_facility_id: null,
        ediel_reference: null, status: 'draft', measurement_type: 'consumption', reading_frequency: 'hourly',
        grid_owner_id: null, price_area_code: 'SE3', start_date: null, end_date: null, is_settlement_relevant: true,
      } as never)).rejects.toThrow(METER_POINT_ID_REQUIRED_MESSAGE)
    }
    expect(captured.inserts).toHaveLength(0)
    // Ett id med blanktecken trimmas och skrivs i båda fälten.
    await saveMeteringPoint(fakeClient() as never, {
      company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, meter_point_id: `  ${POINT} `, site_facility_id: null,
      ediel_reference: null, status: 'draft', measurement_type: 'consumption', reading_frequency: 'hourly',
      grid_owner_id: null, price_area_code: 'SE3', start_date: null, end_date: null, is_settlement_relevant: true,
    } as never)
    expect(captured.inserts[0]).toMatchObject({ meter_point_id: POINT, metering_point_id: POINT, data_quality_status: 'incomplete' })
  }, T)

  it('formulärets validering kräver mätpunkts-id med svenskt meddelande', () => {
    const input = { company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, measurement_type: 'consumption', reading_frequency: 'hourly' }
    for (const meterPointId of [undefined, null, '', '   ']) {
      const result = meteringPointInputSchema.safeParse({ ...input, meter_point_id: meterPointId })
      expect(result.success).toBe(false)
      expect(result.error?.issues).toEqual([expect.objectContaining({ path: ['meter_point_id'], message: METER_POINT_ID_REQUIRED_MESSAGE })])
    }
    expect(METER_POINT_ID_REQUIRED_MESSAGE).toBe('Mätpunkts-ID måste anges. En mätpunkt kan inte sparas utan sitt mätpunkts-ID.')
    expect(meteringPointInputSchema.parse({ ...input, meter_point_id: ` ${POINT} ` }).meter_point_id).toBe(POINT)
  })

  it('ensureMeteringPoint (Ediel-portalens testkund) skriver anläggnings-id i båda fälten', async () => {
    const input: CreateEdielPortalTestCustomerInput = {
      companyId: COMPANY, actorUserId: 'a4430000-0000-4000-8000-000000000099', testSuite: 'PRODAT', roleCode: 'supplier',
      testCaseCode: 'synthetic', agreementStartDateTime: '202704010000', powerOfAttorneyReference: 'POA',
      customerName: 'Synthetic', customerPersonalNumber: '12345', customerPhone: '123', facilityId: POINT, gridAreaId: 'TES',
    }
    await ensureMeteringPoint(fakeClient() as never, buildPortalTestData(input), COMPANY, CUSTOMER, SITE, GRID_OWNER,
      'a4430000-0000-4000-8000-000000000099')
    const [payload] = captured.inserts
    expect(payload).toMatchObject({ meter_point_id: POINT, metering_point_id: POINT })
    await expect(insertLikePostgrest(withoutNewKey(payload))).rejects.toThrow(/null value in column "metering_point_id"/)
    expect((await insertLikePostgrest(payload)).rows).toEqual([
      { meter_point_id: POINT, metering_point_id: POINT, normalized_metering_point_id: POINT }])
  }, T)
})
