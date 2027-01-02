// Ett ställe för nätägarens uppgifter: datum i svensk tid, samma värde för alla bolag och framtida bolag.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { gridOwnerAddressAction, type AddressState } from '@/app/admin/network-owners/address-actions'
import GridOwnerAddressPanel from '@/app/admin/network-owners/GridOwnerAddressPanel'
import { applyGridOwnerAddresses, checkPlannedReceivingAddresses, plannedCertificateResult, readGridOwnerAddresses } from '@/lib/actor-registry/gridOwnerAddresses'
import { findGridOwnerManualContact } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { renderAlarmMail } from '@/lib/ediel/operations/alarmMail'
import { seed } from './helpers/newBusinessGateDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const port = vi.hoisted(() => ({ client: null as ReturnType<typeof pgliteServiceClient> | null, who: vi.fn(), lookup: vi.fn(), complete: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.client } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: port.who }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ lookupPlannedAddressDirectory: port.lookup }))
vi.mock('@/lib/ediel/security/recipientAddressChange', () => ({ completePlannedAddressChange: port.complete }))

const MIGRATION = '20270120680780_planned_grid_owner_address.sql'
const admin = randomUUID(), platform = randomUUID(), staff = randomUUID(), a = randomUUID(), b = randomUUID()
let db: PGlite, n = 0
const all = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
const one = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await all<T>(sql, args))[0]
const day = async (offset: number) => (await one<{ d: string }>(`select ((now() at time zone 'Europe/Stockholm')::date+$1::int)::text d`, [offset])).d
const empty: AddressState = { ownerId: null, view: null, ok: true, message: null }
const act = (values: Record<string, string>) => { const form = new FormData(); for (const [k, v] of Object.entries(values)) form.set(k, v); return gridOwnerAddressAction(empty, form) }
const mailTo = async (companyId: string, gridOwnerId: string, channelType = 'facility_information_request') => (await findGridOwnerManualContact({ companyId, gridOwnerId, channelType }))?.email
const change = (id: string) => one('select * from gridex_grid_owner_address.changes where id=$1', [id])
/** Flyttar datumet som om tiden hade gått. */
const moved = (id: string, offset: number) => seed(db, `update gridex_grid_owner_address.changes set valid_from=(now() at time zone 'Europe/Stockholm')::date+(${offset}) where id='${id}'`)

