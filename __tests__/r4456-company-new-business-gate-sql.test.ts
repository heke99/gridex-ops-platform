// r4456: NY.68, R5.18, NY.34
// Statusregistret, automatiskt Under test, hävning med bevis och spärren före utskick, mot verklig SQL
// (hela databasschemat i PGlite). Gridex egen elhandel och två uppdragsbolag provas samtidigt.
import { readdirSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import regel from '@/lib/ediel/rules/frist/AGT-OMTEST-FRIST'
import { beraknaFristMedTak } from '@/lib/ediel/rules/utvarderare/frist'
import {
  APPROVER, CLIENT_A, CLIENT_B, GRIDEX, GRIDEX_ACTOR, OUTSIDER, PLATFORM_ADMIN, REGISTRAR, approve, approveFully, begin, createNewBusinessDatabase, decide, decideMessage,
  message, refusal, register, rollback, saveSystem, seed, setGate, SHARED_ADDRESS, uid,
} from './helpers/newBusinessGateDatabase'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'

let db: PGlite
const ALL = [GRIDEX, CLIENT_A, CLIENT_B]
const statuses = async (family = 'PRODAT') => Promise.all(ALL.map(async (company) => (await decide(db, company, { family })).status))
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows
/** Tidsgränsen som regelregistret räknar den. Databasen ska ge samma svar. */
const retestUntil = (lapsedAt: string) => beraknaFristMedTak(new Date(lapsedAt), regel.perioder[0].params, regel.helgflytt!).iso
const dayBefore = async () => (await rows<{ at: string }>(`select (clock_timestamp() - interval '1 day')::text at`))[0].at

// Som i drift: hela schemat och varje migrering som kommer efter schemafilen. Ägarens spärr för första Z03 är en av dem.
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  for (const file of readdirSync('supabase/migrations').sort()) if (/^2027\d{10}_.*\.sql$/.test(file) && !isCaptured(file)) await applyForwardMigration(db, file)
}, 600_000)
afterAll(async () => { await db.close() })
beforeEach(() => begin(db))
afterEach(() => rollback(db))

describe('NY.68: godkänd först med bevis och en superadmins godkännande', () => {
  it('släpper fram bolaget när beviset är registrerat och en superadmin har godkänt det', async () => {
    await saveSystem(db)
    expect(await decide(db, GRIDEX)).toMatchObject({ outcome: 'stoppa', status: 'not_approved', reasonCode: 'portal_status_missing' })
    expect(await register(db, GRIDEX)).toMatchObject({ outcome: 'stoppa', status: 'not_approved', reasonCode: 'super_admin_approval_missing', missing: ['super_admin_approval'] })
    expect(await approve(db, GRIDEX)).toMatchObject({ outcome: 'tillåt', proceed: true, status: 'approved', missing: [], deadlineAt: null })
    const log = await rows<{ action: string; actor_user_id: string }>(`select action, actor_user_id from audit_logs where entity_type='ediel_agt_readiness' order by created_at, action desc`)
    expect(log).toEqual([{ action: 'ediel_portal_status_registered', actor_user_id: REGISTRAR }, { action: 'ediel_portal_status_approved', actor_user_id: APPROVER }])
  })

  it('godkända testfall hos oss räcker inte', async () => {
    await seed(db, `insert into ediel_agt_readiness(company_id,actor_role,message_family,readiness_status) values ('${GRIDEX}','supplier','PRODAT','approved')`)
    expect(await decide(db, GRIDEX)).toMatchObject({ outcome: 'stoppa', status: 'not_approved', reasonCode: 'portal_status_missing' })
  })

  // Ägarens beslut 2026-12-24.
  it('en superadmin får både registrera och godkänna, och loggen visar båda stegen', async () => {
    await saveSystem(db)
    await register(db, GRIDEX, { by: REGISTRAR })
    expect((await decide(db, GRIDEX)).outcome).toBe('stoppa')
    expect(await approve(db, GRIDEX, { by: REGISTRAR })).toMatchObject({ outcome: 'tillåt', status: 'approved', message: 'Godkänd med bevis, godkänt av en superadmin.' })
    expect(await rows(`select action, actor_user_id from audit_logs where entity_type='ediel_agt_readiness' order by created_at, action desc`))
      .toEqual([{ action: 'ediel_portal_status_registered', actor_user_id: REGISTRAR }, { action: 'ediel_portal_status_approved', actor_user_id: REGISTRAR }])
  })

  it('nekar alla andra än en superadmin att godkänna, även med attesträtt i bolaget', async () => {
    await seed(db, `insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values ('${GRIDEX}','${OUTSIDER}','admin','active',true,now());
      update auth.users set email_confirmed_at=now() where id='${OUTSIDER}';
      insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select '${OUTSIDER}','${GRIDEX}',id,key,'allow','active',true from permissions where key in ('ediel_testing.write','ediel_testing.attest')`)
    await saveSystem(db)
    expect((await refusal(db, () => register(db, CLIENT_A, { by: OUTSIDER })))?.code).toBe('42501')
    await register(db, GRIDEX, { by: OUTSIDER })
    for (const by of [OUTSIDER, PLATFORM_ADMIN]) expect(await refusal(db, () => approve(db, GRIDEX, { by })), by).toMatchObject({ code: '42501', message: 'ediel_portal_approval_requires_super_admin' })
    expect((await approve(db, GRIDEX)).status).toBe('approved')
  })

  it.each([
    ['en avstängd superadmin', `update admin_users set is_active=false where user_id='${APPROVER}'`],
    ['en spärrad användare', `update auth.users set banned_until=now()+interval '1 day' where id='${APPROVER}'`],
    ['en superadmin i bara ett bolag', `delete from admin_users where user_id='${APPROVER}'; insert into user_roles(user_id,company_id,role,status,is_active) values ('${APPROVER}','${GRIDEX}','super_admin','active',true)`],
  ])('nekar %s', async (_, change) => {
    await saveSystem(db); await register(db, GRIDEX); await seed(db, change)
    expect((await refusal(db, () => approve(db, GRIDEX)))?.message).toBe('ediel_portal_approval_requires_super_admin')
  })

  it('nekar en färdiggodkänd rad som skrivs direkt, och byte av bevis efter godkännandet', async () => {
    const values = `'approved',now(),'bevis/direkt','54321','54321','${`ediel@plattform.test`}','Gridex OPS','1.0','${REGISTRAR}',now(),'${APPROVER}',now()`
    const columns = 'portal_status,portal_status_at,evidence_reference,portal_legal_ediel_id,portal_unb_ediel_id,portal_ediel_address,portal_system_name,portal_system_version,evidence_registered_by,evidence_registered_at,evidence_approved_by,evidence_approved_at'
    await saveSystem(db)
    expect((await refusal(db, () => db.query(`insert into ediel_agt_readiness(company_id,actor_role,message_family,${columns}) values ('${GRIDEX}','supplier','PRODAT',${values})`)))?.message).toBe('ediel_portal_approval_requires_second_step')
    await db.query(`insert into ediel_agt_readiness(company_id,actor_role,message_family) values ('${GRIDEX}','supplier','PRODAT')`)
    expect((await refusal(db, () => db.query(`update ediel_agt_readiness set (${columns})=(${values})`)))?.message).toBe('ediel_portal_evidence_changed_after_approval')
    await register(db, GRIDEX)
    await approve(db, GRIDEX)
    for (const write of [`evidence_reference='bevis/annat'`, `portal_status_at=now()`, `portal_unb_ediel_id='99999'`, `evidence_approved_by='${PLATFORM_ADMIN}'`, `evidence_approved_at=now() + interval '1 day'`]) {
      expect((await refusal(db, () => db.query(`update ediel_agt_readiness set ${write}`)))?.message, write).toBe('ediel_portal_evidence_changed_after_approval')
    }
  })

  it('databasen kräver bevis och alla uppgifter för Godkänd, även vid direkt skrivning', async () => {
    await saveSystem(db)
    await register(db, GRIDEX)
    for (const column of ['evidence_reference', 'portal_legal_ediel_id', 'portal_unb_ediel_id', 'portal_ediel_address', 'portal_system_name', 'portal_system_version']) {
      expect((await refusal(db, () => db.query(`update ediel_agt_readiness set ${column}=null`)))?.message, column).toContain('portal_evidence_check')
    }
    for (const reference of ['ab', ' bevis/1 ']) expect((await refusal(db, () => db.query(`update ediel_agt_readiness set evidence_reference='${reference}'`)))?.message, reference).toContain('evidence_reference_check')
    expect((await refusal(db, () => db.query(`update ediel_agt_readiness set evidence_registered_by=null`)))?.message).toContain('portal_registered_check')
  })

  it('nekar bevis utan länk, med framtida datum eller med fel uppgifter', async () => {
    await saveSystem(db)
    expect((await refusal(db, () => register(db, GRIDEX, { change: { evidenceReference: ' ' } })))?.message).toBe('ediel_portal_evidence_required')
    expect((await refusal(db, () => register(db, GRIDEX, { at: '2099-01-01T00:00:00Z' })))?.message).toBe('ediel_portal_status_date_in_future')
    for (const change of [{ edielAddress: 'gammal@plattform.test' }, { unbEdielId: '99999' }, { transportAgentEdielId: '99999' }, { systemVersion: '0.9' }]) {
      expect((await refusal(db, () => register(db, GRIDEX, { change })))?.message, JSON.stringify(change)).toBe('ediel_portal_evidence_identity_mismatch')
    }
  })

  it('kan inte godkänna ett bevis som byttes efter att det visades', async () => {
    await saveSystem(db)
    await register(db, GRIDEX)
    const shown = (await rows<{ at: string }>(`select evidence_registered_at::text at from ediel_agt_readiness`))[0].at
    await register(db, GRIDEX, { change: { evidenceReference: 'bevis/nytt' } })
    expect((await refusal(db, () => db.query('select ediel_approve_portal_status_v1($1,$2,$3,$4,$5)', [GRIDEX, APPROVER, 'supplier', 'PRODAT', shown])))?.message).toBe('ediel_portal_status_nothing_to_approve')
  })
})

