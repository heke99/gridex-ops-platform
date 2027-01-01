// SIM-07: ett rättat mätvärde för ett fakturerat underlag ska ge en uppgift även när meddelandet
// bara lagrar mätvärden och inte skapar något eget mottaget underlag.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { A, LIMIT, bootUnderlayDatabase, calculate, closeUnderlayDatabase, daily, db, deliver, month, own, receive, resetUnderlays, seed, tasks, whole } from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
beforeAll(async () => {
  await bootUnderlayDatabase()
  await applyForwardMigration(db, '20270120679400_correction_task_on_finalized_underlay')
  // Provdata läggs in med triggrar avstängda; rättelsens egna triggrar ska ändå gå.
  await db.exec('alter table gridex_billing_source.correction_journal enable always trigger open_correction_task')
}, 180_000)
afterAll(closeUnderlayDatabase)
beforeEach(resetUnderlays)

const invoice = (id: string) => seed(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference, partner_invoice_reference, status) values ($1, $2, $3, 'r', 'r', 'draft')`, [A, own.id, id])

it('rättade dygnsvärden efter ett fakturautkast ger en uppgift med mängd och period', async () => {
  await deliver(daily(1, 30, 10))
  const [ready] = await calculate([month])
  await invoice(ready)
  await receive(daily(10, 10, 25))
  const [task, ...others] = await tasks()
  expect(others).toEqual([])
  expect(task).toMatchObject({ status: 'open', reason: 'invoiced', existing: ready, corrected: null, was: 300, now: 25 })
  expect(task.description).toContain('25 kWh för 2026-11-10 00:00 till 2026-11-11 00:00')
  // En ny rättelse uppdaterar samma uppgift.
  await receive(daily(11, 11, 30))
  expect(await tasks()).toMatchObject([{ status: 'open', existing: ready, now: 55 }])
}, LIMIT)

it('utan faktura skapas ingen uppgift, månaden räknas om', async () => {
  await deliver(daily(1, 30, 10))
  await calculate([month])
  await receive(daily(10, 10, 25))
  expect(await tasks()).toEqual([])
  await calculate([month])
  expect(await tasks()).toEqual([])
}, LIMIT)

it('oförändrade värden ger ingen uppgift, och ett eget mottaget underlag ger fortfarande bara en', async () => {
  await deliver(whole(500))
  const [ready] = await calculate([month])
  await invoice(ready)
  await receive(whole(500))
  expect(await tasks()).toEqual([])
  const { underlay } = await deliver(whole(11))
  expect(await tasks()).toMatchObject([{ status: 'open', reason: 'invoiced', existing: ready, corrected: underlay.id, was: 500, now: 11 }])
}, LIMIT)