async function owner(mail: string | null = 'gammal') {
  const id = randomUUID(), k = ++n, ediel = String(60000 + k), address = mail && `${mail}${k}@kontakt.test`
  await seed(db, `insert into grid_owners(id,name,owner_code,ediel_id,contact_name,phone,city) values ('${id}','Nät ${k}','${ediel}','${ediel}','Tidigare person','08-100 00','Ort');
    ${address ? `insert into grid_owner_contact_channels(grid_owner_id,channel_type,email,is_enabled,is_verified,verified_at,source)
      select '${id}',t,'${address}',true,true,now(),'platform_default' from unnest(array['facility_information_request','power_of_attorney']) t;` : ''}`)
  return { id, ediel, address, next: `ny${k}@kontakt.test` }
}
/** Nätägaren i den registerfil som gäller. */
async function inRegistry(x: { id: string; ediel: string }, address: string, actor: string = randomUUID(), fresh = true) {
  const sha = randomUUID().replaceAll('-', '').repeat(2), plan = randomUUID(), decision = randomUUID()
  // Som importen: samma adress i en ny fil använder samma rad.
  const known = await one<{ id: string }>('select id from platform_actor_routes where actor_id=$1 and communication_address=$2', [actor, address]), route = known?.id ?? randomUUID()
  await seed(db, `${fresh ? `insert into platform_market_actors(id,name,status,match_status) values ('${actor}','Nät','active','verified');
    update grid_owners set platform_market_actor_id='${actor}',communication_email='${address}' where id='${x.id}';` : `update platform_actor_routes set status='needs_review',is_verified=false where actor_id='${actor}';
    delete from gridex_registry_import.route_market_current where route_id in (select id from platform_actor_routes where actor_id='${actor}');`}
    ${known ? `update platform_actor_routes set status='active',is_verified=true where id='${route}'` : `insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,communication_type,communication_address,party_id,interchange_party_id,registry_market)
      values ('${route}','${actor}','production','PRODAT','active',true,'smtp','${address}','${x.ediel}','${x.ediel}','EL')`};
    insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result,created_at)
      values ('${sha}',repeat('a',64),'x','companies_xml','${admin}',gen_random_uuid(),gen_random_uuid(),'{"errors":0}',clock_timestamp());
    insert into gridex_registry_import.xml_file_decisions(id,preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at) values ('${decision}',gen_random_uuid(),'${admin}','${sha}',repeat('a',64),repeat('a',64),clock_timestamp());
    insert into gridex_registry_import.publication_plans(id,decision_id,publication,publication_sha256) values ('${plan}','${decision}','{"version":1}',encode(sha256(convert_to('{"version": 1}','UTF8')),'hex'));
    insert into gridex_registry_import.electricity_sources(plan_id,file_time,installed_by) values ('${plan}',clock_timestamp(),'${admin}');
    insert into gridex_registry_import.route_market_current(route_id,source_sha256) values ('${route}','${sha}')`)
  return actor
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await applyPendingMigrations(db, MIGRATION)
  await applyForwardMigration(db, MIGRATION)
  port.client = pgliteServiceClient(() => db)
  // Som i driften: tjänstens anrop har sin roll i anropets uppgifter.
  await db.query(`select set_config('request.jwt.claims','{"role":"service_role"}',false)`)
  await db.exec(`insert into auth.users(id,email) values ('${admin}','a@prov.test'),('${platform}','p@prov.test'),('${staff}','s@prov.test');
    insert into user_profiles(id,email,full_name,user_status) values ('${admin}','a@prov.test','Prov Superadmin','active'),('${platform}','p@prov.test','Prov Plattform','active'),('${staff}','s@prov.test','Prov Bolag','active');
    insert into admin_users(user_id,role,is_active) values ('${admin}','super_admin',true),('${platform}','platform_admin',true);`)
  await seed(db, `insert into companies(id,name,status,is_active) values ('${a}','Bolag A','active',true),('${b}','Bolag B','active',true);
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values ('${a}','${staff}','admin','active',true,now())`)
}, 300_000)
beforeEach(() => {
  port.who.mockReset().mockResolvedValue({ userId: admin, roles: ['super_admin'] })
  port.lookup.mockReset(); port.complete.mockReset().mockResolvedValue(null)
})
afterAll(async () => { await db?.close() })

it('gäller från datumet för två bolag och ett bolag som skapas efteråt, och sparar vem, när, gammalt och nytt', async () => {
  const x = await owner()
  const saved = await act({ action: 'save', owner: x.id, email: x.next, contactName: 'Ny person', validFrom: await day(3) })
  expect(saved).toMatchObject({ ok: true, message: 'Ändringen är sparad. Den gäller alla bolag, även nya.' })
  const id = saved.view!.changes.find(row => row.gridOwnerId === x.id)!.id
  expect(await applyGridOwnerAddresses()).toMatchObject({ applied: 0 })
  for (const company of [a, b]) expect(await mailTo(company, x.id)).toBe(x.address)
  await moved(id, 0)
  // Utskicken använder den nya adressen direkt vid midnatt, innan jobbet har kört.
  for (const company of [a, b]) expect(await mailTo(company, x.id)).toBe(x.next)
  expect((await change(id)).applied_at).toBeNull()
  expect(await applyGridOwnerAddresses()).toMatchObject({ applied: 1, failed: 0 })
  expect(await applyGridOwnerAddresses()).toMatchObject({ applied: 0 })
  const later = randomUUID()
  await seed(db, `insert into companies(id,name,status,is_active) values ('${later}','Nytt bolag','active',true)`)
  for (const company of [a, b, later]) for (const channel of ['facility_information_request', 'power_of_attorney']) expect(await mailTo(company, x.id, channel)).toBe(x.next)
  expect(await one('select contact_name,phone,city from grid_owners where id=$1', [x.id])).toEqual({ contact_name: 'Ny person', phone: '08-100 00', city: 'Ort' })
  expect((await readGridOwnerAddresses(admin, x.id)).changes.find(row => row.id === id)).toMatchObject({ state: 'applied', by: 'Prov Superadmin', undoable: false,
    oldValues: { email: x.address, contactName: 'Tidigare person' }, newValues: { email: x.next, contactName: 'Ny person' } })
  expect((await all(`select action,actor_user_id from audit_logs where entity_id=$1 and action like 'grid_owner_address%' order by created_at`, [x.id])))
    .toEqual([{ action: 'grid_owner_address_planned', actor_user_id: admin }, { action: 'grid_owner_address_changed', actor_user_id: admin }])
})

