// Mejl till nätägare utan personuppgifter, på hela schemat: begäran köas av den vanliga vägen, den riktiga utkorgen
// skickar, nätägaren öppnar länken med en kod och hämtar fullmakten. Bara leverantören och filarkivet är utbytta.
// masterplan: egen ägarregel (personnummer får inte gå i oskyddat mejl)
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyPendingMigrations } from './helpers/companyIsolationDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

type Mail = { to: string; subject: string; html: string; text: string; attachments: unknown[]; idempotencyKey?: string }
const PDF = Buffer.from('%PDF-1.4 provfullmakt')
const io = vi.hoisted(() => {
  process.env.GRIDEX_MANUAL_OPS_ENVIRONMENT = 'production'
  process.env.VERCEL_ENV = 'production'
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.prov.test'
  process.env.SIGNATURE_EVIDENCE_SECRET = 'prov-hemlighet'
  process.env.MANUAL_GRID_OWNER_SAFE_RECIPIENT = ''
  return { db: null as unknown as PGlite, sent: [] as unknown[], lost: false }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: async (mail: unknown) => {
  io.sent.push(mail); if (io.lost) throw new Error('svaret kom inte fram'); return { providerMessageId: `prov-${io.sent.length}` } } }) }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true, reason_code: 'ok', company_status: 'active' }) }))
vi.mock('@/lib/customers/poaDocuments', async original => ({ ...await original<object>(),
  ensurePoaPdfArchive: async (scope: { companyId: string; customerId: string; powerOfAttorneyId: string }) => ({ pdf: PDF,
    path: `companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/fullmakt-${sha(PDF)}.pdf` }), readStoredPoaPdf: async () => PDF }))

import { requestMissingFacilityInformation } from '@/lib/customer-operations/requestMissingFacilityInformationCore'
import { queueManualSupplierInformationRequest } from '@/lib/customer-operations/manualSupplierInformationRequest'
import { readPowerOfAttorneyForSend } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { openCase, readCasePoa, readOpenCase, requestCaseCode, sendNewGridOwnerLink } from '@/lib/grid-owners/secureCase'