describe('NY.34: beviset gäller ett bolag, en roll och en meddelandetyp', () => {
  it('nekar bolag A:s bevis för bolag B', async () => {
    await approveFully(db, [CLIENT_A])
    const used = `bevis/${CLIENT_A}/PRODAT`
    expect((await refusal(db, () => register(db, CLIENT_B, { change: { evidenceReference: used } })))?.message).toBe('ediel_portal_evidence_belongs_to_other_company')
    // Med bolag A:s Ediel-id i beviset stoppas det redan på uppgifterna.
    expect((await refusal(db, () => register(db, CLIENT_B, { change: { legalEdielId: '11001' } })))?.message).toBe('ediel_portal_evidence_identity_mismatch')
    expect((await decide(db, CLIENT_A)).outcome).toBe('tillåt')
    expect((await decide(db, CLIENT_B)).outcome).toBe('stoppa')
    expect((await refusal(db, () => db.query(`update ediel_agt_readiness set company_id='${CLIENT_B}'`)))?.message).toBe('ediel_portal_status_belongs_to_one_company')
  })

  it('PRODAT godkänd men UTILTS inte: svaren är skilda', async () => {
    await approveFully(db, [GRIDEX])
    expect(await decide(db, GRIDEX)).toMatchObject({ outcome: 'tillåt', status: 'approved' })
    expect(await decide(db, GRIDEX, { family: 'UTILTS' })).toMatchObject({ outcome: 'stoppa', status: 'not_approved' })
    await approveFully(db, [GRIDEX], 'UTILTS')
    await saveSystem(db, 'UTILTS', 'Gridex OPS', '2.0')
    expect((await decide(db, GRIDEX, { family: 'UTILTS' })).status).toBe('under_test')
    expect((await decide(db, GRIDEX)).status).toBe('approved')
  })

  it('godkännande som elhandlare gäller inte som energitjänst', async () => {
    await approveFully(db, [GRIDEX])
    expect((await decide(db, GRIDEX, { role: 'electricity_supplier' })).outcome).toBe('tillåt')
    expect((await decide(db, GRIDEX, { role: 'energy_service_company' })).outcome).toBe('stoppa')
  })
})

describe('NY.68: Under test sätts av ändringen själv', () => {
  beforeEach(async () => { await approveFully(db, ALL); expect(await statuses()).toEqual(['approved', 'approved', 'approved']) })

  it('delad Ediel-adress: alla tre bolagen', async () => {
    await db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
    expect(await rows(`select distinct needs_retest, invalidation_source from ediel_agt_readiness`)).toEqual([{ needs_retest: true, invalidation_source: 'production_ediel_address_change' }])
    expect((await rows(`select 1 from ediel_retest_invalidations where source_type='production_ediel_address_change'`))).toHaveLength(3)
  })

  it('egen Ediel-adress för bolag A: bara bolag A', async () => {
    await db.query(`insert into ediel_mailboxes(company_id,environment,mailbox_name,email_address,is_active) values ('${CLIENT_A}','production','Egen','a@bolag.test',true)`)
    expect(await statuses()).toEqual(['approved', 'under_test', 'approved'])
  })

  it('ombudets id i UNB: bolagen som har ombudet, inte Gridex egen elhandel', async () => {
    await db.query(`update platform_actor_identifiers set identifier_value='54399' where id='${uid(31)}'`)
    expect(await statuses()).toEqual(['approved', 'under_test', 'under_test'])
  })

  it('Gridex eget id: bara Gridex egen elhandel', async () => {
    await db.query(`update tenant_actor_identifiers set identifier_value='54399' where id='${uid(51)}'`)
    expect(await statuses()).toEqual(['under_test', 'approved', 'approved'])
  })

  it('avslutat ombud för bolag B: bara bolag B', async () => {
    await db.query(`update tenant_counterparty_relations set is_enabled=false where id='${uid(62)}'`)
    expect(await statuses()).toEqual(['approved', 'approved', 'under_test'])
  })

  it('ny version i Edielportalen: alla tre, men bara den meddelandetypen', async () => {
    await approveFully(db, [GRIDEX], 'UTILTS')
    expect(await saveSystem(db, 'PRODAT', 'Gridex OPS', '2.0')).toBe(3)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
    expect((await decide(db, GRIDEX, { family: 'UTILTS' })).status).toBe('approved')
  })

  it('bolagets egen subadress på en rutt i drift: bolaget', async () => {
    await seed(db, `insert into ediel_route_profiles(id,company_id,environment,is_enabled,message_family) values ('${uid(71)}','${CLIENT_A}','production',true,'PRODAT')`)
    await db.query(`update ediel_route_profiles set receiver_ediel_id='91101' where id='${uid(71)}'`)
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
    await db.query(`update ediel_route_profiles set sender_sub_address='SUB1' where id='${uid(71)}'`)
    expect(await statuses()).toEqual(['approved', 'under_test', 'approved'])
  })

  it('samma uppgifter sparade igen, hämtad post och testmiljön ändrar inget', async () => {
    expect(await saveSystem(db)).toBe(0)
    await db.exec(`update ediel_mailboxes set metadata='{"x":1}', updated_at=clock_timestamp(), email_address=email_address;
      update tenant_actor_identifiers set identifier_value=identifier_value;
      insert into ediel_mailboxes(company_id,environment,mailbox_name,email_address,is_active) values ('${CLIENT_A}','test','Test','test@bolag.test',true);
      insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value) values ('${CLIENT_A}','test','${uid(23)}','EdielId','77777');`)
    expect(await statuses()).toEqual(['approved', 'approved', 'approved'])
  })

  it('byte via en lucka upptäcks: adressen tas bort och ersätts av en annan', async () => {
    await db.query(`update ediel_mailboxes set is_active=false where id='${uid(41)}'`)
    expect((await decide(db, GRIDEX))).toMatchObject({ outcome: 'stoppa', reasonCode: 'identity_unresolved', missing: ['production_identity'] })
    await db.query(`insert into ediel_mailboxes(company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox) values (null,'production','Ny','ny@plattform.test',true,true)`)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
    // Den gamla adressen tillbaka gör inte det gamla godkännandet giltigt igen.
    await db.exec(`delete from ediel_mailboxes where email_address='ny@plattform.test'; update ediel_mailboxes set is_active=true where id='${uid(41)}'`)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
  })

  it('svaret bär tidsgränsen ur regelregistret: slutet av dagen två veckor efter ändringen', async () => {
    await db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)
    const decision = await decide(db, CLIENT_A)
    expect(decision).toMatchObject({ outcome: 'stoppa', status: 'under_test', reasonCode: 'evidence_older_than_change' })
    expect(new Date(decision.deadlineAt!).toISOString()).toBe(retestUntil(decision.lapsedAt!))
    // En ändring till, eller ett nytt bevis som väntar på person 2, flyttar inte tidsgränsen.
    await db.query(`update tenant_counterparty_relations set is_enabled=false where id='${uid(61)}'`)
    const later = await decide(db, CLIENT_A)
    expect(later.deadlineAt).toBe(decision.deadlineAt)
    expect(new Date(later.evidenceAfter!).getTime()).toBeGreaterThan(new Date(decision.lapsedAt!).getTime())
    const waiting = await register(db, CLIENT_A, { change: { edielAddress: 'ny@plattform.test', unbEdielId: '11001', transportAgentEdielId: null, evidenceReference: 'bevis/nytt' } })
    expect(waiting).toMatchObject({ reasonCode: 'super_admin_approval_missing', status: 'under_test', deadlineAt: decision.deadlineAt })
  })

  it.each([
    ['sent på kvällen svensk tid', '2026-01-10T22:59:59Z', '2026-01-24T22:59:59.999Z'],
    ['efter midnatt svensk tid', '2026-01-10T23:00:00Z', '2026-01-25T22:59:59.999Z'],
    ['över övergången till sommartid', '2026-03-20T10:00:00Z', '2026-04-03T21:59:59.999Z'],
    ['över övergången till vintertid', '2026-10-20T10:00:00Z', '2026-11-03T22:59:59.999Z'],
  ])('databasen och regelregistret räknar samma tidsgräns: %s', async (_when, from, until) => {
    const [{ value }] = await rows<{ value: string }>(`select gridex_ediel_readiness.portal_retest_until_v1('${from}') value`)
    expect(new Date(value).toISOString()).toBe(until)
    expect(retestUntil(from)).toBe(until)
  })

  it('ett schemalagt id-byte räknas från sin startdag, även innan någon har skrivit något', async () => {
    // Bolag A:s nya id ligger inne sedan tidigare och började gälla efter beviset.
    await seed(db, `update ediel_agt_readiness set portal_status_at=portal_status_at - interval '3 days', identity_snapshot=identity_snapshot||jsonb_build_object('takenAt',clock_timestamp()-interval '3 days');
      update tenant_actor_identifiers set valid_to=now() - interval '1 day' where id='${uid(52)}';
      insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${CLIENT_A}','production','${uid(23)}','EdielId','11009',now() - interval '1 day')`)
    const [{ start }] = await rows<{ start: string }>(`select to_jsonb(now() - interval '1 day') start`)
    expect(await statuses()).toEqual(['approved', 'under_test', 'approved'])
    expect(await decide(db, CLIENT_A)).toMatchObject({ reasonCode: 'evidence_older_than_change', lapsedAt: start, evidenceAfter: start })
    const change = { legalEdielId: '11009', evidenceReference: 'bevis/nytt' }
    const [{ at }] = await rows<{ at: string }>(`select (now() - interval '2 days')::text at`)
    expect((await refusal(db, () => register(db, CLIENT_A, { at, change })))?.message).toBe('ediel_portal_evidence_older_than_change')
    await register(db, CLIENT_A, { change })
    expect((await approve(db, CLIENT_A)).status).toBe('approved')
  })
})

