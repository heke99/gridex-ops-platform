// r443: E20
// Rad 194: återkallelsens juridiska tid och källa, och fördröjningen till att systemet
// stoppade åtkomsten. Ordinarie tjänst: riktig rutt, riktig vakt, riktig administration och
// riktiga databasfunktioner ur supabase/schema.sql plus framåtmigreringen, i PGlite.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { revocationDelaySeconds } from '@/lib/ediel/services/administration'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { applyForwardMigration } from './helpers/forwardMigration'
import { applyProtectedCustomerRegister } from './helpers/protectedCustomerRegister'

const MIGRATION = readFileSync('supabase/migrations/20261223400000_ediel_grant_revocation_legal_time.sql', 'utf8')
const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const provider = id(1), beneficiary = id(2), otherBeneficiary = id(3), stranger = id(4)
const operator = id(11), strangerAdmin = id(12), role = id(13)
const assignment = id(21), otherAssignment = id(22), permission = id(23), otherPermission = id(24), link = id(25), otherLink = id(26), customer = id(27)
/** Två tillstånd för samma mottagare (olika objekt och period) och ett för en annan motpart. */
const grant = id(31), siblingGrant = id(32), otherGrant = id(33)

let POST: typeof import('@/app/api/ediel/services/commands/route').POST
let GET: typeof import('@/app/api/ediel/services/commands/route').GET

beforeAll(async () => {
  await stack.start(async db => {
    await applyForwardMigration(db, '20261223400000_ediel_grant_revocation_legal_time')
    // Omkörning är tillåten. Den rullas tillbaka, så att senare migreringars kroppar i schema.sql står kvar.
    await db.exec('begin'); await db.exec(MIGRATION); await db.exec('rollback')
    await applyProtectedCustomerRegister(db)
    await db.exec(`set session_replication_role = replica;
insert into public.companies(id, name, status) values ('${provider}', 'Tjänstebolaget', 'active'), ('${beneficiary}', 'Mottagaren', 'active'), ('${otherBeneficiary}', 'Annan motpart', 'active'), ('${stranger}', 'Utomstående', 'active');
insert into auth.users(id, email_confirmed_at) values ('${operator}', now()), ('${strangerAdmin}', now());
insert into public.user_profiles(id, user_status) values ('${operator}', 'active'), ('${strangerAdmin}', 'active');
insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values
  ('${provider}', '${operator}', 'admin', 'active', true, now()), ('${stranger}', '${strangerAdmin}', 'admin', 'active', true, now());
insert into public.roles(id, key, name, scope) values ('${role}', 'company_admin', 'Bolagsadmin', 'company');
insert into public.permissions(key, name, is_active) values ('metering.read', 'Läs', true), ('metering.write', 'Skriv', true) on conflict do nothing;
insert into public.role_permissions(role_id, role_key, permission_id, permission_key) select '${role}', 'company_admin', id, key from public.permissions where key in ('metering.read', 'metering.write');
insert into public.user_roles(user_id, company_id, role, role_id) values ('${operator}', '${provider}', 'company_admin', '${role}'), ('${strangerAdmin}', '${stranger}', 'company_admin', '${role}');
insert into public.ediel_service_assignments(id, company_id, beneficiary_company_id, provider_actor_id, actor_profile_id, customer_id, dso_actor_id, environment, mode, purpose, object_ids, product_ids, field_sets, data_start, valid_from, status)
  select a.id::uuid, '${provider}', a.b::uuid, '${id(41)}', '${id(42)}', '${customer}', '${id(43)}', 'production', 'V', 'analys', array['735999000000000001','735999000000000002'], array['P'], array['quantity'], '2026-01-01', '2026-01-01', 'active'
  from (values ('${assignment}', '${beneficiary}'), ('${otherAssignment}', '${otherBeneficiary}')) a(id, b);
insert into public.metering_permissions(id, company_id, customer_id, status) values ('${permission}', '${provider}', '${customer}', 'approved'), ('${otherPermission}', '${provider}', '${customer}', 'approved');
insert into public.ediel_assignment_permission_links(id, company_id, assignment_id, permission_id) values ('${link}', '${provider}', '${assignment}', '${permission}'), ('${otherLink}', '${provider}', '${otherAssignment}', '${otherPermission}');
set session_replication_role = origin;`)
  })
  ;({ POST, GET } = await import('@/app/api/ediel/services/commands/route'))
}, 600_000)
afterAll(async () => { await stack.stop() })
beforeEach(async () => {
  stack.unsupported.length = 0
  stack.signIn(operator, provider)
  await stack.db().exec(`set session_replication_role = replica;
delete from public.ediel_grant_revocation_bases; delete from public.ediel_data_access_grants; delete from public.ediel_service_history; delete from public.audit_logs;
insert into public.ediel_data_access_grants(id, company_id, beneficiary_company_id, assignment_id, permission_link_id, object_ids, product_ids, fields, purpose, data_start, data_end, valid_from, status) values
  ('${grant}', '${provider}', '${beneficiary}', '${assignment}', '${link}', array['735999000000000001'], array['P'], array['quantity'], 'analys', '2026-01-01', '2026-07-01', '2026-01-01', 'active'),
  ('${siblingGrant}', '${provider}', '${beneficiary}', '${assignment}', '${link}', array['735999000000000002'], array['P'], array['quantity'], 'analys', '2026-07-01', '2027-01-01', '2026-01-01', 'active'),
  ('${otherGrant}', '${provider}', '${otherBeneficiary}', '${otherAssignment}', '${otherLink}', array['735999000000000001'], array['P'], array['quantity'], 'analys', '2026-01-01', '2026-07-01', '2026-01-01', 'active');
set session_replication_role = origin;`)
})

