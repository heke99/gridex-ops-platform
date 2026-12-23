// N18 / FK-07 (3): energy mix and invoice information per company, on embedded PostgreSQL with migration 20261231890000
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b'
const admin = '00000000-0000-4000-8000-0000000000a1', viewer = '00000000-0000-4000-8000-0000000000a2'
const year = new Date().getUTCFullYear() - 1
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.companies(id uuid primary key, status text not null);
    create table public.audit_logs(id bigserial, company_id uuid, actor_user_id uuid, actor_type text, entity_type text, entity_id text,
      action text, old_values jsonb, new_values jsonb, metadata jsonb, resource_type text, resource_id text);
    create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql as $$
      select a='${admin}' and c in ('${A}','00000000-0000-4000-8000-00000000000c') and p='billing.settings.manage' $$;
    insert into public.companies values ('${A}','active'),('${B}','active'),('00000000-0000-4000-8000-00000000000c','paused');`)
  await db.exec(readFileSync('supabase/migrations/20261231890000_company_invoice_information.sql', 'utf8'))
}, 60_000)
afterAll(() => db?.close())
beforeEach(() => db.exec('delete from public.audit_logs; delete from public.company_energy_mixes; delete from public.company_invoice_information'))

const mix = { no_sales: false, renewable_percent: 49.5, nuclear_percent: 30, fossil_percent: 20.5, co2_g_per_kwh: 150.4, nuclear_waste_g_per_kwh: 0.801, guarantees_of_origin_percent: 60, disclosure_basis: 'guarantees_of_origin', source: 'Annullerade ursprungsgarantier' }
const saveMix = async (company: string, actor: string, revision: number, values: unknown, y = year) => (await db.query<{ r: { revision: number; changed: boolean } }>(
  'select public.gridex_save_company_energy_mix_v1($1,$2,$3,$4,$5::jsonb) r', [company, actor, y, revision, JSON.stringify(values)])).rows[0].r
const saveInfo = async (company: string, actor: string, revision: number, values: unknown) => (await db.query<{ r: { revision: number; changed: boolean } }>(
  'select public.gridex_save_company_invoice_information_v1($1,$2,$3,$4::jsonb) r', [company, actor, revision, JSON.stringify(values)])).rows[0].r
const audits = async () => (await db.query<Record<string, unknown>>('select company_id,actor_user_id,action,old_values,new_values from public.audit_logs order by id')).rows

describe('company energy mix', () => {
  it('saves, versions and audits; an identical save writes nothing', async () => {
    expect(await saveMix(A, admin, 0, mix)).toEqual({ revision: 1, changed: true })
    expect(await saveMix(A, admin, 1, mix)).toEqual({ revision: 1, changed: false })
    expect(await saveMix(A, admin, 1, { ...mix, co2_g_per_kwh: 100 })).toEqual({ revision: 2, changed: true })
    const log = await audits()
    expect(log).toHaveLength(2)
    expect(log[1]).toMatchObject({ company_id: A, actor_user_id: admin, action: 'company_energy_mix_saved', old_values: { co2_g_per_kwh: 150.4 }, new_values: { co2_g_per_kwh: 100, revision: 2 } })
  })

  it('refuses other companies, other actors, paused companies and stale forms without writing', async () => {
    await expect(saveMix(B, admin, 0, mix)).rejects.toMatchObject({ message: 'invoice_information_permission_denied' })
    await expect(saveMix(A, viewer, 0, mix)).rejects.toMatchObject({ message: 'invoice_information_permission_denied' })
    await expect(saveMix('00000000-0000-4000-8000-00000000000c', admin, 0, mix)).rejects.toMatchObject({ message: 'invoice_information_company_not_operational' })
    await saveMix(A, admin, 0, mix)
    await expect(saveMix(A, admin, 0, { ...mix, co2_g_per_kwh: 1 })).rejects.toMatchObject({ message: 'invoice_information_revision_conflict' })
    expect(await audits()).toHaveLength(1)
  })

  it.each([
    [{ ...mix, fossil_percent: 40 }], [{ ...mix, co2_g_per_kwh: null }], [{ ...mix, nuclear_waste_g_per_kwh: -1 }], [{ ...mix, source: ' ' }],
    [{ ...mix, renewable_percent: '49.5' }], [{ ...mix, no_sales: true }], [{ ...mix, extra: 1 }], [{ ...mix, guarantees_of_origin_percent: null }], [{ ...mix, guarantees_of_origin_percent: 101 }],
    [{ ...mix, disclosure_basis: null }], [{ ...mix, disclosure_basis: 'own' }], [{ ...mix, disclosure_basis: 'residual_mix' }], [{ ...mix, guarantees_of_origin_percent: 0 }],
  ])('refuses invalid values %j', async (values) => {
    await expect(saveMix(A, admin, 0, values)).rejects.toMatchObject({ message: 'invoice_information_invalid' })
  })

  it('saves the residual mix as the company\'s choice', async () => {
    expect(await saveMix(A, admin, 0, { ...mix, disclosure_basis: 'residual_mix', guarantees_of_origin_percent: 0 })).toEqual({ revision: 1, changed: true })
  })

  it('refuses a year that has not ended and accepts a year without sales', async () => {
    await expect(saveMix(A, admin, 0, mix, year + 1)).rejects.toMatchObject({ message: 'invoice_information_invalid' })
    expect(await saveMix(A, admin, 0, { no_sales: true, source: 'Ingen försäljning' })).toEqual({ revision: 1, changed: true })
  })
})

describe('company invoice information', () => {
  it('saves, versions and audits, and refuses an average without its basis', async () => {
    const values = { other_services: 'Inga', compensation_terms: 'Återbetalas', average_consumer_kwh: 20000, average_business_kwh: null, average_user_basis: 'Källa' }
    expect(await saveInfo(A, admin, 0, values)).toEqual({ revision: 1, changed: true })
    expect(await saveInfo(A, admin, 1, values)).toEqual({ revision: 1, changed: false })
    await expect(saveInfo(A, admin, 1, { ...values, average_user_basis: '' })).rejects.toMatchObject({ message: 'invoice_information_invalid' })
    await expect(saveInfo(A, admin, 1, { ...values, average_consumer_kwh: 1.5 })).rejects.toMatchObject({ message: 'invoice_information_invalid' })
    await expect(saveInfo(B, admin, 0, values)).rejects.toMatchObject({ message: 'invoice_information_permission_denied' })
    expect(await audits()).toHaveLength(1)
  })
})

it('is closed to anon and authenticated, and written only through the commands', async () => {
  for (const table of ['company_energy_mixes', 'company_invoice_information']) {
    const { rows } = await db.query<Record<string, boolean>>(`select relrowsecurity rls, has_table_privilege('anon',oid,'select') a, has_table_privilege('authenticated',oid,'select') b,
      has_table_privilege('service_role',oid,'select') s, has_table_privilege('service_role',oid,'insert,update,delete') w from pg_class where oid=('public.'||$1)::regclass`, [table])
    expect(rows[0]).toEqual({ rls: true, a: false, b: false, s: true, w: false })
  }
  const { rows } = await db.query<{ n: number }>(`select count(*)::int n from pg_proc p, unnest(array['anon','authenticated']) r
    where p.proname like 'gridex_save_company_%' and has_function_privilege(r,p.oid,'execute')`)
  expect(rows[0].n).toBe(0)
})