describe('NY.68: flera subadresser och adresser', () => {
  const route = (id: number, values: Record<string, unknown>, company = CLIENT_A) => {
    const row = { id: uid(id), company_id: company, environment: 'production', is_enabled: true, message_family: 'PRODAT', ...values }
    return db.query(`insert into ediel_route_profiles(${Object.keys(row).join(',')}) values (${Object.keys(row).map((_, n) => `$${n + 1}`).join(',')})`, Object.values(row))
  }
  const change = (id: number, set: string) => db.query(`update ediel_route_profiles set ${set} where id='${uid(id)}'`)
  const evidenceFor = (unbEdielId: string, name = 'subadress') => ({ unbEdielId, evidenceReference: `bevis/${name}` })
  /** Bolag A är godkänt med subadressen SUB0 på sin rutt. */
  const approveWithSub0 = async () => {
    await saveSystem(db)
    await route(71, { sender_sub_address: 'SUB0' })
    await register(db, CLIENT_A, { change: evidenceFor('54321:SUB0', 'sub0') })
    expect((await approve(db, CLIENT_A)).status).toBe('approved')
  }
  const events = async () => (await rows(`select 1 from ediel_retest_invalidations where company_id='${CLIENT_A}' and source_type='production_unb_identity_change' and message_family='PRODAT'`)).length

  it('en rutt som stängs av och får en ny subadress i samma sparning ger Under test när den slås på', async () => {
    await approveWithSub0()
    await change(71, `is_enabled=false, sender_sub_address='SUB1'`)
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
    await change(71, 'is_enabled=true')
    expect(await decide(db, CLIENT_A)).toMatchObject({ status: 'under_test', reasonCode: 'evidence_older_than_change', deadlineAt: expect.any(String) })
    await setGate(db, true, ALL)
    expect((await decideMessage(db, CLIENT_A, await message(db, 301, CLIENT_A, { code: 'Z03', variant: 'L', subaddress: 'SUB1' }))).outcome).toBe('stoppa')
  })

  it('en ny rutt med ny subadress bredvid den gamla ger Under test, och ett bevis med den nya subadressen häver det', async () => {
    await approveWithSub0()
    await route(72, { sender_sub_address: 'SUB9', sender_subaddress: 'SUB9', own_subaddress: 'SUB9' })
    expect(await decide(db, CLIENT_A)).toMatchObject({ status: 'under_test', reasonCode: 'evidence_older_than_change', deadlineAt: expect.any(String) })
    expect((await refusal(db, () => register(db, CLIENT_A, { change: evidenceFor('54321') })))?.message).toBe('ediel_portal_evidence_identity_mismatch')
    await register(db, CLIENT_A, { change: evidenceFor('54321:SUB9') })
    expect((await approve(db, CLIENT_A)).status).toBe('approved')
    // Den gamla rutten finns kvar. En fil därifrån har en avsändare som beviset inte gäller.
    const file = async (id: number, subaddress?: string) => decideMessage(db, CLIENT_A, await message(db, id, CLIENT_A, { code: 'Z03', variant: 'L', subaddress }))
    expect((await file(302, 'SUB9')).outcome).toBe('tillåt')
    expect(await file(303, 'SUB0')).toMatchObject({ outcome: 'stoppa', status: 'under_test', reasonCode: 'identity_differs_from_evidence', differs: ['unbEdielId'] })
    expect((await file(304)).outcome).toBe('stoppa')
  })

  it('samma subadress ger inget omtest: av och på, en rutt till och den andra kolumnen', async () => {
    await approveWithSub0()
    await change(71, 'is_enabled=false')
    await change(71, 'is_enabled=true')
    await route(72, { sender_subaddress: 'SUB0' })
    await change(71, `sender_subaddress='SUB0', sender_sub_address=null`)
    await db.query(`delete from ediel_route_profiles where id='${uid(72)}'`)
    // Avstängd, testmiljö, en annan meddelandetyp och energitjänstens rutt gäller inte elhandlarens PRODAT.
    await route(73, { sender_sub_address: 'SUB5', is_enabled: false })
    await route(74, { sender_sub_address: 'SUB5', environment: 'test' })
    await route(75, { sender_sub_address: 'SUB5', message_family: 'UTILTS' })
    await route(76, { sender_sub_address: 'SUB5', application_reference: '23-DGI-PRODAT' })
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
    expect(await events()).toBe(0)
  })

  it('läser sender_subaddress före sender_sub_address, som sändningen gör', async () => {
    await approveWithSub0()
    await change(71, `sender_sub_address='SUB7', sender_subaddress='SUB0'`)
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
    await change(71, `sender_sub_address='SUB0', sender_subaddress='SUB7'`)
    expect((await decide(db, CLIENT_A)).status).toBe('under_test')
  })

  it('avsändarinställningen gäller när rutten saknar egen subadress, och en ändring där ger Under test för den meddelandetypen', async () => {
    await saveSystem(db)
    await saveSystem(db, 'UTILTS')
    await db.query(`insert into ediel_actor_settings(id,company_id,actor_name,actor_ediel_id,actor_role,environment,is_active,sender_subaddress,sender_subaddress_prodat) values ('${uid(77)}','${CLIENT_A}','A','11001','supplier','production',true,'BAS','PRO')`)
    await route(71, {})
    expect((await refusal(db, () => register(db, CLIENT_A, { change: evidenceFor('54321', 'utan') })))?.message).toBe('ediel_portal_evidence_identity_mismatch')
    await register(db, CLIENT_A, { change: evidenceFor('54321:PRO', 'pro') })
    await register(db, CLIENT_A, { family: 'UTILTS', change: evidenceFor('54321:BAS', 'bas') })
    await approve(db, CLIENT_A)
    await approve(db, CLIENT_A, { family: 'UTILTS' })
    // Av och på med samma uppgifter ändrar inget.
    await db.query(`update ediel_actor_settings set is_active=false where id='${uid(77)}'`)
    await db.query(`update ediel_actor_settings set is_active=true where id='${uid(77)}'`)
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
    await db.query(`update ediel_actor_settings set sender_subaddress_prodat='PRO2' where id='${uid(77)}'`)
    expect((await decide(db, CLIENT_A)).status).toBe('under_test')
    expect((await decide(db, CLIENT_A, { family: 'UTILTS' })).status).toBe('approved')
  })

  it('en rutt med egen subadress bredvid inställningen: Z03 läser inställningen först, Z13 rutten, så båda räknas', async () => {
    await saveSystem(db)
    await db.query(`insert into ediel_actor_settings(id,company_id,actor_name,actor_ediel_id,actor_role,environment,is_active,sender_sub_address) values ('${uid(77)}','${CLIENT_A}','A','11001','supplier','production',true,'BAS')`)
    await route(71, {})
    await register(db, CLIENT_A, { change: evidenceFor('54321:BAS', 'bas') })
    await approve(db, CLIENT_A)
    await change(71, `sender_sub_address='RUTT'`)
    expect(await decide(db, CLIENT_A)).toMatchObject({ status: 'under_test', reasonCode: 'evidence_older_than_change', deadlineAt: expect.any(String) })
    await register(db, CLIENT_A, { change: evidenceFor('54321:RUTT', 'rutt') })
    await approve(db, CLIENT_A)
    // Beviset gäller rutten. En fil som sänds med inställningens subadress omfattas inte.
    expect((await decideMessage(db, CLIENT_A, await message(db, 305, CLIENT_A, { code: 'Z13', variant: 'V', subaddress: 'RUTT' }))).outcome).toBe('tillåt')
    expect((await decideMessage(db, CLIENT_A, await message(db, 306, CLIENT_A, { code: 'Z03', variant: 'L', subaddress: 'BAS' }))).outcome).toBe('stoppa')
  })

  it('bevisets rutt tas bort och kommer tillbaka: det gamla godkännandet gäller inte igen', async () => {
    await saveSystem(db)
    await route(71, { sender_sub_address: 'SUB0' })
    await route(72, { sender_sub_address: 'SUB9' })
    await register(db, CLIENT_A, { change: evidenceFor('54321:SUB0', 'sub0') })
    await approve(db, CLIENT_A)
    await change(71, 'is_enabled=false')
    expect(await decide(db, CLIENT_A)).toMatchObject({ status: 'under_test', deadlineAt: expect.any(String) })
    await change(71, 'is_enabled=true')
    expect((await decide(db, CLIENT_A)).status).toBe('under_test')
    expect(await events()).toBe(2)
  })

  it('två delade adresser: byts bevisets adress sätts Under test med tidsgräns, och bytet tillbaka häver det inte', async () => {
    await db.query(`insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox) values ('${uid(42)}',null,'production','Andra','andra@plattform.test',true,true)`)
    await approveFully(db, ALL)
    expect(await statuses()).toEqual(['approved', 'approved', 'approved'])
    await db.query(`update ediel_mailboxes set is_active=false where id='${uid(41)}'`)
    expect(await decide(db, CLIENT_A)).toMatchObject({ status: 'under_test', reasonCode: 'evidence_older_than_change', deadlineAt: expect.any(String) })
    await db.query(`update ediel_mailboxes set is_active=true where id='${uid(41)}'`)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
    expect(await rows(`select count(*)::int n from ediel_retest_invalidations where source_type='production_ediel_address_change'`)).toEqual([{ n: 3 }])
    // Beviset gäller den andra adressen. Då spelar det ingen roll att den första försvinner.
    await register(db, CLIENT_A, { change: { edielAddress: 'andra@plattform.test', evidenceReference: 'bevis/andra' } })
    await approve(db, CLIENT_A)
    await db.query(`update ediel_mailboxes set is_active=false where id='${uid(41)}'`)
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
  })
})

