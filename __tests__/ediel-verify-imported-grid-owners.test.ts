import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ImportedGridOwnerSummary } from '@/app/admin/ediel/actors/ImportedGridOwners'
import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { intakeGridOwnerEdielId } from '@/lib/grid-owners/platformGridOwnerResolver'
import { listIntakeGridOwners, SWITCH_CLOSED_BY_REGISTRY } from '@/lib/grid-owners/intakeGridOwners'
import { importPlatformActorsAction, verifyImportedGridOwnersAction } from '@/app/admin/ediel/actors/actions'
import { seed } from './helpers/newBusinessGateDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const port = vi.hoisted(() => ({ client: null as ReturnType<typeof pgliteServiceClient> | null, guard: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.client } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: port.guard,
  requireCompanyOperationalActionAccess: async (companyId: string) => ({ companyId, userId: admin }),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn(), logUsageEvent: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({
  fetchReceiverCertificatesFromExpisoft: () => { throw Error('Inga externa uppslag i provet') },
}))

let db: PGlite, next = 92000
const admin = randomUUID(), customer = randomUUID(), other = randomUUID()
const rpc = 'ediel_verify_imported_grid_owners_v1'
const run = (ui: string, digest: string | null = null, user = admin) => port.client!.rpc(rpc, {
  p_actor_user_id: user, p_ui_run_id: ui, p_apply: digest !== null, p_preview_digest: digest,
})
const action = (ui: string, digest?: string, confirmed = false) => {
  const form = new FormData()
  form.set('uiRunId', ui)
  form.set('mode', digest ? 'apply' : 'preview')
  if (digest) form.set('previewDigest', digest)
  if (confirmed) form.set('confirmOwners', 'GODKÄNN')
  return verifyImportedGridOwnersAction({}, form)
}
type Fixture = { id: string; family?: string; market?: string; role?: string; name?: string; country?: string; missingCert?: boolean; unb?: string }
function entry(input: Partial<Fixture> = {}): Fixture { return { id: String(++next), ...input } }
async function imported(entries: Fixture[], sync = true) {
  const xml = '<CompanyListMessage>' + entries.map(({ id, family, role, country, name, market, unb }) => {
    const route = (type: string) => `<EDIFACTDetails Type="${type}"><PartyId>${id}</PartyId><InterchangePartyId>${unb ?? id}</InterchangePartyId>
      ${type === 'PRODAT' ? '<SubAddress>ABC</SubAddress>' : ''}<CommunicationAddress Type="SMTP">in${id}@nat.test</CommunicationAddress></EDIFACTDetails>`
    return `<Market Code="${market ?? 'EL'}" CountryCode="${country ?? 'SE'}"><Company><Name>${name ?? 'Provnät ' + id}</Name>
      <Key Type="EdielId">${id}</Key><Key Type="OrgNo">55555${id}</Key><Role>${role ?? 'Netowner'}</Role>
      ${family === 'both' ? route('PRODAT') + route('UTILTS') : route(family ?? 'PRODAT')}</Company></Market>`
  }).join('') + '</CompanyListMessage>'
  const form = new FormData()
  form.set('actorImportFile', new File([xml], 'companies.xml', { type: 'application/xml' }))
  form.set('importMode', 'apply')
  form.set('confirmApply', 'IMPORTERA')
  if (sync) form.set('syncGridOwners', 'on')
  await importPlatformActorsAction(form)
  const sha = createHash('sha256').update(xml).digest('hex')
  const { ui } = (await db.query<{ ui: string }>('select ui_run_id ui from gridex_registry_import.batches where source_sha256=$1', [sha])).rows[0]
  await db.query(`insert into platform_actor_certificates
    (actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
    select actor_id,identifier_value,'encryption','valid',repeat('c',64),now()-interval '1 day',now()+interval '1 day','syntetiskt prov'
    from platform_actor_identifiers where identifier_type='EdielId' and identifier_value=any($1::text[])`,
  [entries.filter(e => !e.missingCert).map(e => e.id)])
  return { ui, sha }
}
async function snapshot(all = true) {
  const prefix = all ? ['platform_market_actors', 'platform_actor_routes', 'grid_owners', 'audit_logs'] : []
  const entries = [...prefix, 'platform_actor_certificates', 'ediel_certificates', 'companies', 'powers_of_attorney',
    'electricity_suppliers', 'ediel_actor_settings', 'ediel_route_profiles', 'ediel_mailboxes', 'ediel_messages']
  return (await db.query(`select ${entries.map(t => `(select jsonb_agg(to_jsonb(x) order by id) from ${t} x) as ${t}`).join(',')}`)).rows
}
const owner = async (id: string) => (await db.query<{ id: string }>('select * from grid_owners where ediel_id=$1 order by company_id nulls first', [id])).rows
describe('Gemensam bekräftelse av importerade nätägare', () => {
  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    await prepareServiceRole(db)
    await applyPendingMigrations(db, '20270120679091')
    port.client = pgliteServiceClient(() => db)
    await db.exec(`insert into auth.users(id,email) values ('${admin}','admin@prov.test');
      insert into public.user_profiles(id,email,full_name,user_status) values ('${admin}','admin@prov.test','Prov','active');
      insert into public.admin_users(user_id,role,is_active) values ('${admin}','super_admin',true);`)
    await seed(db, `insert into public.companies(id,name) values ('${customer}','Provbolag'),('${other}','Annan kund');`)
  }, 180_000)
  beforeEach(() => { port.guard.mockResolvedValue({ userId: admin }) })
  afterAll(async () => { await db?.close() })

  it('kräver tjänsterollen, en aktiv plattformsadministratör och en uttrycklig bekräftelse', async () => {
    const { ui } = await imported([entry()])
    const before = await snapshot()
    expect((await db.query(`select has_function_privilege('authenticated', 'public.${rpc}(uuid,uuid,boolean,text)','EXECUTE') a,
      has_function_privilege('anon', 'public.${rpc}(uuid,uuid,boolean,text)','EXECUTE') b`)).rows).toEqual([{ a: false, b: false }])
    expect((await run(ui, null, randomUUID())).error).toMatchObject({ code: '42501' })
    port.guard.mockRejectedValueOnce(Error('Forbidden'))
    await expect(action(ui)).rejects.toThrow('Forbidden')
    const result = await action(ui)
    expect(result.report?.eligible).toBe(1)
    expect((await action(ui, result.report!.previewDigest)).error).toBeTruthy()
    expect((await action(ui, 'f'.repeat(64), true)).error).toBeTruthy()
    await db.query('update admin_users set is_active=false where user_id=$1', [admin])
    try { expect((await run(ui, result.report!.previewDigest)).error).toMatchObject({ code: '42501' }) }
    finally { await db.query('update admin_users set is_active=true where user_id=$1', [admin]) }
    expect(await snapshot()).toEqual(before)
  })

  it('visar beslut utan skrivning och godkänner bara säkra EL-nät med ett kvitto', async () => {
    const good = entry({ family: 'both' }), utilts = entry({ family: 'UTILTS' }), noCert = entry({ missingCert: true })
    const supplier = entry({ role: 'supplier' }), gas = entry({ market: 'GAS' }), foreign = entry({ country: 'NO' })
    const own = entry(), test = entry({ name: 'Test nät' }), review = entry(), proxy = entry({ unb: '98421' })
    const { ui, sha } = await imported([good, utilts, noCert, supplier, gas, foreign, own, test, review, proxy])
    await seed(db, `update companies set ediel_id='${own.id}' where id='${customer}'`)
    await db.query("update grid_owners set manual_review_reason='Vänta på handläggare' where ediel_id=$1", [review.id])
    await db.query(`insert into grid_owners(company_id,name,owner_code,ediel_id,manual_review_required,manual_review_reason,communication_email)
      values ($1,'Lokalt',$2,$2,true,'Spärrad','bolag@prov.test')`, [customer, good.id])
    const before = await snapshot(), protectedRows = await snapshot(false), local = (await owner(good.id))[1]
    const first = await action(ui)
    expect(first.error).toBeUndefined()
    const preview = first.report!
    expect(preview).toMatchObject({ uiRunId: ui, applied: false, eligible: 2, sourceSha256: sha })
    expect(preview.items.filter(row => !row.reason).map(row => row.edielId)).toEqual([good.id, utilts.id])
    expect(preview.items.find(row => row.edielId === noCert.id)?.reason).toBe('certificate')
    expect(preview.items.find(row => row.edielId === review.id)?.reason).toBe('manual_review')
    expect(preview.items.find(row => row.edielId === own.id)?.reason).toBe('own_actor')
    const shown = renderToStaticMarkup(createElement(ImportedGridOwnerSummary, { report: preview }))
    expect(shown).toContain(sha)
    expect(shown).toContain('Ett giltigt mottagarcertifikat')
    expect(shown).toContain('Klarar äldre kontroll för avtalsärenden och mätvärden')
    expect(shown).toContain('Jämförelse med tidigare import')
    expect(shown).not.toMatch(/kan godkännas/i)
    expect(JSON.stringify(preview)).not.toContain('bolag@prov.test')
    expect(await snapshot()).toEqual(before)
    const applied = await action(ui, preview.previewDigest, true)
    expect(applied.report).toMatchObject({ ...preview, receiptId: expect.any(String), applied: true })
    const receipt = renderToStaticMarkup(createElement(ImportedGridOwnerSummary, { report: applied.report! }))
    expect(receipt).toContain(applied.report!.receiptId)
    expect((await owner(good.id))[0]).toMatchObject({ actor_registry_status: 'verified', verified_for_customer_flow: true })
    expect((await owner(good.id))[1]).toEqual(local)
    const global = String((await owner(good.id))[0].id)
    expect(await intakeGridOwnerEdielId(customer, global)).toBeNull()
    expect(await intakeGridOwnerEdielId(other, global)).toBe(good.id)
    expect((await owner(utilts.id))[0]).toMatchObject({ utilts_ready_for_metering_flow: true, supplier_switch_ready: false })
    expect((await db.query('select id from audit_logs where id=$1 and actor_user_id=$2', [applied.report!.receiptId, admin])).rows).toHaveLength(1)
    expect((await db.query(`select party_id from platform_actor_routes where is_verified order by party_id`)).rows)
      .toEqual([{ party_id: good.id }, { party_id: good.id }, { party_id: utilts.id }])
    expect((await db.query('select id from platform_actor_routes where auto_send_allowed')).rows).toEqual([])
    expect(await snapshot(false)).toEqual(protectedRows)
  }, 30_000)

  it('håller blandade roller, flera marknader och en tidigare återkallad verifiering för separat kontroll', async () => {
    const dual = entry({ role: 'Netowner</Role><Role>Supplier</Role><Role>BRP' })
    const otherMarket = entry(), revoked = entry(), clean = entry()
    const { ui } = await imported([dual, otherMarket, { ...otherMarket, market: 'GAS' }, revoked, clean], false)
    await db.query(`update platform_market_actors set match_status='needs_review' where id in
      (select actor_id from platform_actor_identifiers where identifier_value=$1)`, [revoked.id])
    const preview = (await action(ui)).report!
    expect(preview.items.filter(row => !row.reason).map(row => row.edielId)).toEqual([clean.id])
    expect(preview.items.find(row => row.edielId === dual.id)?.reason).toBe('multiple_roles')
    expect((await action(ui, preview.previewDigest, true)).report?.eligible).toBe(1)
    for (const { id } of [dual, otherMarket, revoked]) {
      expect(await owner(id)).toEqual([])
      expect((await db.query('select id from platform_actor_routes where party_id=$1 and is_verified', [id])).rows).toEqual([])
    }
  })

  it('skiljer källans utelämnade roller från aktiva roller och ger aldrig en annan roll ny rätt', async () => {
    const source = entry({ role: 'Netowner</Role><Role>EDI_Operator' })
    const extra = entry({ role: 'Övrig</Role><Role>Netowner</Role><Role>EDI_Operator' })
    const system = entry({ role: 'SystemSupplier</Role><Role>Netowner' })
    const test = entry({ role: 'Netowner</Role><Role>Test_Counterparty' })
    const active = entry({ role: 'Netowner</Role><Role>EDI_Operator' })
    const { ui } = await imported([source, extra, system, test, active], false)
    await db.query(`insert into platform_actor_roles(actor_id,actor_role)
      select actor_id,'electricity_supplier' from platform_actor_identifiers where identifier_value=$1`, [active.id])
    const roles = async () => (await db.query('select * from platform_actor_roles order by id')).rows
    const before = await roles()
    const preview = (await action(ui)).report!
    expect(preview.items.filter(row => !row.reason).map(row => row.edielId)).toEqual([source.id, extra.id])
    expect((await action(ui, preview.previewDigest, true)).report?.eligible).toBe(2)
    expect(await roles()).toEqual(before)
    for (const { id } of [system, test, active]) expect(await owner(id)).toEqual([])
    for (const { id } of [source, extra]) {
      expect((await db.query(`select r.actor_role from platform_actor_roles r join platform_actor_identifiers i using(actor_id)
        where i.identifier_value=$1 and r.is_active`, [id])).rows).toEqual([{ actor_role: 'grid_owner' }])
      expect((await owner(id))[0]).toMatchObject({ actor_registry_status: 'verified' })
    }
  })

  it('låser bekräftelsen till samma import, aktör, certifikat och beslut', async () => {
    const id = entry(), { ui } = await imported([id]), preview = (await action(ui)).report!
    await db.query("update platform_actor_certificates set fingerprint_sha256=repeat('a',64) where ediel_id=$1", [id.id])
    const changed = await snapshot()
    expect((await action(ui, preview.previewDigest, true)).error).toBeTruthy()
    expect(await snapshot()).toEqual(changed)
    const fresh = (await action(ui)).report!
    await imported([entry()])
    const before = await snapshot()
    expect((await action(ui)).error).toBeTruthy()
    expect((await action(ui, fresh.previewDigest, true)).error).toBeTruthy()
    expect(await snapshot()).toEqual(before)
  })

  it('rullar tillbaka även tidigare godkända vid oväntat fel', async () => {
    const a = entry(), b = entry(), { ui } = await imported([a, b]), preview = (await action(ui)).report!
    const before = await snapshot()
    await db.exec(`create function public.reject_last_owner() returns trigger language plpgsql as $$
        begin raise exception 'unexpected'; end $$;
      create trigger reject_last_owner after update on public.grid_owners for each row
        when (new.ediel_id='${b.id}') execute function public.reject_last_owner();`)
    try { expect((await run(ui, preview.previewDigest)).error).toMatchObject({ message: 'unexpected' }) }
    finally { await db.exec('drop trigger reject_last_owner on public.grid_owners; drop function public.reject_last_owner()') }
    expect(await snapshot()).toEqual(before)
  })

  it('visar en ny rad före bekräftelse och hindrar dubbelt godkännande av samma underlag', async () => {
    const a = entry(), { ui } = await imported([a], false)
    const preview = (await action(ui)).report!
    expect(preview.items[0]).toMatchObject({ newOwner: true, prodatAddress: `in${a.id}@nat.test`, edielId: a.id })
    const shown = renderToStaticMarkup(createElement(ImportedGridOwnerSummary, { report: preview }))
    expect(shown).toContain('Ny gemensam nätägare')
    expect(shown).toContain(`in${a.id}@nat.test`)
    expect(await owner(a.id)).toEqual([])
    // PGlite serialiserar anropen. Kontrollera också verkliga PostgreSQL-lås
    // under skrivningen, innan kvittot kan bli synligt för en annan transaktion.
    await db.exec(`create function pg_temp.confirm_batch_locks() returns trigger language plpgsql as $$
      begin
       if exists(select from (values
         ('public.admin_users'::regclass, 'ShareRowExclusiveLock'),
         ('public.grid_owners'::regclass, 'ShareRowExclusiveLock'),
         ('public.platform_actor_certificates'::regclass, 'ShareRowExclusiveLock'),
         ('gridex_registry_import.market_current'::regclass, 'ShareRowExclusiveLock'),
         ('gridex_registry_import.batches'::regclass, 'ShareLock')
       ) t(rel,mode) where not exists(
         -- PGlites enda process har pg_backend_pid()=0 och NULL i pg_locks.pid.
         select from pg_locks l where coalesce(l.pid,0)=pg_backend_pid() and l.relation=t.rel and l.mode=t.mode and l.granted
       )) then raise exception 'missing_decision_lock'; end if;
       return new;
      end $$;
      create trigger confirm_batch_locks before insert on public.audit_logs for each row
       when (new.action='imported_grid_owners_verified') execute function pg_temp.confirm_batch_locks();`)
    try {
      const requests = await Promise.all([run(ui, preview.previewDigest), run(ui, preview.previewDigest)])
      expect(requests.map(r => r.error?.message ?? null)).toEqual(expect.arrayContaining([null, 'ediel_registry_preview_changed']))
    } finally { await db.exec('drop trigger confirm_batch_locks on public.audit_logs') }
    expect((await owner(a.id))).toEqual([expect.objectContaining({ communication_email: `in${a.id}@nat.test`, email: null, contact_email: null })])
    expect((await db.query("select id from audit_logs where action='imported_grid_owners_verified' and entity_id=$1", [ui])).rows).toHaveLength(1)
  }, 30_000)

  it('prövar hela en stor leverans utan att kapa listan', async () => {
    const entries = Array.from({ length: 174 }, (_, i) => entry({ family: i < 4 ? 'UTILTS' : 'both' }))
    const { ui } = await imported(entries, false)
    const preview = (await action(ui)).report!
    expect(preview.items).toHaveLength(entries.length)
    expect(preview.eligible).toBe(entries.length)
    const applied = await action(ui, preview.previewDigest, true)
    expect(applied.report?.items).toEqual(preview.items)
    expect((await db.query("select count(*)::int n from grid_owners where ediel_id=any($1::text[]) and actor_registry_status='verified'",
      [entries.map(e => e.id)])).rows).toEqual([{ n: entries.length }])
    const company = randomUUID()
    await seed(db, `insert into public.companies(id,name,status,is_active) values ('${company}','Nytt provbolag','active',true)`)
    // De fyra första har bara UTILTS i filen. Kundintaget säger att de inte tar emot leverantörsbyten.
    const utiltsOnly = new Set(entries.slice(0, 4).map(e => e.id))
    const expected = (await db.query<{ id: string; name: string; ediel_id: string }>(
      'select id,name,ediel_id from grid_owners where ediel_id=any($1::text[]) order by name', [entries.map(e => e.id)])).rows
      .map(({ id, name, ediel_id }) => ({ id, name: utiltsOnly.has(ediel_id) ? `${name} – ${SWITCH_CLOSED_BY_REGISTRY}` : name }))
    const names = new Set(expected.map(o => o.name))
    const choices = (await listIntakeGridOwners(company, admin)).filter(o => names.has(o.name))
    expect(choices).toHaveLength(entries.length)
    expect(choices).toEqual(expected)

    // Räkna riktiga källkontroller i stället för att sätta en tidsgräns
    // som beror på datorns hastighet. En omläsning för varje par av
    // nätägare gav tidigare över 30 000 kontroller i detta register.
    const { total, checks } = await db.transaction(async tx => {
      await tx.exec("SET LOCAL track_functions='all'; SET LOCAL ROLE service_role")
      const { rows } = await tx.query<{ total: number }>(
        'select jsonb_array_length(public.ediel_verified_intake_grid_owners_v1($1,null)) total', [company])
      await tx.exec('RESET ROLE')
      const counts = await tx.query<{ checks: number }>(`select calls::int checks from pg_stat_xact_user_functions
        where schemaname='gridex_ediel_readiness' and funcname='verified_grid_owner_binding_v1'`)
      return { total: rows[0].total, checks: counts.rows[0].checks }
    })
    expect(total).toBeGreaterThanOrEqual(entries.length)
    expect(checks).toBeGreaterThanOrEqual(entries.length)
    expect(checks).toBeLessThanOrEqual(2 * total)
  }, 360_000)
})