type Grant = { id: string; status: string; version: number; revoked_at: string | null; basis: { company_id: string; effective_at: string; source_reference: string; recorded_by: string } | null }
const grants = async () => Object.fromEntries((await stack.db().query<{ row: Grant }>(`select to_jsonb(g) || jsonb_build_object('basis', (select to_jsonb(b) from public.ediel_grant_revocation_bases b where b.grant_id = g.id)) as row
  from public.ediel_data_access_grants g order by id`)).rows.map(({ row }) => [row.id, row]))
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
const revoke = async (fields?: Record<string, unknown>, over: Record<string, unknown> = {}) => {
  const response = await POST(new NextRequest('https://ops.example.test/api/ediel/services/commands', { method: 'POST',
    body: JSON.stringify({ action: 'revoke_grant', commandId: randomUUID(), assignmentId: assignment, expectedVersion: 1, grantId: grant, expectedGrantVersion: 1, ...(fields ? { fields } : {}), ...over }) }))
  return { status: response.status, body: await response.json() as Record<string, unknown> }
}
const basis = (hours: number, reference = 'Återkallelse 2026-12-20, handling 4711') => ({ revocation_effective_at: hoursAgo(hours), revocation_source_reference: reference })

describe('E20 återkallelsens juridiska tid', { timeout: 30_000 }, () => {
  it('sparar juridisk tid och källa på rätt tillstånd och visar fördröjningen till systemstoppet', async () => {
    const given = basis(26)
    const { status, body } = await revoke(given)
    expect(status).toBe(200)
    const after = await grants()
    expect(body).toMatchObject({ status: 'revoked', grantId: grant, accessGranted: false, revocationSourceReference: given.revocation_source_reference })
    expect(Date.parse(String(body.revocationEffectiveAt))).toBe(Date.parse(given.revocation_effective_at))
    // 26 timmar mellan juridisk tid och systemstopp (några sekunders körtid tillåts).
    expect(body.revocationDelaySeconds).toBeGreaterThanOrEqual(26 * 3600)
    expect(body.revocationDelaySeconds).toBeLessThan(26 * 3600 + 60)
    expect(after[grant]).toMatchObject({ status: 'revoked', version: 2, basis: { company_id: provider, source_reference: given.revocation_source_reference, recorded_by: operator } })
    expect(Date.parse(after[grant].basis!.effective_at)).toBe(Date.parse(given.revocation_effective_at))
    expect(Date.parse(after[grant].revoked_at!)).toBeGreaterThan(Date.parse(given.revocation_effective_at))
    // Samma mottagares andra objekt och period, och den andra motparten, är orörda.
    for (const other of [siblingGrant, otherGrant]) expect(after[other]).toMatchObject({ status: 'active', version: 1, revoked_at: null, basis: null })
    expect(stack.unsupported).toEqual([])
  })

  it('uppdragets läsning visar tillstånd, objekt, period, motpart, tider, källa och fördröjning, med historik', async () => {
    const given = basis(2)
    await revoke(given)
    const response = await GET(new NextRequest(`https://ops.example.test/api/ediel/services/commands?assignmentId=${assignment}`))
    expect(response.status).toBe(200)
    const read = await response.json() as { grants: Record<string, unknown>[]; history: { entity_id: string; before_record: Grant; after_record: Grant }[] }
    const [shown] = read.grants.filter(row => row.id === grant)
    expect(shown).toMatchObject({ company_id: provider, beneficiary_company_id: beneficiary, object_ids: ['735999000000000001'], status: 'revoked', revocation_source_reference: given.revocation_source_reference, revocation_recorded_by: operator })
    expect(Date.parse(String(shown.revocation_effective_at))).toBe(Date.parse(given.revocation_effective_at))
    expect([Date.parse(String(shown.data_start)), Date.parse(String(shown.data_end))]).toEqual([Date.parse('2026-01-01T00:00:00Z'), Date.parse('2026-07-01T00:00:00Z')])
    expect(Math.abs(Number(shown.revocation_delay_seconds) - 2 * 3600)).toBeLessThan(60)
    expect(read.grants.find(row => row.id === siblingGrant)).not.toHaveProperty('revocation_delay_seconds')
    const [change] = read.history.filter(row => row.entity_id === grant)
    expect([change.before_record.status, change.after_record.status]).toEqual(['active', 'revoked'])
  })

  it('åtkomsten stoppas även utan juridisk tid; den registreras i efterhand utan att stopptiden ändras och kan sedan inte bytas', async () => {
    const stopped = await revoke()
    expect(stopped.status).toBe(200)
    expect(stopped.body).toMatchObject({ status: 'revoked', revocationEffectiveAt: null, revocationSourceReference: null, revocationDelaySeconds: null })
    const first = (await grants())[grant]
    const given = basis(5)
    const registered = await revoke(given, { expectedGrantVersion: 2 })
    expect(registered.status).toBe(200)
    const second = (await grants())[grant]
    expect([second.revoked_at, second.version, second.basis?.source_reference]).toEqual([first.revoked_at, 2, given.revocation_source_reference])
    expect(registered.body.revocationDelaySeconds).toBe(revocationDelaySeconds(first.revoked_at, given.revocation_effective_at))
    // Samma uppgifter igen ändrar inget; andra uppgifter nekas.
    expect((await revoke(given, { expectedGrantVersion: 2 })).status).toBe(200)
    expect((await revoke(basis(9), { expectedGrantVersion: 2 })).status).toBe(403)
    expect((await revoke({ ...given, revocation_source_reference: 'En annan handling' }, { expectedGrantVersion: 2 })).status).toBe(403)
    expect((await grants())[grant]).toEqual(second)
    // Att köra om utan uppgifter tömmer dem inte.
    expect((await revoke(undefined, { expectedGrantVersion: 2 })).status).toBe(200)
    expect((await grants())[grant]).toEqual(second)
  })

  it.each<[string, Record<string, unknown>, number]>([
    ['bara tidpunkt', { revocation_effective_at: '2026-12-01T00:00:00Z' }, 400],
    ['bara källa', { revocation_source_reference: 'Handling' }, 400],
    ['tidpunkt utan tidszon', { revocation_effective_at: '2026-12-01T00:00:00', revocation_source_reference: 'Handling' }, 400],
    ['tom källa', { revocation_effective_at: '2026-12-01T00:00:00Z', revocation_source_reference: '   ' }, 400],
    ['egen systemtid', { revocation_effective_at: '2026-12-01T00:00:00Z', revocation_source_reference: 'Handling', revoked_at: '2026-01-01T00:00:00Z' }, 400],
    ['framtida tidpunkt', { revocation_effective_at: '2999-01-01T00:00:00Z', revocation_source_reference: 'Handling' }, 403],
  ])('nekar %s och ändrar inget', async (_name, fields, status) => {
    const before = await grants()
    expect((await revoke(fields)).status).toBe(status)
    expect(await grants()).toEqual(before)
  })

  it('databasen själv kräver båda uppgifterna med tidszon, och tabellen nås bara av tjänsten', async () => {
    const command = (fields: Record<string, unknown>) => stack.db().query(`select public.ediel_service_administration_command_v1($1, $2, $3::jsonb)`, [provider, operator,
      JSON.stringify({ action: 'revoke_grant', commandId: randomUUID(), assignmentId: assignment, expectedVersion: 1, grantId: grant, expectedGrantVersion: 1, fields })])
    for (const fields of [{ revocation_effective_at: '2026-12-01T00:00:00Z' }, { revocation_effective_at: '2026-12-01T00:00:00', revocation_source_reference: 'x' }, { revocation_effective_at: null, revocation_source_reference: 'x' }])
      await expect(command(fields)).rejects.toThrow('ediel_grant_revocation_basis_required')
    await expect(command({ revocation_effective_at: '2999-01-01T00:00:00Z', revocation_source_reference: 'x' })).rejects.toThrow('ediel_grant_revocation_time_not_reached')
    expect((await stack.db().query(`select r.rolname as role, has_table_privilege(r.rolname, 'public.ediel_grant_revocation_bases', 'select') as read,
      has_table_privilege(r.rolname, 'public.ediel_grant_revocation_bases', 'insert, update, delete') as write from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role') order by 1`)).rows)
      .toEqual([{ role: 'anon', read: false, write: false }, { role: 'authenticated', read: false, write: false }, { role: 'service_role', read: true, write: false }])
    expect((await stack.db().query<{ anon: boolean; user: boolean; service: boolean }>(`select has_function_privilege('anon', f, 'execute') anon, has_function_privilege('authenticated', f, 'execute') as user,
      has_function_privilege('service_role', f, 'execute') service from (select 'public.ediel_service_administration_command_v1(uuid,uuid,jsonb)'::text f) x`)).rows).toEqual([{ anon: false, user: false, service: true }])
  })

  it('tillståndets rad och kolumner är oförändrade, så sparade bevis och fingeravtryck över dem gäller fortfarande', async () => {
    const columns = async () => (await stack.db().query<{ name: string }>(`select column_name as name from information_schema.columns where table_schema = 'public' and table_name = 'ediel_data_access_grants' order by ordinal_position`)).rows.map(row => row.name)
    const captured = /CREATE TABLE public\.ediel_data_access_grants \(\n([\s\S]*?)\n\);/.exec(readFileSync('supabase/schema.sql', 'utf8'))![1]
      .split('\n').map(line => line.trim().split(' ')[0]).filter(name => name !== 'CONSTRAINT')
    expect(await columns()).toEqual(captured)
    await revoke(basis(3))
    expect(Object.keys((await stack.db().query<{ row: object }>('select to_jsonb(g) as row from public.ediel_data_access_grants g where id = $1', [grant])).rows[0].row).sort()).toEqual([...captured].sort())
  })

  it('ett annat bolag kan inte registrera något och nekandet loggas utan källtexten', async () => {
    stack.signIn(strangerAdmin, stranger)
    const before = await grants()
    expect((await revoke(basis(1, 'Hemlig handling'))).status).toBe(403)
    expect(await grants()).toEqual(before)
    const { rows } = await stack.db().query<Record<string, unknown>>(`select company_id, actor_user_id, entity_id, metadata->>'reason' reason, metadata::text as text from public.audit_logs`)
    expect(rows).toEqual([{ company_id: stranger, actor_user_id: strangerAdmin, entity_id: assignment, reason: expect.stringMatching(/^sqlstate_P0002$/), text: expect.not.stringContaining('Hemlig') }])
  })
})