it('sparar direkt när datumet är i dag och ger en nätägare utan kontaktmejl en adress', async () => {
  const x = await owner(null)
  expect(await mailTo(a, x.id)).toBeUndefined()
  expect(await act({ action: 'save', owner: x.id, email: x.next, validFrom: await day(0) })).toMatchObject({ ok: true })
  expect(await mailTo(a, x.id)).toBe(x.next)
  expect(await mailTo(a, x.id, 'supplier_switch_manual')).toBeUndefined()
})

it('börjar vid svensk midnatt, även vid sommartid och vintertid', async () => {
  const at = async (date: string) => new Date((await one<{ t: Date }>('select gridex_grid_owner_address.starts_at_v1($1::date) t', [date])).t).toISOString()
  expect(await at('2027-01-15')).toBe('2027-01-14T23:00:00.000Z')
  expect(await at('2027-03-28')).toBe('2027-03-27T23:00:00.000Z')
  expect(await at('2027-03-29')).toBe('2027-03-28T22:00:00.000Z')
  expect(await at('2027-10-31')).toBe('2027-10-30T22:00:00.000Z')
  expect(await at('2027-11-01')).toBe('2027-10-31T23:00:00.000Z')
})

it('behåller ett bolags egna avtalade adress men låter en kopia av den gemensamma följa med', async () => {
  const x = await owner()
  await seed(db, `insert into grid_owner_contact_channels(grid_owner_id,company_id,channel_type,email,is_enabled,is_verified,verified_at,source) values
    ('${x.id}','${a}','facility_information_request','${x.address}',true,true,now(),'tenant_override'),('${x.id}','${b}','facility_information_request','egen@bolag.test',true,true,now(),'tenant_override')`)
  await act({ action: 'save', owner: x.id, email: x.next, validFrom: await day(2) })
  const id = (await one<{ id: string }>('select id from gridex_grid_owner_address.changes where grid_owner_id=$1', [x.id])).id
  await moved(id, -1)
  for (let run = 0; run < 2; run++) {
    expect(await mailTo(a, x.id)).toBe(x.next); expect(await mailTo(b, x.id)).toBe('egen@bolag.test')
    await applyGridOwnerAddresses()
  }
  expect((await readGridOwnerAddresses(admin, x.id)).ownAddressCompanies).toBe(1)
})