const id = (n: number) => `e7770000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), CUSTOMER = id(3), SITE = id(4), GRID = id(5), POA = id(6), ACTOR = id(8), OWNER_A = id(11), STAFF_A = id(12), OWNER_B = id(13)
const NUMBER = '19900101-1234', NAME = 'Testa Exempelkund', IP = 'a'.repeat(64)
const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
const rows = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const sent = () => io.sent as Mail[]
const queue = () => requestMissingFacilityInformation({ companyId: A, customerId: CUSTOMER, siteId: SITE, actorUserId: null })
const secret = (mail = sent().at(-1)!) => /\/sakert-arende#([A-Za-z0-9_-]{43})/.exec(mail.text)![1]
const code = (mail = sent().at(-1)!) => /är (\d{6})\./.exec(mail.text)![1]
const outbox = () => rows<{ id: string; status: string; last_error_code: string | null; request_id: string }>('select * from manual_email_outbox order by created_at')
const events = async () => (await rows<{ event: string; reason: string | null }>('select event,reason from gridex_grid_owner_links.events order by id')).map(row => [row.event, row.reason].filter(Boolean).join(':'))
const staff = async (user: string, name: string, company: string, request: string) => {
  await io.db.exec('begin')
  try {
    await io.db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: user, role: 'authenticated', session_id: user, aal: 'aal2' })])
    await io.db.exec('set local role authenticated')
    const [{ v }] = await rows<{ v: unknown }>(`select public.${name}($1,$2) v`, [company, request])
    await io.db.exec('commit')
    return v
  } catch (error) { await io.db.exec('rollback'); throw error }
}
async function sendFirst() {
  expect(await queue()).toMatchObject({ status: 'manual_email_queued' })
  expect(await processManualEmailOutbox()).toMatchObject({ sent: 1, errors: [] })
  return secret()
}
/** Så långt att koden är skickad. */
async function askCode(token: string) { await requestCaseCode(token, IP); return code() }
const refused = (reason: string) => ({ code: reason })

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await applyPendingMigrations(io.db)
  await seed(`insert into auth.users(id,email,email_confirmed_at) select u,u||'@person.test',now() from unnest(array['${OWNER_A}','${STAFF_A}','${OWNER_B}']::uuid[]) u;
    insert into user_profiles(id,email,full_name,user_status) select id,email,'Person','active' from auth.users where id::text like 'e777%' on conflict (id) do update set user_status='active';
    insert into auth.sessions(id,user_id) select id,id from auth.users where id::text like 'e777%';
    insert into companies(id,name,legal_name,org_number,status,is_active,operating_environment) values('${A}','Bolag A','Bolag A AB','559999-9984','active',true,'production'),('${B}','Bolag B','Bolag B AB','559999-9976','active',true,'production');
    insert into platform_outbound_state(id,globally_frozen) values(true,false) on conflict (id) do update set globally_frozen=false;
    insert into company_memberships(company_id,user_id,membership_role,role_key,status,is_active,accepted_at) values('${A}','${OWNER_A}','owner','company_admin','active',true,now()),
      ('${A}','${STAFF_A}','viewer','viewer','active',true,now()),('${B}','${OWNER_B}','owner','company_admin','active',true,now());
    insert into roles(id,key,name) values('${id(30)}','company_admin','Bolagsadministratör') on conflict do nothing;
    insert into permissions(key,name,is_active) values('communication.write','Skicka mejl',true) on conflict (key) do nothing;
    insert into role_permissions(role_id,role_key,permission_id,permission_key) select r.id,r.key,p.id,p.key from permissions p,roles r where r.key='company_admin' and p.key='communication.write' on conflict do nothing;
    insert into user_roles(user_id,role_id,company_id,status,is_active) select u.id,r.id,u.company,'active',true from roles r,(values('${OWNER_A}'::uuid,'${A}'::uuid),('${OWNER_B}'::uuid,'${B}'::uuid)) u(id,company) where r.key='company_admin';
    insert into customers(id,company_id,status,full_name,customer_number,personal_number) values('${CUSTOMER}','${A}','active','${NAME}','K1','${NUMBER}');
    insert into platform_market_actors(id,name,status,match_status,verified_at) values('${ACTOR}','Exempelnät','active','verified',now());
    insert into platform_actor_roles(actor_id,actor_role) values('${ACTOR}','grid_owner');
    insert into grid_owners(id,name,owner_code,verified_for_customer_flow,verification_status,technical_owner_only,is_active,platform_market_actor_id) values('${GRID}','Exempelnät','EXN',true,'verified',false,true,'${ACTOR}');
    insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values('${A}','email_outbound',true,'ready');
    insert into manual_communication_mailboxes(company_id,mailbox_name,mailbox_type,environment,from_email,reply_to_email,is_active,is_verified) values(null,'Gemensam','general_manual_operations','production','gemensam@plattform.test','svar@plattform.test',true,true);
    insert into grid_owner_contact_channels(grid_owner_id,channel_type,email,is_enabled,is_verified,verified_at,source) values('${GRID}','facility_information_request','svar@nat.test',true,true,now(),'platform_default');
    insert into customer_sites(id,company_id,customer_id,grid_owner_id,street,postal_code,city,address_hash,grid_area_code,resolution_status) values('${SITE}','${A}','${CUSTOMER}','${GRID}','Provgatan 1','111 22','Provstad','hash-1','NÄT','grid_area_master_validated');
    insert into powers_of_attorney(id,company_id,customer_id,site_id,customer_site_id,scope,status,signed_at,accepted_at,valid_from,document_path,reference,method,signer_name,signer_identity_number,metadata,fullmakt_snapshot,evidence_payload,signed_scope_snapshot)
      values('${POA}','${A}','${CUSTOMER}','${SITE}','${SITE}','supplier_switch','signed','2026-09-01T10:00Z','2026-09-01T10:00Z','2026-09-01','companies/${A}/customers/${CUSTOMER}/powers-of-attorney/${POA}/fullmakt-${sha(PDF)}.pdf','FM-1','signed_pdf','${NAME}','${NUMBER}',
        '{"document_archive":{"sha256":"${sha(PDF)}"},"poa_verification_reference":"V-1"}','{}','{}','["supplier_switch","facility_information_lookup"]')`)
}, 300_000)
afterAll(() => io.db?.close())
beforeEach(async () => { io.sent.length = 0; io.lost = false; vi.spyOn(console, 'info').mockImplementation(() => undefined)
  await seed(`delete from gridex_grid_owner_links.events; delete from gridex_grid_owner_links.guesses; delete from gridex_grid_owner_links.links;
    delete from manual_email_outbox; delete from grid_owner_information_requests; delete from power_of_attorney_events;
    update powers_of_attorney set revoked_at=null; update companies set is_paused=false; update customer_sites set protected_identity=false;
    update grid_owner_contact_channels set email='svar@nat.test'`)
})
afterEach(() => { vi.restoreAllMocks() })

describe('hela vägen', () => {
  it('mejlet saknar personuppgifter och bilaga, koden öppnar ärendet en gång och allt loggas', async () => {
    const token = await sendFirst()
    const mail = sent()[0]
    expect(mail).toMatchObject({ to: 'svar@nat.test', attachments: [] })
    for (const secretValue of [NUMBER, '9001011234', NAME, 'Provgatan', 'FM-1', 'K1,']) expect(JSON.stringify(mail)).not.toContain(secretValue)
    expect(mail.text).toContain('Bolag A AB')
    expect(mail.subject).toMatch(/^\[GX-/)
    // Det hemliga finns bara i det som lämnades till e-posttjänsten.
    expect(JSON.stringify([await outbox(), await rows('select * from gridex_grid_owner_links.links'), await rows('select * from email_template_audit_events').catch(() => [])])).not.toContain(token)

    const answer = await askCode(token)
    expect(sent()[1]).toMatchObject({ to: 'svar@nat.test', attachments: [] })
    expect(JSON.stringify(sent()[1])).not.toContain(NUMBER)
    expect(JSON.stringify(await outbox())).not.toContain(answer)
    expect(await rows('select status from grid_owner_information_requests')).toEqual([{ status: 'waiting_manual_response' }])

    const { session, details } = await openCase(token, answer, IP)
    expect(details).toMatchObject({ name: NAME, identity: NUMBER, customerNumber: 'K1', address: 'Provgatan 1, 111 22 Provstad', company: 'Bolag A AB', supplier: false, recipient: 'Exempelnät' })
    expect((await readCasePoa(details.link, session, IP)).pdf.equals(PDF)).toBe(true)
    expect(await readOpenCase(details.link, session, IP)).toEqual(details)
    await expect(readOpenCase(id(99), session, IP)).rejects.toMatchObject(refused('unknown'))
    await expect(requestCaseCode(token, IP)).rejects.toMatchObject(refused('used'))
    await expect(openCase(token, answer, IP)).rejects.toMatchObject(refused('used'))
    expect(await events()).toEqual(['issued', 'code_sent', 'opened', 'document_opened', 'opened', 'opened', 'refused:used', 'refused:used'])
    expect(JSON.stringify(await rows('select * from gridex_grid_owner_links.events'))).not.toMatch(/nat\.test|1990|Testa/)
  })
  it('ett nytt försök efter oklart svar har samma innehåll och samma nyckel', async () => {
    io.lost = true
    await queue(); await processManualEmailOutbox()
    expect((await outbox())[0].status).toBe('delivery_uncertain')
    io.lost = false
    await io.db.exec(`update manual_email_outbox set status='queued',next_attempt_at=now()`)
    await processManualEmailOutbox()
    expect(sent()).toHaveLength(2)
    expect(sent()[1].text).toBe(sent()[0].text)
  })
  it('en ny länk från handläggaren ersätter den gamla', async () => {
    const old = await sendFirst()
    const request = (await outbox())[0].request_id
    expect(await sendNewGridOwnerLink({ companyId: B, requestId: request })).toBe('not_sent')
    expect(await sendNewGridOwnerLink({ companyId: A, requestId: request })).toBe('queued')
    expect(await processManualEmailOutbox()).toMatchObject({ sent: 1, errors: [] })
    expect(secret()).not.toBe(old)
    await expect(requestCaseCode(old, IP)).rejects.toMatchObject(refused('revoked'))
    await expect(askCode(secret())).resolves.toMatch(/^\d{6}$/)
  })
  it('dubbelklick på ny länk ger ett mejl, och nästa riktiga begäran ger ett till', async () => {
    await sendFirst()
    const request = (await outbox())[0].request_id, again = () => sendNewGridOwnerLink({ companyId: A, requestId: request })
    expect(await Promise.all([again(), again()])).toEqual(['queued', 'queued'])
    expect(await again()).toBe('queued')
    expect(await outbox()).toHaveLength(2)
    expect(await processManualEmailOutbox()).toMatchObject({ sent: 1, errors: [] })
    expect(await again()).toBe('queued')
    expect(await processManualEmailOutbox()).toMatchObject({ sent: 1, errors: [] })
    expect(sent()).toHaveLength(3)
  })
  it('återkallelse stoppar även länkmejl som väntar, men inte andra mejl', async () => {
    const token = await sendFirst(), answer = await askCode(token), request = (await outbox())[0].request_id
    const revoke = () => staff(OWNER_A, 'gridex_revoke_grid_owner_link_v1', A, request)
    const status = () => staff(OWNER_A, 'gridex_grid_owner_link_status_v1', A, request)
    expect(await status()).toMatchObject({ waiting: false, revocable: true })
    expect(await revoke()).toBe(true)
    expect(await status()).toMatchObject({ waiting: false, revocable: false })
    expect(await sendNewGridOwnerLink({ companyId: A, requestId: request })).toBe('queued')
    await seed(`insert into manual_email_outbox(company_id,request_id,to_email,subject,body_html,idempotency_key,recipient_resolution) values('${A}','${request}','svar@nat.test','Svar','Hej','svar-1','{"follow_up_kind":"reply"}')`)
    expect(await status()).toMatchObject({ waiting: true, revocable: true, stop: 'revoked' })
    expect(await staff(OWNER_B, 'gridex_revoke_grid_owner_link_v1', B, request)).toBe(false)
    expect((await outbox()).map(mail => mail.status)).toEqual(['sent', 'sent', 'queued', 'queued'])
    expect(await revoke()).toBe(true)
    expect((await outbox()).map(mail => [mail.status, mail.last_error_code])).toEqual([['sent', null], ['sent', null], ['failed', 'grid_owner_link_revoked'], ['queued', null]])
    await processManualEmailOutbox()
    expect(sent().filter(mail => mail.text?.includes('/sakert-arende#'))).toHaveLength(1)
    await expect(openCase(token, answer, IP)).rejects.toMatchObject(refused('revoked'))
    expect(await rows('select status from grid_owner_information_requests')).toEqual([{ status: 'waiting_manual_response' }])
    expect(await revoke()).toBe(false)
    // En handläggare kan skicka en ny länk efteråt.
    expect(await sendNewGridOwnerLink({ companyId: A, requestId: request })).toBe('queued')
    expect((await outbox()).filter(mail => mail.status === 'queued')).not.toEqual([])
  })
  it('återkallelse av det första mejlet lämnar ärendet till handläggaren', async () => {
    await queue()
    const request = (await outbox())[0].request_id
    expect(await staff(OWNER_A, 'gridex_revoke_grid_owner_link_v1', A, request)).toBe(true)
    await processManualEmailOutbox()
    expect(sent()).toEqual([])
    expect(await rows('select status,last_error_code from grid_owner_information_requests')).toEqual([{ status: 'needs_review', last_error_code: 'grid_owner_link_revoked' }])
  })
  it('ett mejl som just ska lämnas till e-posttjänsten får ingen länk efter återkallelsen', async () => {
    await queue()
    const [{ id: mail, request_id: request }] = await outbox()
    await io.db.exec(`update manual_email_outbox set status='sending',locked_by='arbetare',locked_at=now()`)
    expect(await staff(OWNER_A, 'gridex_revoke_grid_owner_link_v1', A, request)).toBe(true)
    await expect(rows(`select public.gridex_issue_grid_owner_link_v1($1,$2,'arbetare',$3)`, [A, mail, 'a'.repeat(64)])).rejects.toThrow('grid_owner_link_claim_missing')
    expect(await rows('select 1 from gridex_grid_owner_links.links')).toEqual([])
  })
})

it('kontrollfilen för driftsättningen visar ok på alla rader', async () => {
  const found = await rows<{ villkor: string; resultat: string }>(readFileSync('quality/vaga-20270112/KONTROLL-680771.sql', 'utf8'))
  expect(found.length).toBeGreaterThan(15)
  expect(found.filter(row => row.resultat !== 'ok')).toEqual([])
})

describe('nekas', () => {
  it('gissat id, och efter tio gissningar stoppas även rätt länk från samma avsändare', async () => {
    const token = await sendFirst()
    for (let n = 0; n < 10; n += 1) await expect(requestCaseCode(`gissning-${n}`, IP)).rejects.toMatchObject(refused('unknown'))
    await expect(requestCaseCode(token, IP)).rejects.toMatchObject(refused('too_many_attempts'))
    await expect(requestCaseCode(token, 'b'.repeat(64))).resolves.toBeUndefined()
  })
  it('fel kod fem gånger drar tillbaka länken', async () => {
    const token = await sendFirst(), answer = await askCode(token), wrong = answer === '000000' ? '111111' : '000000'
    for (let n = 0; n < 4; n += 1) await expect(openCase(token, wrong, IP)).rejects.toMatchObject(refused('code_wrong'))
    await expect(openCase(token, wrong, IP)).rejects.toMatchObject(refused('revoked'))
    await expect(openCase(token, answer, IP)).rejects.toMatchObject(refused('revoked'))
  })
  it.each([
    ['utgången länk', `update gridex_grid_owner_links.links set expires_at=now()-interval '1 second'`, 'expired'],
    ['utgången kod', `update gridex_grid_owner_links.links set code_expires_at=now()-interval '1 second'`, 'code_expired'],
    ['återkallad fullmakt', `update powers_of_attorney set revoked_at=now()`, 'closed'],
    ['avslutat ärende', `update grid_owner_information_requests set status='completed'`, 'closed'],
    ['ändrad mottagare', `update grid_owner_contact_channels set email='ny@nat.test'`, 'closed'],
    ['pausat bolag', `update companies set is_paused=true where id='${A}'`, 'closed'],
    ['skyddad kund', `update customer_sites set protected_identity=true`, 'closed'],
    ['begäran flyttad till annat bolag', `update gridex_grid_owner_links.links set company_id='${B}'`, 'closed'],
  ])('%s', async (_name, change, reason) => {
    const token = await sendFirst(), answer = await askCode(token)
    await seed(change)
    await expect(openCase(token, answer, IP)).rejects.toMatchObject(refused(reason))
    expect(await rows('select 1 from gridex_grid_owner_links.links where used_at is not null')).toEqual([])
  })
  it('sessionen slutar gälla, och återkallelse stänger den direkt', async () => {
    const token = await sendFirst(), { session, details: { link } } = await openCase(token, await askCode(token), IP)
    await expect(readCasePoa(link, 'annat', IP)).rejects.toMatchObject(refused('unknown'))
    const request = (await outbox())[0].request_id
    await expect(staff(OWNER_B, 'gridex_revoke_grid_owner_link_v1', A, request)).rejects.toThrow('grid_owner_link_forbidden')
    await expect(staff(STAFF_A, 'gridex_grid_owner_link_status_v1', A, request)).rejects.toThrow('grid_owner_link_forbidden')
    expect(await staff(OWNER_B, 'gridex_revoke_grid_owner_link_v1', B, request)).toBe(false)
    expect(await staff(OWNER_A, 'gridex_grid_owner_link_status_v1', A, request)).toMatchObject({ stop: 'used', revocable: true })
    expect(await staff(OWNER_A, 'gridex_revoke_grid_owner_link_v1', A, request)).toBe(true)
    await expect(readCasePoa(link, session, IP)).rejects.toMatchObject(refused('revoked'))
  })
  it('efter 30 minuter går ärendet inte att ladda om', async () => {
    const token = await sendFirst(), { session, details: { link } } = await openCase(token, await askCode(token), IP)
    expect(await rows(`select session_expires_at-used_at='30 minutes'::interval or session_expires_at-used_at between '29 minutes' and '31 minutes' ok from gridex_grid_owner_links.links`)).toEqual([{ ok: true }])
    await seed(`update gridex_grid_owner_links.links set session_expires_at=now()-interval '1 second'`)
    await expect(readOpenCase(link, session, IP)).rejects.toMatchObject(refused('session_expired'))
  })
  it('fel bolag når inte länken via någon funktion', async () => {
    const token = await sendFirst(); await askCode(token)
    const before = await rows('select * from gridex_grid_owner_links.links')
    const [{ id: link, request_id: request, code_hash: code }] = before as Array<Record<string, string>>
    const call = async (sql: string, args: unknown[]) => { try { return (await rows<{ v: unknown }>(`select ${sql} v`, args))[0].v } catch (error) { return (error as Error).message } }
    await seed(`update gridex_grid_owner_links.links set code_sent_at=now()-interval '2 minutes'`)
    expect(await call('public.gridex_grid_owner_link_code_v1($1,$2,$3,$4)', [B, link, 'c'.repeat(64), IP])).toBe('unknown')
    expect(await call('public.gridex_open_grid_owner_link_v1($1,$2,$3,$4,$5)', [B, link, code, 'd'.repeat(64), IP])).toBe('unknown')
    expect(await call('public.gridex_issue_grid_owner_link_v1($1,$2,$3,$4)', [B, link, 'x', 'e'.repeat(64)])).toBe('grid_owner_link_claim_missing')
    expect(await staff(OWNER_B, 'gridex_grid_owner_link_status_v1', B, request)).toBeNull()
    expect(await rows('select token_hash,code_hash,used_at,revoked_at from gridex_grid_owner_links.links')).toEqual(before.map(({ token_hash, code_hash, used_at, revoked_at }) => ({ token_hash, code_hash, used_at, revoked_at })))
  })
  it('tre koder per länk och en minut mellan dem', async () => {
    const token = await sendFirst(); await askCode(token)
    await expect(requestCaseCode(token, IP)).rejects.toMatchObject(refused('wait'))
    for (let n = 0; n < 2; n += 1) { await seed(`update gridex_grid_owner_links.links set code_sent_at=now()-interval '2 minutes'`); await askCode(token) }
    await seed(`update gridex_grid_owner_links.links set code_sent_at=now()-interval '2 minutes'`)
    await expect(requestCaseCode(token, IP)).rejects.toMatchObject(refused('too_many_codes'))
  })
  it('ingen roll når tabellerna, och loggen går inte att ändra', async () => {
    await sendFirst()
    for (const role of ['anon', 'authenticated', 'service_role']) for (const table of ['links', 'events', 'guesses']) {
      expect(await rows(`select has_table_privilege($1,'gridex_grid_owner_links.'||$2,'select,insert,update,delete') ok`, [role, table])).toEqual([{ ok: false }])
    }
    expect(await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','gridex_grid_owner_links') and p.proname like '%grid_owner_link%' and has_function_privilege('anon',p.oid,'execute')`)).toEqual([])
    await expect(io.db.exec('delete from gridex_grid_owner_links.events')).rejects.toThrow('grid_owner_link_log_immutable')
  })
})