describe('NY.68: en ändring som började gälla på ett bestämt datum', () => {
  /** Godkännandet gjordes för tre dagar sedan. Ändringen låg inne och började gälla utan att någon skrev något. */
  const since = async (sql: string) => {
    await approveFully(db, ALL)
    await seed(db, `update ediel_agt_readiness set portal_status_at=portal_status_at - interval '3 days', evidence_approved_at=evidence_approved_at - interval '3 days',
      identity_snapshot=identity_snapshot||jsonb_build_object('takenAt',clock_timestamp() - interval '3 days'); ${sql}`)
  }
  const at = async (sql: string) => (await rows<{ at: string }>(`select to_jsonb((${sql})::timestamptz) at`))[0].at

  it('avslutat ombud: nytt bevis går att registrera, och ett äldre än slutdatumet nekas', async () => {
    await since(`update tenant_counterparty_relations set valid_to=now() - interval '1 day' where id='${uid(61)}'`)
    const end = await at(`now() - interval '1 day'`)
    expect(await decide(db, CLIENT_A)).toMatchObject({ status: 'under_test', lapsedAt: end, evidenceAfter: end, deadlineAt: expect.any(String) })
    const change = { unbEdielId: '11001', transportAgentEdielId: null, evidenceReference: 'bevis/utan-ombud' }
    expect((await refusal(db, async () => register(db, CLIENT_A, { at: await at(`now() - interval '2 days'`), change })))?.message).toBe('ediel_portal_evidence_older_than_change')
    await register(db, CLIENT_A, { at: await at(`now() - interval '1 hour'`), change })
    expect((await approve(db, CLIENT_A)).status).toBe('approved')
    expect(await rows(`select distinct to_jsonb(created_at) at from ediel_retest_invalidations where company_id='${CLIENT_A}' and source_type='production_unb_identity_change'`)).toEqual([{ at: end }])
  })

  it('ombudets id byts på ett bestämt datum: två veckor från bytet, och nytt bevis går att registrera', async () => {
    await since(`update platform_actor_identifiers set valid_to=current_date - 1 where id='${uid(31)}';
      insert into platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified,valid_from) values ('${uid(32)}','${GRIDEX_ACTOR}','EdielId','54399',true,current_date)`)
    const start = await at('current_date')
    expect(await statuses()).toEqual(['approved', 'under_test', 'under_test'])
    const decision = await decide(db, CLIENT_A)
    expect(decision).toMatchObject({ reasonCode: 'evidence_older_than_change', lapsedAt: start })
    expect(new Date(decision.deadlineAt!).toISOString()).toBe(retestUntil(start))
    await register(db, CLIENT_A, { change: { unbEdielId: '54399', transportAgentEdielId: '54399', evidenceReference: 'bevis/nytt-id' } })
    expect((await approve(db, CLIENT_A)).status).toBe('approved')
    expect((await decide(db, CLIENT_B)).deadlineAt).toBe(decision.deadlineAt)
  })

  it('en ändring som görs nu räknas från nu, även om ett datum har passerat dessförinnan', async () => {
    // Raden för samma id gäller från i går. Inget id ändrades då.
    await since(`update tenant_actor_identifiers set valid_from=now() - interval '1 day' where id='${uid(52)}'`)
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
    await db.query(`update tenant_actor_identifiers set identifier_value='11009' where id='${uid(52)}'`)
    const change = { legalEdielId: '11009', evidenceReference: 'bevis/nytt-id' }
    expect((await refusal(db, async () => register(db, CLIENT_A, { at: await at(`now() - interval '1 hour'`), change })))?.message).toBe('ediel_portal_evidence_older_than_change')
    expect(await register(db, CLIENT_A, { change })).toMatchObject({ reasonCode: 'super_admin_approval_missing' })
  })

  it('ett datum som har passerat och en ändring som görs nu: tidsgränsen från datumet, beviset efter ändringen', async () => {
    await since(`update tenant_counterparty_relations set valid_to=now() - interval '1 day' where id='${uid(61)}'`)
    await db.query(`insert into ediel_route_profiles(company_id,environment,is_enabled,message_family,sender_subaddress) values ('${CLIENT_A}','production',true,'PRODAT','SUB9')`)
    expect(await decide(db, CLIENT_A)).toMatchObject({ status: 'under_test', lapsedAt: await at(`now() - interval '1 day'`) })
    const change = { unbEdielId: '11001:SUB9', transportAgentEdielId: null, evidenceReference: 'bevis/ny-subadress' }
    expect((await refusal(db, async () => register(db, CLIENT_A, { at: await at(`now() - interval '1 hour'`), change })))?.message).toBe('ediel_portal_evidence_older_than_change')
    expect(await register(db, CLIENT_A, { change })).toMatchObject({ reasonCode: 'super_admin_approval_missing' })
  })
})

describe('NY.68: byte till Gridex', () => {
  it('portalens Under test ger två veckor från bytet, inte från dagen någon tittade', async () => {
    await saveSystem(db)
    await db.query(`update tenant_counterparty_relations set is_enabled=false where id='${uid(61)}'`)
    await seed(db, `delete from ediel_retest_invalidations; update tenant_counterparty_relations set is_enabled=true, valid_from=now() - interval '5 days' where id='${uid(61)}'`)
    await register(db, CLIENT_A, { change: { portalStatus: 'under_test', evidenceReference: null } })
    const [{ start }] = await rows<{ start: string }>(`select to_jsonb(now() - interval '5 days') start`)
    expect(await decide(db, CLIENT_A)).toMatchObject({ status: 'under_test', lapsedAt: start, deadlineAt: expect.any(String) })
  })
})