it('ångrar bara en planerad ändring och släpper inte in två olika ändringar för samma dag', async () => {
  const x = await owner(), date = await day(5)
  const both = await Promise.all([act({ action: 'save', owner: x.id, email: x.next, validFrom: date }), act({ action: 'save', owner: x.id, email: 'annan@kontakt.test', validFrom: date })])
  expect(both.map(row => row.ok).sort()).toEqual([false, true])
  const row = await one<{ id: string; new_values: { email: string } }>('select id,new_values from gridex_grid_owner_address.changes where grid_owner_id=$1', [x.id])
  // Ett dubbelklick ger samma ändring.
  expect(await act({ action: 'save', owner: x.id, email: row.new_values.email, validFrom: date })).toMatchObject({ ok: true })
  expect(await all('select id from gridex_grid_owner_address.changes where grid_owner_id=$1', [x.id])).toHaveLength(1)
  expect(await act({ action: 'undo', owner: x.id, change: row.id })).toMatchObject({ ok: true })
  await moved(row.id, 0)
  await applyGridOwnerAddresses()
  expect(await mailTo(a, x.id)).toBe(x.address)
  await act({ action: 'save', owner: x.id, phone: '08-200 00', validFrom: await day(0) })
  const used = await one<{ id: string }>('select id from gridex_grid_owner_address.changes where grid_owner_id=$1 and applied_at is not null', [x.id])
  expect(await act({ action: 'undo', owner: x.id, change: used.id })).toMatchObject({ ok: false, message: 'Ändringen gäller redan och kan inte ångras. Gör en ny ändring i stället.' })
  await expect(db.query(`update gridex_grid_owner_address.changes set new_values='{"phone":"1"}' where id=$1`, [used.id])).rejects.toThrow('grid_owner_address_history_immutable')
  await expect(db.query('delete from gridex_grid_owner_address.changes where id=$1', [used.id])).rejects.toThrow('grid_owner_address_history_immutable')
})

it('låter den senaste ändringen gälla när jobbet har stått still', async () => {
  const x = await owner()
  for (const [email, date] of [['forst@kontakt.test', 2], ['sen@kontakt.test', 3]] as const) await act({ action: 'save', owner: x.id, email, validFrom: await day(date) })
  const ids = await all<{ id: string }>('select id from gridex_grid_owner_address.changes where grid_owner_id=$1 order by valid_from', [x.id])
  await moved(ids[0].id, -2); await moved(ids[1].id, -1)
  expect(await mailTo(a, x.id)).toBe('sen@kontakt.test')
  await act({ action: 'save', owner: x.id, email: 'sist@kontakt.test', validFrom: await day(0) })
  await applyGridOwnerAddresses()
  expect(await mailTo(a, x.id)).toBe('sist@kontakt.test')
})

it('larmar när en ändring inte går att spara, och låter den inte ta över efter en senare ändring', async () => {
  const x = await owner(), other = await owner()
  await act({ action: 'save', owner: x.id, email: 'blirteknisk@kontakt.test', validFrom: await day(2) })
  await act({ action: 'save', owner: x.id, email: 'bra@kontakt.test', validFrom: await day(3) })
  const ids = await all<{ id: string }>('select id from gridex_grid_owner_address.changes where grid_owner_id=$1 order by valid_from', [x.id])
  await inRegistry(other, 'blirteknisk@kontakt.test')
  await moved(ids[0].id, -1)
  expect(await applyGridOwnerAddresses()).toMatchObject({ applied: 0, failed: 1 })
  expect(await all(`select kind from gridex_ops_alarm_mail_queue_v1() where event_key like 'grid-owner-address:${ids[0].id}%'`)).toEqual([{ kind: 'grid_owner_address_failed' }])
  // Uppslagningen lämnar aldrig ut en adress som tar emot elhandelns meddelanden.
  await expect(mailTo(a, x.id).then(mail => mail ?? null)).resolves.toBeNull()
  await moved(ids[1].id, 0)
  await applyGridOwnerAddresses()
  expect(await mailTo(a, x.id)).toBe('bra@kontakt.test')
  expect(await change(ids[0].id)).toMatchObject({ applied_at: null, replaced_at: expect.any(Date) })
  expect(await applyGridOwnerAddresses()).toMatchObject({ applied: 0, failed: 0 })
})