describe('nuvarande elhandlare', () => {
  const S = id(40), P = id(41), CIR = id(42), DOC = id(43), SUPPLIER = id(44), TRADER = id(45)
  const supplierRequest = () => queueManualSupplierInformationRequest({ companyId: A, customerId: CUSTOMER, siteId: S, customerInfoRequestId: CIR, actorUserId: null })
  beforeAll(async () => {
    await seed(`insert into platform_market_actors(id,name,status,match_status,verified_at) values('${TRADER}','Exempelhandel','active','verified',now());
      insert into platform_actor_roles(actor_id,actor_role,is_active) values('${TRADER}','electricity_supplier',true);
      insert into platform_actor_contacts(actor_id,contact_type,channel,email,is_verified,verified_at,valid_from) values('${TRADER}','poa','email','avtal@handel.test',true,now(),'2026-01-01');
      insert into electricity_suppliers(id,name,is_active,platform_market_actor_id) values('${SUPPLIER}','Exempelhandel',true,'${TRADER}');
      insert into customer_sites(id,company_id,customer_id,grid_owner_id,street,postal_code,city,address_hash,facility_id,current_supplier_id) values('${S}','${A}','${CUSTOMER}','${GRID}','Provgatan 2','111 22','Provstad','hash-2','735999000000000006','${SUPPLIER}');
      insert into customer_authorization_documents(id,company_id,customer_id,site_id,power_of_attorney_id,document_type,status,file_name,file_path) values('${DOC}','${A}','${CUSTOMER}','${S}','${P}','power_of_attorney','active','f.pdf','f.pdf');
      insert into authorization_scopes(company_id,customer_id,authorization_document_id,status,valid_from,covers_current_supplier_contract) values('${A}','${CUSTOMER}','${DOC}','active','2026-01-01',true);
      insert into customer_info_requests(id,company_id,customer_id,site_id,authorization_document_id,request_type,target_party_type,status,verified_payload) values('${CIR}','${A}','${CUSTOMER}','${S}','${DOC}','supplier_contract_information','current_supplier','ready_to_send','{}');
      insert into powers_of_attorney(id,company_id,customer_id,site_id,customer_site_id,document_id,scope,status,signed_at,accepted_at,valid_from,document_path,reference,method,signer_name,signer_identity_number,metadata,fullmakt_snapshot,evidence_payload,signed_scope_snapshot)
        values('${P}','${A}','${CUSTOMER}','${S}','${S}','${DOC}','supplier_switch','signed','2026-09-01T10:00Z','2026-09-01T10:00Z','2026-09-01','companies/${A}/customers/${CUSTOMER}/powers-of-attorney/${P}/fullmakt-${sha(PDF)}.pdf','FM-2','signed_pdf','${NAME}','${NUMBER}',
        '{}','{}','{"verification_reference":"V-2"}','["current_supplier_contract"]')`)
    const p = (await readPowerOfAttorneyForSend({ companyId: A, poaId: P }))!
    await seed(`update powers_of_attorney set metadata=metadata||'${JSON.stringify({ document_archive: { sha256: sha(PDF), path: p.document_path, evidence_sha256: poaMailEvidenceFingerprint(p) } })}'::jsonb where id='${P}'`)
  })
  beforeEach(async () => { await seed(`update customer_info_requests set status='ready_to_send',verified_payload='{}' where id='${CIR}'`) })

  it('mejlet saknar personuppgifter, och avtalsfrågan öppnas med samma länk och kod', async () => {
    expect(await supplierRequest()).toMatchObject({ status: 'queued' })
    expect(await processManualEmailOutbox()).toMatchObject({ sent: 1, errors: [] })
    const mail = sent()[0]
    expect(mail).toMatchObject({ to: 'avtal@handel.test', attachments: [] })
    for (const secretValue of [NUMBER, '9001011234', NAME, 'Provgatan', 'FM-2', 'V-2']) expect(JSON.stringify(mail)).not.toContain(secretValue)
    expect(mail.text).toContain('735999000000000006')
    const token = secret(), { session, details } = await openCase(token, await askCode(token), IP)
    expect(sent()[1].to).toBe('avtal@handel.test')
    expect(details).toMatchObject({ supplier: true, recipient: 'Exempelhandel', name: NAME, identity: NUMBER, asks: expect.arrayContaining(['Avtalsstatus', 'Uppsägningstid']) })
    expect((await readCasePoa(details.link, session, IP)).pdf.equals(PDF)).toBe(true)
    const request = (await outbox())[0].request_id
    expect(await sendNewGridOwnerLink({ companyId: A, requestId: request })).toBe('queued')
    expect(await processManualEmailOutbox()).toMatchObject({ sent: 1, errors: [] })
    await expect(readOpenCase(details.link, session, IP)).rejects.toMatchObject(refused('revoked'))
    await expect(askCode(secret())).resolves.toMatch(/^\d{6}$/)
  })
  it.each([
    ['bytt elhandlare', `update customer_sites set current_supplier_id=null where id='${S}'`, `update customer_sites set current_supplier_id='${SUPPLIER}' where id='${S}'`],
    ['ändrad adress', `update platform_actor_contacts set email='ny@handel.test'`, `update platform_actor_contacts set email='avtal@handel.test'`],
    ['återkallad behörighet', `update authorization_scopes set revoked_at=now()`, `update authorization_scopes set revoked_at=null`],
  ])('%s stänger länken', async (_name, change, restore) => {
    await supplierRequest(); await processManualEmailOutbox()
    const token = secret(), answer = await askCode(token)
    await seed(change)
    await expect(openCase(token, answer, IP)).rejects.toMatchObject(refused('closed'))
    await seed(restore)
  })
  it('databasen stoppar bilaga, personnummer och äldre innehåll även här', async () => {
    await supplierRequest()
    for (const change of [`attachments='[{"filename":"fullmakt.pdf"}]'`, `body_text='${NUMBER}'`, `recipient_resolution=recipient_resolution-'content_version'`]) {
      await expect(io.db.exec(`update manual_email_outbox set ${change}`)).rejects.toThrow(/grid_owner_mail_/)
    }
  })
})

