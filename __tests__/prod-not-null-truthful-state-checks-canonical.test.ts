// r443: NOT NULL-konvergens
// 20261223900100 mot hela schema.sql (efter 20261223900000, i migreringsordning): de fem
// tillståndens CHECK läggs till validerade bredvid schemats övriga constraints och triggrar,
// kolumnerna förblir nullable i main, och en omkörning ändrar ingenting.
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const notNull = fs.readFileSync('supabase/migrations/20261223900000_main_align_prod_not_null.sql', 'utf8')
const checks = fs.readFileSync('supabase/migrations/20261223900100_prod_not_null_truthful_state_checks.sql', 'utf8')

describe('r443 20261223900100 mot hela schema.sql', () => {
  let db: PGlite

  beforeAll(async () => { db = await createFullCanonicalDatabase() }, 300_000)
  afterAll(async () => { await db?.close() })

  it('lägger tillståndens CHECK på hela schemat och är en no-op vid omkörning', async () => {
    const state = async () => (await db.query<{ k: string; nn: boolean; con: string | null; valid: boolean | null; xmin: string | null }>(`
      select c.relname || '.' || a.attname k, a.attnotnull nn, k.conname con, k.convalidated valid, k.xmin::text xmin
        from pg_attribute a join pg_class c on c.oid = a.attrelid
        join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
        left join pg_constraint k on k.conrelid = c.oid and k.conname like '%\\_state\\_check'
       where (c.relname, a.attname) in (('metering_values','customer_id'), ('customer_operation_tasks','customer_id'),
         ('customer_invoices','partner_invoice_reference'), ('ediel_business_expectations','due_at'), ('customer_addresses','street_1'))
       order by 1`)).rows
    const expected = [
      ['customer_addresses.street_1', false, 'customer_addresses_street_1_state_check', true],
      ['customer_invoices.partner_invoice_reference', false, 'customer_invoices_partner_invoice_reference_state_check', true],
      ['customer_operation_tasks.customer_id', false, 'customer_operation_tasks_customer_id_state_check', true],
      ['ediel_business_expectations.due_at', false, 'ediel_business_expectations_due_at_state_check', true],
      ['metering_values.customer_id', false, 'metering_values_customer_id_state_check', true]]
    await db.exec(notNull)
    const before = await state()
    // Efter att schema.sql regenererats med migreringen finns tillståndens CHECK redan, och
    // migreringen är då en ren no-op; före det saknas de.
    const regenerated = before.every(({ con }) => con !== null)
    expect(before.map(({ k, nn, con }) => [k, nn, con])).toEqual(
      expected.map(([k, nn, con]) => [k, nn, regenerated ? con : null]))
    await db.exec(checks)
    const once = await state()
    expect(once.map(({ k, nn, con, valid }) => [k, nn, con, valid])).toEqual(expected)
    if (regenerated) expect(once).toEqual(before)
    await db.exec(checks)
    expect(await state()).toEqual(once)
    expect((await db.query(`select count(*)::int n from pg_constraint where conname = 'r443_state_check_probe'`)).rows).toEqual([{ n: 0 }])
  }, 120_000)
})
