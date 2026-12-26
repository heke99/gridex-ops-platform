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
// 20261227000000, 20270102100000 och 20270102213000 bygger ut uppgifternas CHECK i tur och ordning. Utbyggnaderna tas bort före
// provet och läggs på igen efteråt: då måste villkoret bli exakt det som schema.sql har.
const TASK_CHECK = 'customer_operation_tasks_customer_id_state_check'
const extension = ['20261227000000_ediel_supply_reception', '20270102100000_ediel_actor_test_watch']
  .map((name) => /DO \$check\$[\s\S]*?\$check\$;/.exec(fs.readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))![0]).join('\n')
// 1.16f lägger till ett led i villkoret som gäller och nekar att göra det två gånger.
const replyRoute = [...fs.readFileSync('supabase/migrations/20270102213000_ediel_reply_routes_from_registry.sql', 'utf8').matchAll(/DO \$migration\$[\s\S]*?END \$migration\$;/g)]
  .map(([block]) => block).filter((block) => block.includes('customer_operation_tasks_customer_id_state_check'))

// 20270120330000 extends the same check once more.
const productionReference = /DO \$guard\$[\s\S]*?\$guard\$;/.exec(
  fs.readFileSync('supabase/migrations/20270120330000_ediel_match_production_reference.sql', 'utf8'))![0]
// 20270120542202 wraps the check that applies: one open review per grid area may lack a customer.
const areaReview = /DO \$guard\$[\s\S]*?\$guard\$;/.exec(
  fs.readFileSync('supabase/migrations/20270120542202_brp_review_periods.sql', 'utf8'))![0]
// 20270120602000 adds one more branch to the check that applies: the review of an answer that is held.
const answerReview = /DO \$check\$[\s\S]*?\$check\$;/.exec(
  fs.readFileSync('supabase/migrations/20270120602000_ediel_prodat_receive_every_subtype.sql', 'utf8'))![0]
// 20270120656001 adds the case for a message that was never sent, and 20270120665001 the one for a refusal after a resend.
const taskCase = (file: string) => /DO \$task\$[\s\S]*?\$task\$;\s*ALTER TABLE [^;]*VALIDATE CONSTRAINT [^;]*;/.exec(fs.readFileSync(`supabase/migrations/${file}`, 'utf8'))![0]
const unsentCase = taskCase('20270120656001_ediel_unsent_outbox_retry.sql')
const resendCase = taskCase('20270120665001_ediel_requeue_keeps_origin.sql')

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
    const taskCheck = async () => (await db.query<{ d: string }>(
      `select pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'public.customer_operation_tasks'::regclass and conname = $1`, [TASK_CHECK])).rows[0]?.d
    const captured = await taskCheck()
    const extended = captured?.includes('ediel_supply_reception') ?? false
    if (extended) await db.exec(`alter table public.customer_operation_tasks drop constraint ${TASK_CHECK}`)
    await db.exec(notNull)
    const before = await state()
    // Efter att schema.sql regenererats med migreringen finns tillståndens CHECK redan, och
    // migreringen är då en ren no-op; före det saknas de.
    const kept = before.filter(({ k }) => !(extended && k === 'customer_operation_tasks.customer_id'))
    const regenerated = kept.every(({ con }) => con !== null)
    expect(before.map(({ k, nn, con }) => [k, nn, con])).toEqual(
      expected.map(([k, nn, con]) => [k, nn, regenerated && !(extended && con === TASK_CHECK) ? con : null]))
    await db.exec(checks)
    const once = await state()
    expect(once.map(({ k, nn, con, valid }) => [k, nn, con, valid])).toEqual(expected)
    if (regenerated) expect(once.filter(({ k }) => kept.some((row) => row.k === k))).toEqual(kept)
    await db.exec(checks)
    expect(await state()).toEqual(once)
    expect((await db.query(`select count(*)::int n from pg_constraint where conname = 'r443_state_check_probe'`)).rows).toEqual([{ n: 0 }])
    await db.exec(extension)
    expect(replyRoute).toHaveLength(1)
    await db.exec(replyRoute[0])
    await db.exec(productionReference)
    await db.exec(areaReview)
    await db.exec(answerReview)
    await db.exec(unsentCase)
    await db.exec(resendCase)
    const rebuilt = await taskCheck()
    expect(rebuilt).toContain('ediel_supply_reception')
    expect(rebuilt).toContain('ediel_actor_test_watch')
    expect(rebuilt).toContain('ediel_reply_route')
    expect(rebuilt).toContain('ediel_production_reference')
    expect(rebuilt).toContain('gridex_reconcile_brp_days_v1')
    expect(rebuilt).toContain('ediel_answer_review')
    expect(rebuilt).toContain('ediel_outbox_unsent')
    expect(rebuilt).toContain('ediel_contrl_after_resend')
    if (extended) expect(rebuilt).toBe(captured)
    await db.exec(extension)
    expect(await taskCheck()).toBe(rebuilt)
    await expect(db.exec(replyRoute[0])).rejects.toThrow('ediel_reply_route_case_rule_unexpected')
    expect(await taskCheck()).toBe(rebuilt)
  }, 120_000)
})