describe('NY.68: Under test hävs bara med nytt bevis efter ändringen', () => {
  const change = () => db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)
  beforeEach(async () => { await approveFully(db, ALL) })

  it('nekar gammalt bevis efter ändrad adress och tar emot ett nytt', async () => {
    const before = await dayBefore()
    await change()
    const change_ = { edielAddress: 'ny@plattform.test', evidenceReference: 'bevis/nytt' }
    expect((await refusal(db, () => register(db, CLIENT_A, { at: before, change: change_ })))?.message).toBe('ediel_portal_status_older_than_registered')
    // Ett bevis som är nyare än det gamla men äldre än ändringen nekas också.
    const [{ at }] = await rows<{ at: string }>(`select (portal_status_at + (invalidated_at - portal_status_at) / 2)::text at from ediel_agt_readiness where company_id='${CLIENT_A}'`)
    expect((await refusal(db, () => register(db, CLIENT_A, { at, change: change_ })))?.message).toBe('ediel_portal_evidence_older_than_change')
    expect((await refusal(db, () => register(db, CLIENT_A)))?.message).toBe('ediel_portal_evidence_identity_mismatch')
    expect(await register(db, CLIENT_A, { change: change_ })).toMatchObject({ outcome: 'stoppa', status: 'under_test', reasonCode: 'super_admin_approval_missing' })
    expect(await approve(db, CLIENT_A)).toMatchObject({ outcome: 'tillåt', status: 'approved' })
    expect(await statuses()).toEqual(['under_test', 'approved', 'under_test'])
  })

  it('två ändringar i följd: tidsgränsen från den första, och beviset måste vara nyare än den andra', async () => {
    await change()
    const first = await decide(db, CLIENT_A)
    await db.query(`update ediel_mailboxes set email_address='tredje@plattform.test' where id='${uid(41)}'`)
    const second = await decide(db, CLIENT_A)
    expect(second).toMatchObject({ status: 'under_test', lapsedAt: first.lapsedAt, deadlineAt: first.deadlineAt })
    expect(new Date(second.evidenceAfter!).getTime()).toBeGreaterThan(new Date(first.evidenceAfter!).getTime())
    const change_ = { edielAddress: 'tredje@plattform.test', evidenceReference: 'bevis/nytt' }
    const [{ at }] = await rows<{ at: string }>(`select ('${first.evidenceAfter}'::timestamptz + ('${second.evidenceAfter}'::timestamptz - '${first.evidenceAfter}'::timestamptz) / 2)::text at`)
    expect((await refusal(db, () => register(db, CLIENT_A, { at, change: change_ })))?.message).toBe('ediel_portal_evidence_older_than_change')
    await register(db, CLIENT_A, { change: change_ })
    expect((await approve(db, CLIENT_A)).status).toBe('approved')
  })

  it('en ändring mellan registrering och godkännande gör beviset för gammalt', async () => {
    await change()
    await register(db, CLIENT_A, { change: { edielAddress: 'ny@plattform.test', evidenceReference: 'bevis/nytt' } })
    await db.query(`update tenant_counterparty_relations set is_enabled=false where id='${uid(61)}'`)
    // Frågorna som väntar på transaktionens slut körs nu, annars går tabellen inte att ändra i provet.
    await db.query('set constraints all immediate')
    // Områden, ombudsunderlag och uppdrag prövas i egna prov (ONB-2, 2.24). Här gäller frågan bara bevisets ålder.
    for (const trigger of ['agent_areas_before_activation', 'agent_evidence_before_activation', 'tenant_counterparty_relations_transport_agent_mandate', 'tenant_counterparty_relations_transport_agent_notice']) await db.query(`alter table tenant_counterparty_relations disable trigger ${trigger}`)
    await db.query(`update tenant_counterparty_relations set is_enabled=true where id='${uid(61)}'`)
    expect((await refusal(db, () => approve(db, CLIENT_A)))?.message).toBe('ediel_portal_evidence_older_than_change')
  })

  it('ett gammalt bevis med nytt datum häver inte Under test', async () => {
    const address = { edielAddress: 'ny@plattform.test' }
    // Registrerat för UTILTS före ändringen, men aldrig godkänt.
    await saveSystem(db, 'UTILTS')
    await register(db, CLIENT_A, { family: 'UTILTS', change: { evidenceReference: 'bevis/oanvänt' } })
    await change()
    for (const evidenceReference of [`bevis/${CLIENT_A}/PRODAT`, 'bevis/oanvänt']) {
      expect((await refusal(db, () => register(db, CLIENT_A, { change: { ...address, evidenceReference } })))?.message, evidenceReference).toBe('ediel_portal_evidence_already_used')
    }
    await register(db, CLIENT_A, { change: { ...address, evidenceReference: 'bevis/nytt' } })
    // Samma länk går att rätta före godkännandet, och samma bevis kan visa flera meddelandetyper.
    await register(db, CLIENT_A, { change: { ...address, evidenceReference: 'bevis/nytt' } })
    await approve(db, CLIENT_A)
    await register(db, CLIENT_A, { family: 'UTILTS', change: { ...address, evidenceReference: 'bevis/nytt' } })
    expect((await approve(db, CLIENT_A, { family: 'UTILTS' })).status).toBe('approved')
    // Nästa ändring: inget av de två tidigare bevisen duger, inte heller om länkarna skrivs om i tabellen.
    await db.query(`update ediel_mailboxes set email_address='tredje@plattform.test' where id='${uid(41)}'`)
    await db.query(`update ediel_agt_readiness set evidence_links='{}'`)
    for (const evidenceReference of [`bevis/${CLIENT_A}/PRODAT`, 'bevis/nytt']) {
      expect((await refusal(db, () => register(db, CLIENT_A, { change: { edielAddress: 'tredje@plattform.test', evidenceReference } })))?.message, evidenceReference).toBe('ediel_portal_evidence_already_used')
    }
  })

  it('ett godkänt bevis kan inte användas igen efter att portalen har visat Under test', async () => {
    const [{ at }] = await rows<{ at: string }>(`select portal_status_at::text at from ediel_agt_readiness where company_id='${CLIENT_A}'`)
    // Under test är daterat före dagen då beviset registrerades hos oss.
    await register(db, CLIENT_A, { at, change: { portalStatus: 'under_test', evidenceReference: null } })
    expect((await refusal(db, () => register(db, CLIENT_A, { change: { evidenceReference: `bevis/${CLIENT_A}/PRODAT` } })))?.message).toBe('ediel_portal_evidence_already_used')
  })

  it('ingen annan skrivning häver Under test', async () => {
    await change()
    for (const write of [
      `update ediel_agt_readiness set needs_retest=false, retest_reason=null, invalidated_at=null, invalidation_source=null`,
      `update ediel_agt_readiness set needs_retest=false, evidence_registered_at=clock_timestamp()`,
    ]) expect((await refusal(db, () => db.query(write)))?.message, write).toMatch(/ediel_retest_requires_new_evidence|ediel_portal_evidence_changed_after_approval/)
    const lapsed = () => rows(`select invalidated_at::text at from ediel_agt_readiness order by id`), before = await lapsed()
    for (const value of [`'2000-01-01'`, 'null']) {
      await db.query(`update ediel_agt_readiness set invalidated_at=${value}`)
      expect(await lapsed(), value).toEqual(before)
    }
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
  })

  it('en händelse i loggen räcker, även om flaggan aldrig sattes', async () => {
    await seed(db, `insert into ediel_retest_invalidations(company_id,actor_role,source_type,reason,created_at) values ('${CLIENT_A}','electricity_supplier','production_transport_agent_change','x',clock_timestamp())`)
    expect(await rows(`select needs_retest from ediel_agt_readiness where company_id='${CLIENT_A}'`)).toEqual([{ needs_retest: false }])
    expect(await statuses()).toEqual(['approved', 'under_test', 'approved'])
  })

  it('en person räcker för att sätta Under test eller Ej godkänd', async () => {
    expect(await register(db, CLIENT_A, { change: { portalStatus: 'under_test', evidenceReference: 'bevis/under-test' } })).toMatchObject({ outcome: 'stoppa', status: 'under_test', reasonCode: 'portal_under_test' })
    expect(await register(db, CLIENT_B, { change: { portalStatus: 'not_approved', evidenceReference: null } })).toMatchObject({ outcome: 'stoppa', status: 'not_approved', reasonCode: 'portal_not_approved' })
    expect((await decide(db, GRIDEX)).status).toBe('approved')
  })

  it('rutt- och certifikatändringar är inga ändringar i portalen', async () => {
    await db.query(`insert into ediel_retest_invalidations(company_id,source_type,reason) values ('${CLIENT_A}','route_change','x'),('${CLIENT_A}','certificate_change','x')`)
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
  })
})

