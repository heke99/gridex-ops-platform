// Bolagets nummerserie för fakturor (20261224998700), på hela databasschemat och som service_role.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const A = '98700000-0000-4000-8000-00000000000a', B = '98700000-0000-4000-8000-00000000000b'
const staff = '98700000-0000-4000-8000-0000000000a1'
let db: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows
async function call<T = Record<string, unknown>>(sql: string, values: unknown[]): Promise<T> {
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role`)
  try { return (await rows<{ r: T }>(`select ${sql} r`, values))[0].r } finally { await db.exec('reset role') }
}
const save = (prefix: string, next: number, expected: number | null, { company = A, actor = staff, environment = 'test' } = {}) =>
  call('public.gridex_save_invoice_number_series_v1($1,$2,$3,$4,$5,$6)', [company, actor, environment, prefix, next, expected])
const read = (company = A) => call('public.gridex_read_invoice_number_series_v1($1)', [company])
const environment = (value: string | null) => rows('update public.companies set billing_provider_environment = $2 where id = $1', [A, value])
const issue = async () => {
  const [{ key }] = await rows<{ key: string }>(`select gridex_invoice_groups.qualified_internal_series($1, billing_provider_environment) as key from public.companies where id = $1`, [A])
  return call<string>('public.gridex_next_document_number($1,$2,null)', [A, key])
}
const audit = () => rows(`select actor_user_id, old_values, new_values, metadata->>'environment' as environment from public.audit_logs where company_id = $1 and action = 'invoice_number_series_saved' order by created_at, id`, [A])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  const files = readMigration('20261224998600_invoice_file_delivery_issues_invoices.sql')
  await db.exec(/create function pg_temp\.gridex_patch_v1[\s\S]*?\$patch\$;/.exec(files)![0])
  await db.exec(/select pg_temp\.gridex_patch_v1\('public\.gridex_issue_nordfin_invoice_numbers_v1[\s\S]*?\]\);/.exec(files)![0])
  await db.exec('drop function pg_temp.gridex_patch_v1(text,text[],text[])')
  await db.exec(readMigration('20261224998700_invoice_number_series_by_staff.sql'))
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable as
    $$ select p_actor_user_id = '${staff}' and p_company_id = '${A}' and p_permission = 'billing.settings.manage' $$;`)
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`set session_replication_role = replica; delete from public.audit_logs; delete from public.customer_invoices; delete from public.company_number_sequences; delete from public.companies;
    insert into public.companies(id, name, status, is_active, billing_provider_environment, invoice_export_target_system, billing_settings)
      values ('${A}', 'A', 'active', true, 'test', 'nordfin', '{"payment_terms":{"due_days":30},"invoice_profile":{"id":"p"}}'), ('${B}', 'B', 'active', true, 'test', 'nordfin', '{}');
    set session_replication_role = origin`)
})

