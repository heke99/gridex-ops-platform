import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, expect, it, vi } from 'vitest'
import { A, approvedBrp, archiveRescission, call, createRegisteredSupplyDatabase, MIGRATION, must, registerTermination, reviewRescission, seedRunningSupply } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
let db: PGlite
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T16:20:00+01:00') })
  db = await createRegisteredSupplyDatabase(false); await applyForwardMigration(db, MIGRATION)
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { vi.setSystemTime(new Date('2027-01-05T16:20:00+01:00')); await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
async function review(day: string, changes = {}) {
  await registerTermination(db, A, day, changes)
  const supply = await seedRunningSupply(db, A); await approvedBrp(db, A)
  return must(reviewRescission(db, A, await must(archiveRescission(db, A, supply, day))))
}
const mandate = (id: string) => must(call(db, 'service_role', 'ediel_read_supply_rescission_mandate_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_mandate_id: id }))
it('RÖTT: annan uppsägning ska inte ge mandat', async () => { expect((await review('2027-01-20', { termination_kind: 'other' })).status).toBe('held') })
it('RÖTT: fyra månader efter frånkoppling ska inte ge mandat', async () => { expect((await review('2027-01-20', { disconnectionRequested: true, disconnectionRequestedOn: '2026-09-05' })).status).toBe('held') })
it('RÖTT: dagen efter uppsägningen ska mandatet inte gälla', async () => {
  const { mandateId } = await review('2027-01-20'); vi.setSystemTime(new Date('2027-01-06T08:00:00+01:00')); expect(await mandate(mandateId!)).toBeNull()
})
it('RÖTT: dagen efter hävningsdagen ska mandatet inte gälla', async () => {
  const { mandateId } = await review('2027-01-05'); vi.setSystemTime(new Date('2027-01-06T08:00:00+01:00')); expect(await mandate(mandateId!)).toBeNull()
})