describe('NY.68: en adress som sparas i samma ögonblick som den första registreringen', () => {
  // Bytet hann inte se den nya raden, så ingen händelse finns. Här görs det genom att triggern inte körs.
  const unseen = () => seed(db, `update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)
  const change = { edielAddress: 'ny@plattform.test', evidenceReference: 'bevis/nytt' }

  it('bolaget fastnar inte: beviset med den nya adressen går att registrera och godkänna', async () => {
    await saveSystem(db)
    await register(db, CLIENT_A)
    await unseen()
    expect((await refusal(db, () => approve(db, CLIENT_A)))?.message).toBe('ediel_portal_evidence_identity_mismatch')
    const at = (await rows<{ at: string }>('select clock_timestamp()::text at'))[0].at
    await register(db, CLIENT_A, { at, change })
    expect(await approve(db, CLIENT_A)).toMatchObject({ status: 'approved' })
    expect(await rows('select 1 from ediel_retest_invalidations')).toEqual([])
  })

  it('en rad som har varit godkänd får inget undantag', async () => {
    await approveFully(db, [CLIENT_A])
    await unseen()
    const at = (await rows<{ at: string }>('select clock_timestamp()::text at'))[0].at
    expect((await refusal(db, () => register(db, CLIENT_A, { at, change })))?.message).toBe('ediel_portal_evidence_older_than_change')
    // Inte heller medan ett nytt bevis väntar på godkännande.
    await register(db, CLIENT_A, { change: { portalStatus: 'under_test', edielAddress: 'ny@plattform.test', evidenceReference: 'bevis/test' } })
    await register(db, CLIENT_A, { change })
    await seed(db, `update ediel_mailboxes set email_address='tredje@plattform.test' where id='${uid(41)}'`)
    const later = (await rows<{ at: string }>('select clock_timestamp()::text at'))[0].at
    expect((await refusal(db, () => register(db, CLIENT_A, { at: later, change: { edielAddress: 'tredje@plattform.test', evidenceReference: 'bevis/tredje' } })))?.message).toBe('ediel_portal_evidence_older_than_change')
  })
})

describe('NY.68: vilka meddelanden spärren gäller', () => {
  it('Z03, Z08, Z09, Z13 och Z18 stoppas; undantagen med egen frist går till handläggare', async () => {
    const answer = async (code: string, variant?: string, followsZ04d?: boolean) => (await decide(db, GRIDEX, { message: { code, variant, followsZ04d } })).outcome
    const stopped = [['Z03', 'L'], ['Z03', 'LK'], ['Z03', 'H'], ['Z09', 'E'], ['Z09', 'F'], ['Z09', 'G'], ['Z13', 'V'], ['Z13', 'VH'], ['Z13', 'S'], ['Z18', 'V'], ['Z18', 'S']]
    const handled = [['Z03', 'C'], ['Z08', 'H'], ['Z08', 'LK'], ['Z09', 'D'], ['Z09', 'B']]
    for (const [code, variant] of stopped) expect(await answer(code, variant), code + variant).toBe('stoppa')
    for (const [code, variant] of handled) expect(await answer(code, variant), code + variant).toBe('handlägg')
    expect(await answer('Z09', 'B', false)).toBe('stoppa')
    expect(await answer('Z09', 'B', true)).toBe('handlägg')
    // Tom, okänd eller felskriven variant: en person avgör, så att ingen frist passerar i tysthet.
    for (const code of ['Z03', 'Z08', 'Z09', 'Z13', 'Z18']) for (const variant of [undefined, '', 'X', 'VL']) expect(await answer(code, variant), `${code} ${variant}`).toBe('handlägg')
    await approveFully(db, [GRIDEX])
    for (const [code, variant] of [...stopped, ...handled]) expect(await answer(code, variant), code + variant).toBe('tillåt')
  })

  it('läser kod, variant och mottagare i filen', async () => {
    const answer = async (id: number, input: Parameters<typeof message>[3]) => (await decideMessage(db, GRIDEX, await message(db, id, GRIDEX, input))).outcome
    expect(await answer(101, { code: 'Z03', variant: 'L' })).toBe('stoppa')
    expect(await answer(102, { code: 'Z03', variant: 'C' })).toBe('handlägg')
    expect(await answer(103, { code: 'Z08', variant: 'H' })).toBe('handlägg')
    for (const [n, [code, variant]] of [['Z13', 'V'], ['Z13', 'VH'], ['Z13', 'S'], ['Z18', 'V'], ['Z18', 'S'], ['Z09', 'E'], ['Z09', 'F'], ['Z09', 'G']].entries()) {
      const id = await message(db, 150 + n, GRIDEX, { code, variant })
      expect(await decideMessage(db, GRIDEX, id), code + variant).toMatchObject({ outcome: 'stoppa', messageCode: code, variant })
    }
    expect(await answer(160, { code: 'Z08', variant: 'LK' })).toBe('handlägg')
    // Filen saknar variant, eller har en som inte finns: handlägg, även om raden påstår L.
    expect(await answer(161, { code: 'Z03' })).toBe('handlägg')
    const odd = await message(db, 162, GRIDEX, { code: 'Z03', variant: 'Z99' })
    await seed(db, `update ediel_messages set rule_profile_key='PRODAT:Z03:L:26.A:r3' where id='${odd}'`)
    expect(await decideMessage(db, GRIDEX, odd)).toMatchObject({ outcome: 'handlägg', variant: null })
    // Två olika transaktionstyper i samma fil går inte att avgöra.
    const mixed = await message(db, 164, GRIDEX, { code: 'Z03', variant: 'L' })
    await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'UNT+',$x$CCI++Z13'CAV+Z24'UNT+$x$) where id='${mixed}'`)
    expect(await decideMessage(db, GRIDEX, mixed)).toMatchObject({ outcome: 'handlägg', variant: null })
    // En PRODAT med okänd kod är ingen känd övrig trafik.
    expect(await answer(163, { code: 'Z77', variant: 'L' })).toBe('handlägg')
    // Raden påstår en annan kod eller mottagare än filen: filen gäller.
    expect(await answer(104, { code: 'Z03', variant: 'L', row: { code: 'Z05' } })).toBe('stoppa')
    expect(await answer(105, { code: 'Z03', variant: 'L', row: { receiver: '91100' } })).toBe('stoppa')
    // Testsystemet, testmiljön, kvittenser och UTILTS släpps alltid.
    expect(await answer(106, { code: 'Z03', variant: 'L', receiver: '91100' })).toBe('tillåt')
    expect(await answer(107, { code: 'Z03', variant: 'L', environment: 'test' })).toBe('tillåt')
    for (const [n, [family, code]] of [['CONTRL', 'CONTRL'], ['APERAK', 'APERAK'], ['UTILTS_ERR', 'UTILTS-ERR'], ['UTILTS', 'E66'], ...['Z01', 'Z02', 'Z04', 'Z05', 'Z06', 'Z10', 'Z14', 'Z15'].map((code) => ['PRODAT', code])].entries()) {
      expect(await answer(110 + n, { family, code }), family).toBe('tillåt')
    }
  })

  it('Z09B går till handläggare bara när en Z04D har kommit för samma mätpunkt i samma bolag', async () => {
    const point = uid(81), other = uid(82)
    await message(db, 120, GRIDEX, { code: 'Z04', variant: 'D', direction: 'inbound', point })
    await message(db, 121, CLIENT_A, { code: 'Z04', variant: 'D', direction: 'inbound', point: other })
    await message(db, 122, GRIDEX, { code: 'Z04', variant: 'L', direction: 'inbound', point: other })
    expect((await decideMessage(db, GRIDEX, await message(db, 123, GRIDEX, { code: 'Z09', variant: 'B', point }))).outcome).toBe('handlägg')
    expect((await decideMessage(db, GRIDEX, await message(db, 124, GRIDEX, { code: 'Z09', variant: 'B', point: other }))).outcome).toBe('stoppa')
    // Utan känd mätpunkt går det inte att avgöra. Då ska ingen frist passera i tysthet.
    expect((await decideMessage(db, GRIDEX, await message(db, 125, GRIDEX, { code: 'Z09', variant: 'B' }))).outcome).toBe('handlägg')
  })

  it.each<[string, string, string]>([
    ['en Z04D utan kopplad mätpunkt', `metering_point_id=null`, 'handlägg'],
    ['en Z04 vars fil är gallrad och som saknar variant på raden', `raw_payload=null`, 'handlägg'],
    ['en gallrad fil utan kopplad mätpunkt', `raw_payload=null,metering_point_id=null`, 'handlägg'],
    ['en gallrad Z04D med varianten på raden', `raw_payload=null,rule_profile_key='PRODAT:Z04:D:26.A:r3'`, 'handlägg'],
    ['en gallrad Z04L med varianten på raden', `raw_payload=null,metering_point_id=null,rule_profile_key='PRODAT:Z04:L:26.A:r3'`, 'stoppa'],
    ['en Z04D utan kopplad mätpunkt i ett annat bolag', `metering_point_id=null,company_id='${CLIENT_A}'`, 'stoppa'],
  ])('Z09B efter %s', async (_name, change, outcome) => {
    const received = await message(db, 126, GRIDEX, { code: 'Z04', variant: 'D', direction: 'inbound', point: uid(81) })
    await seed(db, `update ediel_messages set ${change} where id='${received}'`)
    expect((await decideMessage(db, GRIDEX, await message(db, 127, GRIDEX, { code: 'Z09', variant: 'B', point: uid(81) }))).outcome).toBe(outcome)
  })

  it('Z13 prövas i den roll filen gäller', async () => {
    await seed(db, `insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${GRIDEX}','production','${GRIDEX_ACTOR}','energy_service_company','2026-01-01')`)
    await approveFully(db, [GRIDEX])
    const answer = async (id: number, application: string) => (await decideMessage(db, GRIDEX, await message(db, id, GRIDEX, { code: 'Z13', variant: 'V', application }))).outcome
    expect(await answer(130, '23-DDQ-PRODAT')).toBe('tillåt')
    expect(await answer(131, '23-DGI-PRODAT')).toBe('stoppa')
    // Rollen går inte att läsa: båda rollerna måste vara godkända.
    expect(await answer(132, 'OKÄND')).toBe('stoppa')
    await register(db, GRIDEX, { role: 'esco', change: { evidenceReference: 'bevis/esco' } })
    await approve(db, GRIDEX, { role: 'esco' })
    expect(await answer(133, 'OKÄND')).toBe('tillåt')
    await register(db, GRIDEX, { change: { portalStatus: 'under_test', evidenceReference: null } })
    expect(await answer(134, '23-DGI-PRODAT')).toBe('tillåt')
    expect(await answer(135, 'OKÄND')).toBe('stoppa')
  })

  it('databasen nekar ett felaktigt anrop, även när spärren är av', async () => {
    const ask = (action: string | null, message_: unknown = null, company: string | null = GRIDEX, role = 'supplier') => refusal(db, () => db.query('select company_new_business_decision_v1($1,$2,$3,$4)', [company, role, action, message_ === null ? null : JSON.stringify(message_)]))
    for (const wrong of [{ code: 'Z03L' }, { code: 'Z08H' }, { code: 'Z05' }, { code: '' }, { code: null }, {}, [], 'Z03', null]) expect((await ask('ediel_send', wrong))?.message, JSON.stringify(wrong)).toBe('company_new_business_message_code_invalid')
    for (const action of ['contract_sign', 'contract_terminate_by_company', 'contract_rescind_by_company']) {
      expect(await ask(action), action).toBeNull()
      expect((await ask(action, { code: 'Z03', variant: 'L' }))?.message, action).toBe('company_new_business_message_not_allowed')
    }
    for (const action of ['', 'sign', 'EDIEL_SEND', null]) expect((await ask(action, { code: 'Z03' }))?.message, String(action)).toBe('company_new_business_action_unknown')
    for (const company of [uid(999), null]) expect((await ask('contract_sign', null, company))?.message).toBe('company_new_business_company_unknown')
    expect((await ask('contract_sign', null, GRIDEX, 'grid_owner'))?.message).toBe('company_new_business_input_invalid')
  })

  it('nekar ett meddelande från ett annat bolag', async () => {
    const id = await message(db, 140, CLIENT_A, { code: 'Z03', variant: 'L' })
    expect((await refusal(db, () => decideMessage(db, GRIDEX, id)))?.message).toBe('company_new_business_message_unknown')
  })
})

