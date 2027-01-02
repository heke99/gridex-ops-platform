// Nätägarnas kanal på hela schemat med den riktiga funktionen och två bolag.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { APPROVER, CLIENT_A, CLIENT_B, createNewBusinessDatabase, refusal, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'

let db: PGlite
type Channel = { edielId: string; agreements: string; metering: string; mailAddress: boolean | null }
const channels = async (company: string | null) => (await db.query<{ v: Channel[] | null }>('select public.gridex_grid_owner_channels_v1($1) v', [company])).rows[0].v
const entry = (edielId: string, status = 'candidate', role = 'grid_owner') => ({ edielId, role, status, reasons: [] })
const path = (edielId: string, family: string, status = 'candidate') => ({ edielId, family, status })
let edition = 0
async function publish(routes: unknown[]) {
  const plan = uid(8000 + ++edition)
  const publication = JSON.stringify({ version: 1, routes, entries: [entry('34001'), entry('34002'), entry('34003'), entry('34003', 'candidate', 'electricity_supplier'),
    entry('34004', 'held'), entry('34005', 'candidate', 'electricity_supplier')] })
  await seed(db, `insert into gridex_registry_import.publication_plans(id,decision_id,publication,publication_sha256) select '${plan}','${uid(8500 + edition)}',p,encode(sha256(convert_to(p::text,'UTF8')),'hex') from (select '${publication}'::jsonb p) x;
    insert into gridex_registry_import.electricity_sources(plan_id,file_time,installed_by) values ('${plan}',now()-interval '1 day'+interval '${edition} minutes','${APPROVER}')`)
}
const file = [path('34001', 'PRODAT'), path('34001', 'UTILTS'), path('34002', 'PRODAT', 'held'), path('34002', 'UTILTS'), path('34003', 'UTILTS', 'held'), path('34004', 'PRODAT')]
const contact = (n: number, email: string, company: string | null, type = 'facility_information_request', verified = true) =>
  seed(db, `insert into grid_owner_contact_channels(grid_owner_id,company_id,channel_type,email,is_enabled,is_verified,verified_at,source)
    values ('${uid(9000 + n)}',${company ? `'${company}'` : 'null'},'${type}','${email}',true,${verified},now(),'${company ? 'tenant_override' : 'platform_default'}')`)

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await applyPendingMigrations(db, '20270120680771')
}, 240_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('begin')
  await seed(db, [1, 2, 3, 4, 5].map(n => `insert into grid_owners(id,owner_code,name,ediel_id,is_active,environment,communication_email)
    values ('${uid(9000 + n)}','NAT${n}','Nät ${n}','3400${n}',true,'production','system${n}@nat.example')`).join(';'))
  await publish(file)
})
afterEach(async () => { await db.exec('rollback') })

it('visar elnätägarna i filen med rätt kanal, aldrig poster som filen inte godtar', async () => {
  // Inget certifikat är klart i provet. Kanalen är ändå elektronisk: mejl blir aldrig en tyst reserv.
  expect((await channels(CLIENT_A))!.map(({ edielId, agreements, metering, mailAddress }) => [edielId, agreements, metering, mailAddress])).toEqual([
    ['34001', 'electronic', 'electronic', null], ['34002', 'mail', 'electronic', false], ['34003', 'mail', 'mail', false]])
  expect((await db.query("select 1 from grid_owners where ediel_id in ('34004','34005')")).rows).toHaveLength(2)
})

it('en ny fil med elektronisk väg gäller direkt', async () => {
  await contact(2, 'kontakt@nat.example', null)
  expect((await channels(CLIENT_A))![1]).toMatchObject({ agreements: 'mail', mailAddress: true })
  await publish([...file, path('34002', 'PRODAT')])
  for (const company of [CLIENT_A, CLIENT_B, null]) expect((await channels(company))![1]).toMatchObject({ agreements: 'electronic', metering: 'electronic', mailAddress: null })
})

it('ett bolags egen adress gäller bara det bolaget', async () => {
  await contact(3, 'egen@nat.example', CLIENT_A, 'supplier_switch_manual')
  expect((await channels(CLIENT_A))![2].mailAddress).toBe(true)
  for (const other of [CLIENT_B, null]) expect((await channels(other))![2].mailAddress).toBe(false)
  await contact(3, 'gemensam@nat.example', null)
  for (const all of [CLIENT_A, CLIENT_B, null]) expect((await channels(all))![2].mailAddress).toBe(true)
  expect(JSON.stringify(await channels(CLIENT_A))).not.toContain('@')
})

it('adressen för elektroniska meddelanden, en okontrollerad adress och fel ändamål räknas inte som mejladress', async () => {
  await contact(3, 'system3@nat.example', null)
  await contact(3, 'okontrollerad@nat.example', null, 'supplier_switch_manual', false)
  await contact(3, 'fullmakt@nat.example', null, 'power_of_attorney')
  expect((await channels(CLIENT_A))![2].mailAddress).toBe(false)
})

it('okänt bolag och avsaknad av fil ger inget svar, och bara tjänsten får läsa', async () => {
  expect(await channels(uid(999))).toBeNull()
  for (const role of ['anon', 'authenticated']) expect((await refusal(db, async () => { await db.exec(`set local role ${role}`); await channels(CLIENT_A) }))?.code).toBe('42501')
  await db.exec('set local role service_role')
  expect(await channels(CLIENT_A)).toHaveLength(3)
  await db.exec('reset role')
  await seed(db, 'delete from gridex_registry_import.electricity_sources')
  expect(await channels(CLIENT_A)).toBeNull()
})