describe('bolagets nummerserie för fakturor', () => {
  it('läggs upp en gång, används för nya nummer och loggas; övriga inställningar rörs inte', async () => {
    expect(await read()).toMatchObject({ environment: 'test', series: null, earlier: null, lowestNext: 1 })
    expect(await save('FA', 1001, null)).toMatchObject({ changed: true })
    expect(await issue()).toBe('FA-001001')
    expect(await read()).toMatchObject({ series: { prefix: 'FA', nextNumber: 1002 }, lowestNext: 1002 })
    expect(await save('FA', 1002, 1002)).toMatchObject({ changed: false })
    expect(await audit()).toEqual([expect.objectContaining({ actor_user_id: staff, old_values: null, environment: 'test', new_values: expect.objectContaining({ prefix: 'FA', next_number: 1001 }) })])
    expect((await rows('select billing_settings as s from public.companies where id = $1', [A]))[0].s).toMatchObject({ payment_terms: { due_days: 30 }, invoice_profile: { id: 'p' } })
    expect(await read(B)).toMatchObject({ series: null })
  })

  it('kan höjas och byta förkortning men aldrig sänkas, inte heller vid sidan av funktionen', async () => {
    await save('FA', 1001, null)
    await expect(save('FA', 1000, 1001)).rejects.toThrow('invoice_series_number_lowered')
    await expect(save('NY', 1, 1001)).rejects.toThrow('invoice_series_number_lowered')
    await expect(rows('update public.company_number_sequences set next_number = 5 where company_id = $1', [A])).rejects.toThrow('invoice_series_number_lowered')
    expect(await save('NY', 2000, 1001)).toMatchObject({ changed: true })
    expect(await issue()).toBe('NY-002000')
    // Den som sett ett äldre nummer skriver inte över ett nyare.
    await expect(save('NY', 3000, 2000)).rejects.toThrow('invoice_series_changed')
    expect(await audit()).toHaveLength(2)
  })

  it('börjar över bolagets använda nummer och delar inte förkortning med andra nummer', async () => {
    await db.exec(`set session_replication_role = replica; insert into public.customer_invoices(id, company_id, customer_id, invoice_number, invoice_reference, partner_invoice_reference, status) values
      (gen_random_uuid(), '${A}', gen_random_uuid(), 'GAMMAL-000500', 'GAMMAL-000500', 'P-1', 'sent'), (gen_random_uuid(), '${A}', gen_random_uuid(), '20261234567890', '20261234567890', 'P-2', 'sent'), (gen_random_uuid(), '${B}', gen_random_uuid(), 'X-900', 'X-900', 'P-3', 'sent');
      insert into public.company_number_sequences(company_id, sequence_key, prefix) values ('${A}', 'contract', 'AVT'); set session_replication_role = origin`)
    expect(await read()).toMatchObject({ lowestNext: 501 })
    await expect(save('FA', 500, null)).rejects.toMatchObject({ message: 'invoice_series_number_used', detail: '501' })
    await expect(save('AVT', 600, null)).rejects.toThrow('invoice_series_prefix_taken')
    await expect(save('KR', 600, null)).rejects.toThrow('invoice_series_prefix_taken')
    expect(await save('FA', 501, null)).toMatchObject({ changed: true })
  })

  it('varje miljö har sin egen serie, som fortsätter där den slutade när miljön byts tillbaka', async () => {
    await save('TEST', 1, null); await issue()
    await environment('production')
    expect(await read()).toMatchObject({ environment: 'production', series: null, earlier: null })
    await expect(save('TEST', 1, null, { environment: 'test' })).rejects.toThrow('invoice_series_changed')
    await expect(save('TEST', 1, null, { environment: 'production' })).rejects.toThrow('invoice_series_prefix_taken')
    await save('FA', 1, null, { environment: 'production' })
    expect(await issue()).toBe('FA-000001')
    await environment('test')
    expect(await read()).toMatchObject({ series: null, earlier: { prefix: 'TEST', nextNumber: 2 } })
    await save('TEST', 2, 2)
    expect(await issue()).toBe('TEST-000002')
  })

  it('kräver vald miljö och rätt person i rätt bolag', async () => {
    await expect(save('FA', 1, null, { actor: A })).rejects.toThrow('invoice_series_forbidden')
    await expect(save('FA', 1, null, { company: B })).rejects.toThrow('invoice_series_forbidden')
    await environment(null)
    await expect(save('FA', 1, null)).rejects.toThrow('invoice_series_environment_missing')
    expect(await read()).toMatchObject({ environment: null, series: null })
    for (const role of ['anon', 'authenticated']) {
      expect((await rows(`select has_function_privilege($1, 'public.gridex_save_invoice_number_series_v1(uuid,uuid,text,text,bigint,bigint)', 'execute') as x`, [role]))[0].x).toBe(false)
    }
  })

  it('kortar aldrig ett nummer som är längre än utfyllnaden', async () => {
    await save('FA', 1_000_000, null)
    expect([await issue(), await issue()]).toEqual(['FA-1000000', 'FA-1000001'])
  })
})