it('nekar felaktiga datum, adresser som tar emot elhandelns meddelanden och alla utom superadministratörer', async () => {
  const x = await owner(), today = await day(0)
  expect((await act({ action: 'save', owner: x.id, email: x.next, validFrom: await day(-1) })).message).toBe('Välj i dag eller ett senare datum.')
  expect((await act({ action: 'save', owner: x.id, email: 'fel', validFrom: today })).ok).toBe(false)
  expect((await act({ action: 'save', owner: x.id, validFrom: today })).message).toBe('Fyll i minst en ny uppgift.')
  await inRegistry(x, 'teknisk@nat.test')
  expect((await act({ action: 'save', owner: x.id, email: 'teknisk@nat.test', validFrom: today })).message).toContain('kan inte användas för vanliga mejl')
  for (const person of [platform, staff]) {
    port.who.mockResolvedValue({ userId: person, roles: ['super_admin'] })
    expect(await act({ action: 'save', owner: x.id, email: x.next, validFrom: today })).toMatchObject({ ok: false, view: null })
  }
  await db.exec('grant usage on schema auth to authenticated; grant execute on all functions in schema auth to authenticated')
  // Bolagets egen inloggning kan läsa den gemensamma adressen men inte ändra den.
  await db.exec('begin')
  try {
    await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: staff, role: 'authenticated' })])
    await db.exec('set local row_security=on; set local role authenticated')
    expect(await all(`update grid_owner_contact_channels set email='kapad@kontakt.test' where grid_owner_id=$1 returning id`, [x.id])).toEqual([])
  } finally { await db.exec('rollback') }
  expect(await mailTo(a, x.id)).toBe(x.address)
  const open = await all(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join unnest(array['anon','authenticated']) r
    where (n.nspname='gridex_grid_owner_address' or p.proname like 'ediel\\_%grid\\_owner\\_address%') and has_function_privilege(r,p.oid,'execute')`)
  expect(open).toEqual([])
  for (const role of ['anon', 'authenticated', 'service_role']) expect(await one(`select has_table_privilege($1,'gridex_grid_owner_address.changes','select') ok`, [role])).toEqual({ ok: false })
})

it('byter mottagningsadress först när registret har den, och tål en ny fil med samma gamla värde', async () => {
  const x = await owner(), actor = await inRegistry(x, 'in@nat.test')
  expect(await act({ action: 'save', owner: x.id, receivingAddress: 'In2@nat.test', validFrom: await day(0) })).toMatchObject({ ok: true })
  const id = (await one<{ id: string }>('select id from gridex_grid_owner_address.changes where grid_owner_id=$1', [x.id])).id
  await applyGridOwnerAddresses()
  await inRegistry(x, 'in@nat.test', actor, false)
  await applyGridOwnerAddresses()
  expect(await change(id)).toMatchObject({ applied_at: null, replaced_at: null })
  expect((await one('select communication_email from grid_owners where id=$1', [x.id]))).toEqual({ communication_email: 'in@nat.test' })
  await inRegistry(x, 'in2@nat.test', actor, false)
  await applyGridOwnerAddresses()
  expect((await change(id)).applied_at).not.toBeNull()
  await checkPlannedReceivingAddresses()
  expect(port.complete).toHaveBeenCalledWith({ actorUserId: admin, companyId: expect.any(String), receiverEdielId: x.ediel })
  await seed(db, `update gridex_grid_owner_address.changes set applied_at=now()-interval '9 days' where id='${id}'`)

  await act({ action: 'save', owner: x.id, receivingAddress: 'in3@nat.test', validFrom: await day(9) })
  await inRegistry(x, 'in4@nat.test', actor, false)
  expect(await applyGridOwnerAddresses()).toMatchObject({ replaced: 1 })
})

it('larmar ägaren i god tid utan att nämna adressen när certifikatet saknas', async () => {
  const x = await owner(); await inRegistry(x, 'larm@nat.test')
  await act({ action: 'save', owner: x.id, receivingAddress: 'larm2@nat.test', validFrom: await day(20) })
  const id = (await one<{ id: string }>('select id from gridex_grid_owner_address.changes where grid_owner_id=$1', [x.id])).id
  const alarms = async () => (await all(`select * from gridex_ops_alarm_mail_queue_v1() where event_key like 'grid-owner-address:${id}%'`))
  await seed(db, `update gridex_grid_owner_address.changes set certificate_tried_at=now(),certificate_checked_at=now(),certificate_result='missing' where id='${id}'`)
  expect(await alarms()).toEqual([])
  await moved(id, 10)
  const [alarm] = await alarms()
  expect(alarm).toMatchObject({ kind: 'grid_owner_address_certificate', company_id: null, urgent: true })
  const mail = renderAlarmMail([alarm as never])
  expect(mail.text).toContain('saknar ett certifikat'); expect(mail.text).toContain('Ändringen ska gälla från'); expect(mail.text).not.toContain('larm2@')
  await seed(db, `update gridex_grid_owner_address.changes set certificate_result='usable' where id='${id}'`)
  expect(await alarms()).toMatchObject([{ kind: 'grid_owner_address_registry' }])
  await act({ action: 'undo', owner: x.id, change: id })
  expect(await alarms()).toEqual([])
})

it('godtar bara ett certifikat från en godkänd utfärdare som gäller på datumet', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adress-'))
  try {
    const ssl = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' })
    for (const ca of ['ca', 'annan']) ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${ca}.key`, '-out', `${ca}.pem`, '-days', '400', '-subj', `/CN=${ca}`)
    ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=leaf')
    ssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '100', '-outform', 'DER', '-out', 'leaf.der')
    const leaf = readFileSync(join(dir, 'leaf.der')), ca = readFileSync(join(dir, 'ca.pem'), 'utf8'), wrong = readFileSync(join(dir, 'annan.pem'), 'utf8')
    const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString(), now = Date.now() + 5000
    expect(plannedCertificateResult([leaf], [wrong, ca], at(30), now)).toBe('usable')
    expect(plannedCertificateResult([leaf], [ca], at(200), now)).toBe('unusable')
    expect(plannedCertificateResult([leaf], [wrong], at(30), now)).toBe('unusable')
    expect(plannedCertificateResult('missing', [ca], at(30), now)).toBe('missing')
  } finally { rmSync(dir, { recursive: true }) }
})