describe('NY.68: spärren precis före utskick', () => {
  // Alla äldre kontroller i de två sändningsvägarna prövas i egna test. Här svarar de ja, så att bara den nya syns.
  const SCHEMAS = ['gridex_ediel_transport', 'gridex_outbound_dispatch'] as const
  // Som i koden: avsändaren finns bara i reservationen. Vid starten läses den från det sparade försöket.
  let attempts = new Map<string, string>(), next = 600
  const send = async (schema: string, company: string, messageId: string, action = 'prepare', from: string | null = SHARED_ADDRESS) => {
    const attemptId = action === 'prepare' ? uid(next += 1) : attempts.get(messageId)
    await db.query(`select ${schema}.mutate_v1($1)`, [JSON.stringify({ action, companyId: company, messageId, attemptId, actorUserId: REGISTRAR, environment: 'production', ...(action === 'prepare' ? { binding: from === null ? {} : { from } } : {}) })])
    if (action === 'prepare') attempts.set(messageId, attemptId!)
  }
  const refused = (...args: Parameters<typeof send>) => refusal(db, () => send(...args))
  beforeEach(async () => {
    attempts = new Map()
    await db.exec('create table public.prov_reservation(message_id text)')
    for (const schema of SCHEMAS) {
      await db.exec(`create or replace function ${schema}.mutate_before_new_business_v1(p_input jsonb) returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
        begin
          insert into public.prov_reservation values (p_input->>'messageId');
          if p_input->>'action'='prepare' then
            ${schema === 'gridex_outbound_dispatch' ? `insert into ${schema}.originals(message_id,company_id,environment,raw_payload,payload_hash,facts)
              select id,company_id,environment,raw_payload,'x','{}' from public.ediel_messages where id=(p_input->>'messageId')::uuid on conflict do nothing;` : ''}
            insert into ${schema}.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding)
            values ((p_input->>'attemptId')::uuid,(p_input->>'messageId')::uuid,(p_input->>'companyId')::uuid,p_input->>'environment',(p_input->>'actorUserId')::uuid,'{"kind":"direct"}',p_input->'binding');
          end if;
          return '{"proceed":true}';
        end $$`)
    }
  })
  const reserved = async () => (await rows('select 1 from prov_reservation')).length

  // Endast i den transaktionsbundna PGlite-databasen. Flytta ett enda syntetiskt
  // Z03 genom den ordinarie ägarspärren så att även nästa kontroll, NY.68, nås.
  const permittedZ03 = async (n: number, company: string, receiver = '91101') => {
    const [binding, customer, contract, request, site, point, intent] = Array.from({ length: 7 }, (_, i) => uid(n * 10 + i))
    await seed(db, `
      insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where t.tgname='e035_process_after_write' on conflict do nothing;
      update auth.users set email_confirmed_at=now() where id='${APPROVER}';
      update companies set operating_environment='production',live_ediel_enabled=true,ediel_production_enabled=true,
        ediel_production_status='live',live_approved_at=now() where id='${company}';
      insert into company_memberships(company_id,user_id,membership_role,accepted_at) values ('${company}','${APPROVER}','owner',now());
      insert into ediel_production_state(company_id,state,configuration_snapshot_id,readiness_check_id,first_live_send_approved_at,first_live_send_approved_by)
        values ('${company}','live',gen_random_uuid(),gen_random_uuid(),now(),'${REGISTRAR}');
      insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
        select '${binding}',m.company_id,m.id,m.user_id,m.accepted_at,s.first_live_send_approved_at,s.configuration_snapshot_id,s.readiness_check_id
        from company_memberships m join ediel_production_state s on s.company_id=m.company_id
        where m.company_id='${company}' and m.user_id='${APPROVER}';
      insert into customers(id,company_id,first_name,identity_number) values ('${customer}','${company}','Provkund','SYNTHETIC-${n}');
      insert into customer_contracts(id,company_id,customer_id) values ('${contract}','${company}','${customer}');`)
    await db.exec(`set local request.jwt.claims='{"role":"authenticated","sub":"${APPROVER}"}'`)
    expect(await rows(`select gridex_confirm_first_z03_v1('${company}','${binding}','${customer}','${contract}',true) as ok`)).toEqual([{ ok: true }])
    // Som i first-z03-owner-consent.test.ts är övriga processer syntetiska.
    // Ägarens spärr är aktiv även när signeringen och kön förbereds.
    await db.exec('alter table customer_contracts enable always trigger first_z03_before_contract; alter table ediel_outbox enable always trigger first_z03_before_queue')
    await seed(db, `
      update customer_contracts set status='signed',signed_at=clock_timestamp() where id='${contract}' and company_id='${company}';
      insert into supplier_switch_requests(id,company_id,customer_contract_id,customer_id,incoming_supplier_name,site_id,metering_point_id)
        values ('${request}','${company}','${contract}','${customer}','Provbolag','${site}','${point}');
      insert into ediel_message_intents(id,company_id,environment,message_family,message_code,business_process,
        sender_ediel_id,receiver_ediel_id,application_reference,customer_id,customer_site_id,supplier_switch_request_id,
        interchange_reference,message_reference,idempotency_key,created_by,validation_status,created_at)
        values ('${intent}','${company}','production','PRODAT','Z03','supplier_switch',
          '54321','${receiver}','23-DDQ-PRODAT','${customer}','${site}','${request}','I${n}','1','${intent}','${REGISTRAR}','validated',clock_timestamp());`)
    await db.exec(`set local request.jwt.claims='{"role":"service_role"}'`)
    expect(await rows(`select gridex_register_z03_origin_v1('${company}','${contract}','${request}','${intent}','${REGISTRAR}',false) as ok`)).toEqual([{ ok: true }])
    await db.exec('reset request.jwt.claims')
    const id = await message(db, n, company, { code: 'Z03', variant: 'L', receiver, point })
    await seed(db, `
      update ediel_messages set intent_id='${intent}',customer_id='${customer}',site_id='${site}',switch_request_id='${request}',
        immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),immutable_rendered_at=clock_timestamp()
        where id='${id}' and company_id='${company}';
      insert into ediel_outbox(company_id,ediel_message_id,lock_key,environment) values ('${company}','${id}','${id}','production');`)
    expect(await rows(`select gridex_first_z03_allowed_v1('${company}',null,'${id}') as ok`)).toEqual([{ ok: true }])
    expect(await rows(`select message_id from gridex_first_z03.first_messages where binding_id='${binding}'`)).toEqual([{ message_id: id }])
    expect(await rows('select 1 from gridex_first_z03.receipts')).toEqual([])
    return id
  }

  it.each(SCHEMAS)('utan ägarens ja nekas första Z03 i %s även om bolaget är godkänt', async (schema) => {
    await approveFully(db, [CLIENT_A])
    await setGate(db, true, ALL)
    const id = await message(db, 200, CLIENT_A, { code: 'Z03', variant: 'L' })
    expect(await refused(schema, CLIENT_A, id)).toMatchObject({ message: 'first_z03_owner_consent_required' })
    expect(await reserved()).toBe(0)
    expect(await rows('select 1 from gridex_first_z03.first_messages')).toEqual([])
    expect(await rows('select 1 from gridex_first_z03.decisions')).toEqual([])
  })

  it('är av efter migreringen: inget stoppas, men rätt svar räknas ut', async () => {
    const id = await permittedZ03(201, GRIDEX)
    for (const schema of SCHEMAS) for (const action of ['prepare', 'enter']) await send(schema, GRIDEX, id, action)
    expect(await reserved()).toBe(4)
    expect(await decideMessage(db, GRIDEX, id)).toMatchObject({ outcome: 'stoppa', enforced: false, proceed: true })
  })

  it.each(SCHEMAS)('stoppar Z03L under test i %s, vid reservation och start, och släpper efter nytt bevis', async (schema) => {
    await approveFully(db, ALL)
    await setGate(db, true)
    const id = await permittedZ03(202, CLIENT_A)
    await send(schema, CLIENT_A, id)
    // Ett gammalt godkännande slutar gälla när uppgiften ändras.
    await db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)
    for (const action of ['prepare', 'enter']) {
      const no = await refused(schema, CLIENT_A, id, action)
      expect(no).toMatchObject({ code: 'GX168', message: 'ediel_new_business_stopped' })
      expect(JSON.parse(no!.detail!)).toMatchObject({ reasonCode: 'evidence_older_than_change', status: 'under_test', deadlineAt: expect.any(String) })
    }
    expect(await reserved()).toBe(1)
    await send(schema, CLIENT_A, id, 'release')
    await send(schema, CLIENT_A, id, 'observe')
    await register(db, CLIENT_A, { change: { edielAddress: 'ny@plattform.test', evidenceReference: 'bevis/nytt' } })
    await approve(db, CLIENT_A)
    await send(schema, CLIENT_A, id, 'prepare', 'ny@plattform.test')
    // Bolag B delar adressen men har inget nytt bevis.
    const other = await permittedZ03(203, CLIENT_B)
    expect((await refused(schema, CLIENT_B, other))?.code).toBe('GX168')
  })

  describe.each(SCHEMAS)('mejlets avsändare ska vara bevisets Ediel-adress: %s', (schema) => {
    const NEW = 'ny@plattform.test'
    const addMailbox = () => db.query(`insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox) values ('${uid(42)}',null,'production','Ny','${NEW}',true,true)`)
    let id = ''
    beforeEach(async () => {
      await approveFully(db, ALL)
      await setGate(db, true)
      await db.exec('savepoint ordinarie')
      id = await permittedZ03(260, CLIENT_A)
    })
    const wrongSender = { code: 'GX168', message: 'ediel_new_business_stopped', hint: 'Mejlet sänds från en annan adress än den Ediel-adress som beviset gäller. Rätta avsändaren eller registrera ett nytt aktörstest.' }

    it('stoppar när en ny brevlåda har lagts till, den gamla är kvar och mejlen går från den nya', async () => {
      await addMailbox()
      expect(await refused(schema, CLIENT_A, id, 'prepare', NEW)).toMatchObject(wrongSender)
      expect(await reserved()).toBe(0)
    })

    it('stoppar när bara SMTP-kontot har bytts', async () => {
      const no = await refused(schema, CLIENT_A, id, 'prepare', NEW)
      expect(no).toMatchObject(wrongSender)
      expect(JSON.parse(no!.detail!)).toMatchObject({ reasonCode: 'sender_address_differs_from_evidence', status: 'under_test' })
    })

    it('en extra brevlåda som bara tar emot post ger inget omtest', async () => {
      await addMailbox()
      await send(schema, CLIENT_A, id)
      await send(schema, CLIENT_A, id, 'enter')
      expect(await statuses()).toEqual(['approved', 'approved', 'approved'])
      expect(await reserved()).toBe(2)
    })

    it.each([[null], [''], ['  ']])('saknad avsändare stoppar: %j', async (from) => {
      const no = await refused(schema, CLIENT_A, id, 'prepare', from)
      expect(no).toMatchObject({ code: 'GX168', message: 'ediel_new_business_stopped', hint: 'Mejlets avsändaradress saknas. Den måste vara den Ediel-adress som beviset gäller.' })
      expect(JSON.parse(no!.detail!)).toMatchObject({ reasonCode: 'sender_address_missing' })
    })

    it.each(['EDIEL@Plattform.test', ' ediel@plattform.test ', 'Gridex Ediel <Ediel@plattform.test>', '"Gridex, Ediel" <ediel@plattform.test>', '<ediel@plattform.test>'])('skiftläge och visningsnamn spelar ingen roll: %s', async (from) => {
      expect(await refused(schema, CLIENT_A, id, 'prepare', from)).toBeNull()
    })

    it.each(['ediel@plattform.test <ny@plattform.test>', '"ediel@plattform.test" <ny@plattform.test>', 'ny@plattform.test, Gridex <ediel@plattform.test>', 'ediel@plattform.test.annan.test', 'ediel'])('bevisets adress i visningsnamnet eller i en lista räcker inte: %s', async (from) => {
      expect(await refused(schema, CLIENT_A, id, 'prepare', from)).toMatchObject(wrongSender)
    })

    it('starten prövar avsändaren som reserverades, och nekar ett försök som inte finns', async () => {
      await send(schema, CLIENT_A, id)
      await db.exec(`create temp table forsok as select * from ${schema}.attempts`)
      await seed(db, `delete from ${schema}.attempts; update forsok set binding='{"from":"${NEW}"}'; insert into ${schema}.attempts select * from forsok; drop table forsok`)
      expect(await refused(schema, CLIENT_A, id, 'enter')).toMatchObject(wrongSender)
      attempts.set(id, uid(599))
      expect(JSON.parse((await refused(schema, CLIENT_A, id, 'enter'))!.detail!)).toMatchObject({ reasonCode: 'sender_address_missing' })
    })

    it('ett återtagande från fel adress går till handläggare, och kvittenser och 91100 släpps', async () => {
      const cancellation = await message(db, 261, CLIENT_A, { code: 'Z03', variant: 'C' })
      await seed(db, `
        update ediel_messages m set intent_id=gen_random_uuid(),customer_id=o.customer_id,metering_point_id=o.metering_point_id,
          switch_request_id=o.switch_request_id,site_id=o.site_id,original_message_id=o.id,
          immutable_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'),immutable_rendered_at=clock_timestamp()
          from ediel_messages o where m.id='${cancellation}' and o.id='${id}' and o.company_id=m.company_id;
        insert into gridex_switch_cancellations.origins(id,company_id,switch_id,original_message_id,original_hash,intent_id,
          outbound_request_id,actor_user_id,message_id,payload_hash,basis,intent_binding)
          select gen_random_uuid(),m.company_id,m.switch_request_id,o.id,o.immutable_payload_hash,m.intent_id,
            gen_random_uuid(),'${REGISTRAR}',m.id,m.immutable_payload_hash,'{}','{}'
          from ediel_messages m join ediel_messages o on o.id::text=m.original_message_id and o.company_id=m.company_id where m.id='${cancellation}';`)
      expect(await refused(schema, CLIENT_A, cancellation, 'prepare', NEW)).toMatchObject({ code: 'GX168', message: 'ediel_new_business_handler_required', hint: wrongSender.hint })
      // Pröva 91100 som ett eget första meddelande, utan att återanvända beslutet ovan.
      await db.exec('rollback to savepoint ordinarie')
      for (const [n, input] of [{ family: 'CONTRL', code: 'CONTRL' }, { family: 'APERAK', code: 'APERAK' }, { family: 'UTILTS_ERR', code: 'UTILTS-ERR' }, { code: 'Z03', variant: 'L', receiver: '91100' }].entries()) {
        const other = input.code === 'Z03' ? await permittedZ03(262 + n, CLIENT_A, input.receiver) : await message(db, 262 + n, CLIENT_A, input)
        for (const from of [NEW, null]) expect(await refused(schema, CLIENT_A, other, 'prepare', from), input.code).toBeNull()
        expect(await refused(schema, CLIENT_A, other, 'enter'), input.code).toBeNull()
      }
    })

    it('spärren av: fel eller saknad avsändare stoppar inget', async () => {
      await setGate(db, false)
      for (const from of [NEW, null]) expect(await refused(schema, CLIENT_A, id, 'prepare', from)).toBeNull()
    })

    it('ett äldre skäl syns före avsändaren', async () => {
      await db.query(`update ediel_mailboxes set email_address='${NEW}' where id='${uid(41)}'`)
      expect((await refused(schema, CLIENT_A, id, 'prepare', NEW))?.hint).toBe('Ediel-adressen har ändrats. Nytt aktörstest krävs.')
    })
  })

  it('frågan utan avsändare, som före utskick, säger inget om den', async () => {
    await approveFully(db, [CLIENT_A])
    expect(await decideMessage(db, CLIENT_A, await message(db, 270, CLIENT_A, { code: 'Z03', variant: 'L' }))).toMatchObject({ status: 'approved', outcome: 'tillåt' })
  })

  it('stoppar en fil med Z18 och släpper den när bolaget är godkänt', async () => {
    await setGate(db, true, ALL)
    const id = await message(db, 240, GRIDEX, { code: 'Z18', variant: 'V' })
    expect(await refusal(db, () => send(SCHEMAS[0], GRIDEX, id))).toMatchObject({ code: 'GX168', message: 'ediel_new_business_stopped' })
    await approveFully(db, [GRIDEX])
    await send(SCHEMAS[0], GRIDEX, id)
    expect(await reserved()).toBe(1)
  })

  it('kvittenser läser inte filen och låser inte registret', async () => {
    await approveFully(db, [GRIDEX])
    await setGate(db, true, ALL)
    const locked = async () => (await rows<{ locked: boolean }>(`select xmax::text<>'0' locked from ediel_agt_readiness where company_id='${GRIDEX}'`))[0].locked
    // En ny kopia av raden har inga lås kvar från förberedelsen.
    await seed(db, 'create temp table rad as select * from ediel_agt_readiness; delete from ediel_agt_readiness; insert into ediel_agt_readiness select * from rad; drop table rad')
    expect(await locked()).toBe(false)
    const [ack, business] = [await message(db, 230, GRIDEX, { family: 'APERAK', code: 'APERAK' }), await permittedZ03(231, GRIDEX)]
    await db.exec(`savepoint fil; create or replace function gridex_utilts_binding.wire_tokens_v1(p_raw text) returns jsonb language plpgsql as $$ begin raise exception 'filen lästes'; end $$`)
    await send(SCHEMAS[0], GRIDEX, ack)
    expect((await refusal(db, () => send(SCHEMAS[0], GRIDEX, business)))?.message).toBe('filen lästes')
    await db.exec('rollback to savepoint fil')
    await send(SCHEMAS[0], GRIDEX, ack)
    expect(await locked()).toBe(false)
    await send(SCHEMAS[0], GRIDEX, business)
    expect(await locked()).toBe(true)
  })

  it('skiljer handlägg från stoppa och släpper kvittenser och testsystemet', async () => {
    await setGate(db, true, ALL)
    expect((await refusal(db, async () => send(SCHEMAS[1], GRIDEX, await message(db, 210, GRIDEX, { code: 'Z08', variant: 'H' }))))?.message).toBe('ediel_new_business_handler_required')
    for (const [n, input] of [{ family: 'CONTRL', code: 'CONTRL' }, { family: 'APERAK', code: 'APERAK' }, { family: 'UTILTS_ERR', code: 'UTILTS-ERR' }, { code: 'Z03', variant: 'L', receiver: '91100' }].entries()) {
      const id = input.code === 'Z03' ? await permittedZ03(220 + n, GRIDEX, input.receiver) : await message(db, 220 + n, GRIDEX, input)
      expect(await refusal(db, () => send(SCHEMAS[0], GRIDEX, id)), input.code).toBeNull()
    }
  })
})