describe('spärren i databasen', () => {
  const attempt = async (change: string) => { try { await io.db.exec(change); return null } catch (error) { return (error as Error).message } }
  it.each([
    ['bilaga', `attachments='[{"filename":"fullmakt.pdf"}]'`, 'grid_owner_mail_attachment_forbidden'],
    ['gammal form', `recipient_resolution=recipient_resolution-'content_version'`, 'grid_owner_mail_old_content'],
    ['personnummer', `body_text=body_text||' ${NUMBER}'`, 'grid_owner_mail_identity_forbidden'],
    ['personnummer utan sekel', `subject='900101 1234'`, 'grid_owner_mail_identity_forbidden'],
    ['personnummer i html', `body_html='<b>199001011234</b>'`, 'grid_owner_mail_identity_forbidden'],
  ])('%s', async (_name, change, error) => {
    await queue()
    expect(await attempt(`update manual_email_outbox set ${change}`)).toBe(error)
    expect(await attempt(`update manual_email_outbox set body_text=body_text||' tillägg'`)).toBeNull()
  })
  it('ett köat mejl i den gamla formen skickas inte', async () => {
    await queue()
    await seed(`update manual_email_outbox set recipient_resolution=recipient_resolution-'content_version',body_text='${NUMBER}'`)
    await processManualEmailOutbox()
    expect(sent()).toEqual([])
    expect(await outbox()).toMatchObject([{ status: 'failed' }])
    expect(await rows('select status from grid_owner_information_requests')).toEqual([{ status: 'needs_review' }])
  })
  it('anmälan om byte kan inte läggas i mejlkön', async () => {
    await queue()
    await seed(`update grid_owner_information_requests set request_type='supplier_switch_manual'`)
    expect(await attempt(`update manual_email_outbox set status='sending'`)).toBe('grid_owner_switch_mail_forbidden')
  })
})