it('provar en planerad adress en gång per dygn och behåller svaret när katalogen inte svarar', async () => {
  const x = await owner(); await inRegistry(x, 'kat@nat.test')
  await act({ action: 'save', owner: x.id, receivingAddress: 'kat2@nat.test', validFrom: await day(20) })
  const row = () => one('select certificate_result r,certificate_tried_at is not null tried from gridex_grid_owner_address.changes where grid_owner_id=$1', [x.id])
  port.lookup.mockRejectedValue(Error('nere'))
  await checkPlannedReceivingAddresses()
  expect(await row()).toEqual({ r: null, tried: true })
  port.lookup.mockClear()
  await checkPlannedReceivingAddresses()
  expect(port.lookup).not.toHaveBeenCalled()
})

it('kontrollfilen visar ok på varje rad', async () => {
  const list = await all<{ villkor: string; resultat: string }>(readFileSync('quality/vaga-20270112-adress/KONTROLL-680780.sql', 'utf8'))
  expect(list.length).toBeGreaterThan(60)
  expect(list.filter(row => row.resultat !== 'ok')).toEqual([])
})

it('visar sidan utan tekniska ord', async () => {
  const html = renderToStaticMarkup(await GridOwnerAddressPanel({ actorUserId: admin }))
  expect(html).toContain('Ändra en nätägares adress'); expect(html).toContain('Välj nätägare'); expect(html).toContain('Planerade ändringar')
  expect(html).not.toMatch(/PRODAT|UTILTS|tenant|SMTP/i)
  expect(renderToStaticMarkup(await GridOwnerAddressPanel({ actorUserId: staff }))).toContain('kunde inte läsas')
})