describe('driftsättning: spärren slås på av en administratör som ser vilka som stoppas', () => {
  it('är av från början', async () => {
    expect(await rows('select enforcement_enabled from ediel_new_business_gate_settings')).toEqual([{ enforcement_enabled: false }])
  })

  it('nekar påslag tills varje bolag som stoppas är bekräftat, och loggar', async () => {
    await approveFully(db, [GRIDEX])
    const refused = await refusal(db, () => setGate(db, true, [CLIENT_A]))
    expect(refused?.message).toBe('ediel_new_business_gate_unacknowledged_companies')
    expect(JSON.parse(refused!.detail!)).toEqual([CLIENT_B])
    expect((await setGate(db, true, [CLIENT_A, CLIENT_B])).stopped.map((row) => row.companyId)).toEqual([CLIENT_A, CLIENT_B])
    expect(await decide(db, CLIENT_A)).toMatchObject({ enforced: true, proceed: false })
    expect(await decide(db, GRIDEX)).toMatchObject({ enforced: true, proceed: true })
    // Av går alltid, och det loggas också.
    await setGate(db, false)
    expect(await rows(`select action, actor_user_id from audit_logs where entity_type='ediel_new_business_gate_settings' and action like '%gate%' order by created_at, action desc`))
      .toEqual([{ action: 'ediel_new_business_gate_enabled', actor_user_id: PLATFORM_ADMIN }, { action: 'ediel_new_business_gate_disabled', actor_user_id: PLATFORM_ADMIN }])
  })

  it('nekar andra än plattformsadministratörer, och tjänsterollen kan inte skriva direkt', async () => {
    expect((await refusal(db, () => setGate(db, true, ALL, OUTSIDER)))?.code).toBe('42501')
    expect((await refusal(db, () => db.query('select ediel_new_business_overview_v1($1)', [OUTSIDER])))?.code).toBe('42501')
    for (const [role, sql] of [['service_role', 'update ediel_new_business_gate_settings set enforcement_enabled=true'], ['authenticated', 'select * from ediel_new_business_gate_settings'],
      ['authenticated', `select company_new_business_decision_v1('${GRIDEX}','supplier','contract_sign')`], ['anon', `select ediel_new_business_message_decision_v1('${GRIDEX}','${uid(1)}')`],
      ['service_role', `select gridex_ediel_readiness.reconcile_portal_identity_v1(null,true)`]]) {
      expect((await refusal(db, async () => { await db.exec(`set local role ${role}`); await db.exec(sql) }))?.code, sql).toBe('42501')
    }
  })

  it('översikten visar varje bolag och vad som saknas', async () => {
    await approveFully(db, [GRIDEX])
    const [{ value }] = await rows<{ value: { settings: { enforcementEnabled: boolean }; companies: Array<{ companyId: string; families: Array<{ decision: { outcome: string; missing: string[] }; registeredByName: string | null }> }> } }>(
      `select ediel_new_business_overview_v1('${PLATFORM_ADMIN}') value`)
    expect(value.settings.enforcementEnabled).toBe(false)
    expect(value.companies.map((row) => [row.companyId, row.families.map((family) => family.decision.outcome)])).toEqual([[CLIENT_A, ['stoppa', 'stoppa']], [CLIENT_B, ['stoppa', 'stoppa']], [GRIDEX, ['tillåt', 'stoppa']]])
    expect(value.companies[2].families[0].registeredByName).toBe('Person ett')
  })
})
