import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { functionDdl, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'
import { platformAdminCheckDdl } from './helpers/platformAdminCheck'
import { POST } from '@/app/api/platform/energy/import/grid-areas/route'
import { resolveEnergyContext } from '@/lib/energy/resolver'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), actor: vi.fn(), event: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.actor }))
vi.mock('@/lib/energy/canonicalEnergyEvents', () => ({ recordCanonicalEnergyEvent: io.event }))

const db = new PGlite()
const id = (n: number) => '76000000-0000-4000-8000-' + String(n).padStart(12, '0')
const admin = id(1)
const ordinary = id(2)
const first = { grid_area_code: 'ZA1', grid_owner_name: 'Nordnät', grid_area_name: 'Norr', price_area: 'SE1' }
const replacement = { gridAreaCode: 'za1', gridOwnerName: 'Södernät', priceArea: 'se2' }
const extra = { natomradeskod: 'ZA2', elnatsforetag: 'Södernät', elomrade: 'SE3' }
const oldStamp = '2025-02-02T00:00:00Z'
const newStamp = '2025-02-04T00:00:00Z'

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE service_role; CREATE ROLE authenticated; CREATE ROLE anon;
    ${platformAdminCheckDdl()}
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
      SELECT current_setting('request.jwt.claim.role',true)
    $$;
    ${tableDdl('public.platform_grid_owners')}
    ${tableDdl('public.platform_grid_areas')}
    ${tableIndexes('public.platform_grid_owners').join('\n')}
    ${functionDdl('public.gridex_grid_owner_name_key')}
    ${functionDdl('public.gridex_import_grid_area_master_row')}
    -- No published register in this fixture. The real locked graph and
    -- published register are covered by ediel-settle-registry-grid-owners.
    CREATE SCHEMA gridex_registry_import;
    CREATE FUNCTION gridex_registry_import.lock_import_graph_v1() RETURNS void LANGUAGE plpgsql
      AS $$ BEGIN LOCK TABLE public.admin_users IN SHARE ROW EXCLUSIVE MODE; END $$;
    CREATE FUNCTION gridex_registry_import.registry_electricity_owners_v1() RETURNS TABLE(owner_id uuid)
      LANGUAGE sql AS $$ SELECT null::uuid WHERE false $$;
    INSERT INTO auth.users(id) VALUES ('${admin}'),('${ordinary}');
    INSERT INTO public.user_profiles(id) VALUES ('${admin}'),('${ordinary}');
    INSERT INTO public.admin_users(user_id,role) VALUES ('${admin}','platform_admin');
    ${readMigration('20270120680700_grid_area_documents.sql')}
  `)
  io.actor.mockResolvedValue({ userId: admin })
  io.rpc.mockImplementation(async (name, args) => {
    expect(name).toBe('gridex_import_grid_area_document_v1')
    try {
      const data = await db.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role='service_role'")
        return (
          await tx.query<{ receipt: unknown }>('SELECT public.gridex_import_grid_area_document_v1($1,$2,$3) receipt', [
            args.p_actor_user_id,
            args.p_generated_at,
            JSON.stringify(args.p_rows),
          ])
        ).rows[0].receipt
      })
      return { data, error: null }
    } catch (error) {
      return { error, data: null }
    }
  })
  // Only the PostgREST transport and the customer's private lookup receipt are
  // simulated. The master lookup and both sides of its join read the SQL rows.
  io.from.mockImplementation((table) => {
    const filters = new Map<string, unknown>()
    return {
      select() {
        return this
      },
      eq(key: string, value: unknown) {
        filters.set(key, value)
        return this
      },
      insert() {
        expect(table).toBe('customer_site_resolution')
        return this
      },
      async single() {
        return { data: { id: id(7) }, error: null }
      },
      async maybeSingle() {
        if (table === 'platform_grid_owners') {
          return {
            data: (
              await db.query('SELECT ops_grid_owner_id FROM public.platform_grid_owners WHERE id=$1', [
                filters.get('id'),
              ])
            ).rows[0],
            error: null,
          }
        }
        expect(table).toBe('platform_grid_areas')
        return {
          data: (
            await db.query(
              `SELECT a.*,to_jsonb(o) platform_grid_owners FROM public.platform_grid_areas a
          LEFT JOIN public.platform_grid_owners o ON o.id=a.grid_owner_id
          WHERE a.grid_area_code=$1 AND a.is_active=$2`,
              [filters.get('grid_area_code'), filters.get('is_active')],
            )
          ).rows[0],
          error: null,
        }
      },
    }
  })
})
afterAll(() => db.close())

async function upload(generated_at: string | undefined, rows: unknown[]) {
  return POST(new Request('https://unit.invalid/', { method: 'POST', body: JSON.stringify({ generated_at, rows }) }))
}

it('makes a new area and owner change visible in three companies without replacing the old receipt', async () => {
  const companies = [id(10), id(11), id(12)]
  const lookup = (companyId: string, gridAreaCode: string) => resolveEnergyContext({ companyId, gridAreaCode })
  expect((await upload(undefined, [first])).status).toBe(422)
  const original = await (await upload(oldStamp, [first])).json()
  expect(original.ok).toBe(true)
  for (const company of companies) {
    expect(await lookup(company, 'ZA1')).toMatchObject({
      gridOwnerName: 'Nordnät',
      priceArea: 'SE1',
      automationAllowed: false,
    })
  }
  const changed = await (await upload(newStamp, [replacement, extra])).json()
  expect(changed).toMatchObject({ ok: true, seen: 2 })
  expect(changed.result[0].id).toBe(original.result[0].id)
  expect(await (await upload(newStamp, [replacement, extra])).json()).toEqual(changed)
  expect((await upload('2025-02-04T01:00:00+01:00', [first])).status).toBe(409)
  expect((await upload(oldStamp, [first])).status).toBe(409)
  expect((await upload('2025-02-03T00:00:00Z', [{ ...extra, natomradeskod: 'ZA3' }])).status).toBe(409)
  for (const company of companies) {
    expect(await lookup(company, 'ZA1')).toMatchObject({
      gridOwnerName: 'Södernät',
      priceArea: 'SE2',
      automationAllowed: false,
    })
    expect(await lookup(company, 'ZA2')).toMatchObject({
      gridOwnerName: 'Södernät',
      priceArea: 'SE3',
      automationAllowed: false,
    })
  }
  expect(io.event.mock.calls.map(([record]) => record.companyId)).toEqual([
    ...companies,
    ...companies.flatMap((c) => [c, c]),
  ])
  expect(
    (
      await db.query(`SELECT source_rows->0->>'owner' owner,prior_areas->0->>'grid_owner_name' previous
    FROM gridex_area_register.documents ORDER BY generated_at`)
    ).rows,
  ).toEqual([
    { owner: 'Nordnät', previous: null },
    { owner: 'Södernät', previous: 'Nordnät' },
  ])
  expect((await db.query('SELECT count(*)::int n FROM public.platform_grid_owners')).rows).toEqual([{ n: 2 }])
})

it('rejects invalid rows, a future stamp and a failure on the second write without any partial import', async () => {
  const stamp = '2025-03-01T00:00:00Z'
  expect((await upload('2999-01-01T00:00:00Z', [first])).status).toBe(422)
  expect((await upload(stamp, [first, null])).status).toBe(422)
  expect((await upload(stamp, [first, replacement])).status).toBe(422)
  await db.exec("ALTER TABLE public.platform_grid_areas ADD CHECK (grid_area_code<>'ZZZ')")
  expect(
    (
      await upload(stamp, [
        { ...first, grid_area_code: 'ZYX' },
        { ...first, grid_area_code: 'ZZZ' },
      ])
    ).status,
  ).toBe(500)
  expect((await db.query("SELECT FROM public.platform_grid_areas WHERE grid_area_code IN ('ZYX','ZZZ')")).rows).toEqual(
    [],
  )
})

it('requires the service and a current administrator, including on replay, and hides private history', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const result = await db.query(
      `SELECT has_function_privilege($1,'public.gridex_import_grid_area_document_v1(uuid,timestamptz,jsonb)','execute') allowed,
      has_table_privilege($1,'gridex_area_register.documents','select,update,delete,insert') direct`,
      [role],
    )
    expect(result.rows).toEqual([{ allowed: role === 'service_role', direct: false }])
  }
  io.actor.mockResolvedValueOnce({ userId: ordinary })
  expect((await upload(newStamp, [replacement, extra])).status).toBe(403)
  expect(io.rpc.mock.lastCall?.[1].p_actor_user_id).toBe(ordinary)
  await db.exec('UPDATE public.admin_users SET is_active=false')
  expect((await upload(newStamp, [replacement, extra])).status).toBe(403)
})
