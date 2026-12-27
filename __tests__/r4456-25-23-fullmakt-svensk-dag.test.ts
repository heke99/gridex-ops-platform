// r4456: 25.23
// En fullmakt med ett angivet datum gäller från midnatt svensk tid den dagen. Provas 00:30 och 23:30, sommar och vinter. Alla uppgifter är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { isCaptured } from './helpers/forwardMigration'
import { prepareSigning, seedSignable, type Signable } from './helpers/signableContractFixture'
import { CLIENT_A, createNewBusinessDatabase } from './helpers/newBusinessGateDatabase'
import { powerOfAttorneyIsWithinValidity, poaSignedAt, stockholmDayOf } from '@/lib/customers/poaReadiness'
vi.mock('server-only', () => ({}))

const MIGRATION = 'supabase/migrations/20270120661011_poa_dates_swedish_day.sql'
const NIGHTS = [
  ['sommar 00:30', '2026-07-14T22:30:00Z', '2026-07-15', '2026-07-14T22:00:00.000Z'], ['sommar 23:30', '2026-07-15T21:30:00Z', '2026-07-15', '2026-07-14T22:00:00.000Z'],
  ['vinter 00:30', '2027-01-14T23:30:00Z', '2027-01-15', '2027-01-14T23:00:00.000Z'], ['vinter 23:30', '2027-01-15T22:30:00Z', '2027-01-15', '2027-01-14T23:00:00.000Z'],
] as const

describe('fullmaktens dag är svensk', () => {
  it.each(NIGHTS)('%s: ett datum för i dag är redan passerat, och dagen är svensk', (_, at, day, start) => {
    const now = new Date(at)
    expect(poaSignedAt(day, now)).toBe(start)
    expect(Date.parse(poaSignedAt(day, now))).toBeLessThanOrEqual(now.getTime())
    expect(poaSignedAt(null, now)).toBe(now.toISOString())
    expect(stockholmDayOf(at)).toBe(day)
    expect(powerOfAttorneyIsWithinValidity({ valid_from: day, valid_to: day }, now)).toBe(true)
  })
  it.each(NIGHTS)('%s: nästa steg räknar fullmakten som giltig hela den sista dagen', async (_, at, day) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(at) })
    try {
      const { isTaskLikelyResolved } = await import('@/lib/operations/taskResolution')
      const resolved = (validFrom: string, validTo: string) => isTaskLikelyResolved({
        task: { task_type: 'power_of_attorney_not_signed', customer_id: 'k1', site_id: 's1' }, sites: [{ id: 's1' }], meteringPoints: [],
        powersOfAttorney: [{ customer_id: 'k1', site_id: 's1', scope: 'supplier_switch', status: 'signed', valid_from: validFrom, valid_to: validTo }],
      } as never)
      expect([resolved(day, day), resolved('2027-12-30', '2027-12-31')]).toEqual([true, false])
    } finally { vi.useRealTimers() }
  })
  it('ett angivet klockslag och ett datum utan tid ändras inte', () => {
    expect(poaSignedAt('2026-07-15T08:00:00Z')).toBe('2026-07-15T08:00:00Z')
    expect(stockholmDayOf('2026-07-15')).toBe('2026-07-15')
  })
})

describe('databasen räknar dagen i svensk tid', () => {
  let db: PGlite, target: Signable
  beforeAll(async () => {
    db = await createNewBusinessDatabase()
    await prepareSigning(db)
    target = await seedSignable(db, 1000, CLIENT_A)
  }, 600_000)
  afterAll(() => db?.close())
  // current_date följer anslutningens tidszon. En av zonerna har alltid en annan dag än Sverige.
  const commit = async (zone: string) => {
    await db.exec(`begin; set local session_replication_role=replica; set local timezone='${zone}'`)
    try {
      const { rows: [poa] } = await db.query<{ id: string }>(`insert into powers_of_attorney(company_id,customer_id,site_id,scope,status,valid_from,valid_to)
        values($1,$2,(select id from customer_sites where customer_id=$2 limit 1),'supplier_switch','signed',(now() at time zone 'Europe/Stockholm')::date,(now() at time zone 'Europe/Stockholm')::date) returning id`, [target.company, target.customer])
      const { rows: [application] } = await db.query<{ id: string }>('select id from website_customer_applications where company_id=$1 and customer_id=$2 limit 1', [target.company, target.customer])
      await db.query(`select * from gridex_commit_customer_application_provisioning($1,$2,$3,null,null,null,$4,gen_random_uuid(),'pending_review','{}')`, [target.company, application.id, target.customer, poa.id])
      return 'godkänd'
    } catch (error) { return (error as Error).message } finally { await db.exec('rollback') }
  }
  it('en fullmakt som gäller i dag i Sverige godtas oavsett databasens dag', async () => {
    // När schema.sql redan har ändringen läggs den gamla texten tillbaka först. Filen nekar om den inte blir exakt den gamla.
    if (isCaptured('20270120661011_poa_dates_swedish_day.sql')) {
      const { rows: [{ definition }] } = await db.query<{ definition: string }>(`select pg_get_functiondef('public.gridex_commit_customer_application_provisioning(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure) definition`)
      await db.exec(definition.replaceAll(`(now() at time zone 'Europe/Stockholm')::date`, 'current_date'))
    }
    const both = async () => [await commit('Pacific/Pago_Pago'), await commit('Pacific/Kiritimati')]
    expect(await both()).toContain('power_of_attorney_not_active')
    await db.exec(readFileSync(MIGRATION, 'utf8'))
    expect(await both()).toEqual(['godkänd', 'godkänd'])
  })
})
