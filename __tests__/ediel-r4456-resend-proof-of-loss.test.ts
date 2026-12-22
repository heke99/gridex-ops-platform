// r4456: NY.03, IN.14, E10, AV15
// En fil får bara sändas igen när motparten har bekräftat att den saknas. Ett mottaget svar stoppar
// alltid, och ett tidigare osäkert försök räknas även när raden står som misslyckad. Kontakten
// registreras genom sidans åtgärd och omsändningen går genom requeueEdielOutboundWithNewInterchange. Hela GEN-schemat körs i PGlite;
// bara SMTP, ägarvittnets förberedelse och radtriggrarna vid själva kopieringen är utanför provet.
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), ADMIN = id(10), OPERATOR = id(11), MESSAGE = id(20), OUTBOX = id(21), ATTEMPT = id(22), SECOND = id(24), FOREIGN = id(12)
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, scope: '' as string | null, user: '', selected: null as string | null }))
class Redirect extends Error {}
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Redirect(url) }, notFound: () => { throw new Error('notFound') },
  unstable_rethrow: (error: unknown) => { if (error instanceof Redirect) throw error } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/admin/guards', () => {
  const guard = async () => ({ userId: io.user, companyId: io.selected })
  return { requirePlatformAdminActionAccess: guard, requirePlatformAdminAccess: guard, requireAdminActionAccess: guard }
})
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: io.scope }) }))
vi.mock('@/lib/ediel/core/outboundOwnerWitness', () => ({ prepareEdielOutboundOwnerWitness: async () => ({ witnessId: '00000000-0000-4000-8000-000000000040' }) }))

import { recordWithdrawalFactAction, requeueAttemptAction } from '@/app/admin/ediel/outbox/[id]/attempt/[attemptId]/actions'
import EdielOutboxAttemptPage from '@/app/admin/ediel/outbox/[id]/attempt/[attemptId]/page'
import { requeueEdielOutboundWithNewInterchange } from '@/lib/ediel/outbox/requeueOutbound'

const PRODAT = "UNB+UNOC:3+11111:ZZ+22222:ZZ+261118:1100+OLDREF++23-DDQ-PRODAT'UNH+OLDUNH+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC1+9'UNT+3+OLDUNH'UNZ+1+OLDREF'"
const CONTRL = "UNB+UNOC:3+11111:ZZ+22222:ZZ+261118:1100+OLDREF'UNH+OLDUNH+CONTRL:2:2:UN:EDIEL2'UCI+X+22222:ZZ+11111:ZZ+7'UNT+3+OLDUNH'UNZ+1+OLDREF'"
const UTILTS = "UNB+UNOC:3+11111:ZZ+22222:ZZ+261118:1100+OLDREF++23-DDQ-UTILTS'UNH+OLDUNH+UTILTS:D:02B:UN:E5SE1B'BGM+E66+DOC1+9'IDE+24+TX1'UNT+4+OLDUNH'UNZ+1+OLDREF'"
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const replica = async (work: () => Promise<unknown>) => {
  await io.db.exec('set session_replication_role = replica')
  try { return await work() } finally { await io.db.exec('set session_replication_role = origin') }
}
const queue = () => rows<{ id: string; status: string }>('select id, status from ediel_outbox order by created_at, id')

let sequence = 0
const requeue = (companyId = COMPANY, actorUserId = OPERATOR) => replica(() => requeueEdielOutboundWithNewInterchange(
  { companyId, outboxId: OUTBOX, actorUserId, reason: 'Nätbolaget svarar inte, skickar igen' }, () => `N${String(++sequence).padStart(6, '0')}`))
const blocker = async () => (await rows<{ b: string | null }>(`select public.gridex_ediel_resend_evidence_v1('${COMPANY}','${OUTBOX}')->>'blocker' b`))[0].b
async function submit(values: Record<string, string>, action: (form: FormData) => Promise<void> = recordWithdrawalFactAction) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ kind: 'contact', outboxId: OUTBOX, attemptId: ATTEMPT, offset: '', ...values })) data.set(key, value)
  try { await action(data) } catch (error) {
    if (error instanceof Redirect) return Object.fromEntries(new URL(error.message, 'https://ops.test').searchParams)
    throw error
  }
  return null
}
// 11.45 svensk tid är 10.45 UTC, efter det osäkra försöket 10.05 UTC.
const contact = { contactedAt: '2026-11-18T11:45', channel: 'phone', counterpartyContact: 'Nätbolagets driftjour', reference: 'ärende 7',
  outcome: 'missing', confirmation: 'Filen har inte kommit in i deras system' }

type Family = 'PRODAT' | 'UTILTS' | 'CONTRL'
const CODE = { PRODAT: 'Z03', UTILTS: 'E66', CONTRL: 'CONTRL' } as const
async function seedMessage(family: Family, raw: string) {
  await io.db.exec(`set session_replication_role = replica;
    truncate ediel_outbound_requeues; delete from ediel_manual_review_items; delete from audit_logs; delete from gridex_ediel_transport.attempts; delete from gridex_outbound_dispatch.events; delete from ediel_outbox; delete from ediel_messages;
    insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,sender_ediel_id,receiver_ediel_id,canonical_rule_pack_id,rule_profile_version_id,rule_profile_key,rule_profile_version,rule_pack_checksum,rule_pack_snapshot)
      values ('${MESSAGE}','${COMPANY}','production','outbound','edifact','${family}','${CODE[family]}','queued','${raw.replaceAll("'", "''")}','11111','22222','${id(25)}','${id(23)}','z03','1','sum','{}');
    insert into ediel_outbox(id,company_id,ediel_message_id,environment,status,lock_key,message_family,message_code,current_send_attempt_id,updated_at)
      values ('${OUTBOX}','${COMPANY}','${MESSAGE}','production','sending','k','${family}','${CODE[family]}','${ATTEMPT}','2026-11-18T10:04:00Z');
    set session_replication_role = origin;`)
}
/** Den riktiga triggern öppnar bevakningen när försöket blir osäkert. */
const uncertain = (attempt = ATTEMPT, at = '2026-11-18T10:05:00Z') => io.db.exec(`alter table ediel_outbox disable trigger user; alter table ediel_outbox enable trigger gridex_open_ediel_withdrawal_watch;
  update ediel_outbox set status='sending' where id='${OUTBOX}';
  update ediel_outbox set status='delivery_uncertain', current_send_attempt_id='${attempt}', updated_at='${at}' where id='${OUTBOX}'; alter table ediel_outbox enable trigger user`)
/** En rad som står som säkert misslyckad eller blockerad. */
const failed = (status = 'failed', attemptId = ATTEMPT) => replica(() => io.db.exec(`update ediel_outbox set status='${status}', current_send_attempt_id='${attemptId}' where id='${OUTBOX}'`))
/** Ett försök i transportjournalen, startat 10.05 och observerat 10.06 UTC. */
const attempt = (n: number, { company = COMPANY, classification = null, entered = '2026-11-18T10:05:00Z', observed = '2026-11-18T10:06:00Z' }:
  { company?: string; classification?: string | null; entered?: string | null; observed?: string | null }) => replica(() => io.db.query(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,classification)
    values ($1,$2,$3,'production',$4,'{"kind":"direct"}','{}',$5,$6,$7)`, [id(n), MESSAGE, company, OPERATOR, entered, observed, classification]))
/** Samma sak i journalen för den särskilda sändvägen. */
const specialLane = (n: number, classification: string | null) => replica(() => io.db.exec(`insert into gridex_outbound_dispatch.events(message_id,attempt_id,company_id,environment,kind,facts,observed_at)
  select '${MESSAGE}','${id(n)}','${COMPANY}','production',k,f::jsonb,'2026-11-18T10:06:00Z' from (values ('provider_call_entered','{}')${classification ? `,('provider_result','{"classification":"${classification}"}')` : ''}) v(k,f)`))

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await applyForwardMigration(io.db, '20261230100000_ediel_resend_requires_proof_of_loss')
  // Granskningsloggens egen trigger ska gälla även när kopieringens radtriggrar är avstängda.
  await io.db.exec('alter table audit_logs enable always trigger audit_logs_normalize_context_v1')
  await io.db.exec(`set session_replication_role = replica;
    insert into auth.users(id,email,email_confirmed_at) values ('${ADMIN}','admin@example.test',now()),('${OPERATOR}','drift@example.test',now()),('${FOREIGN}','b@example.test',now());
    insert into user_profiles(id,email,user_status) values ('${ADMIN}','admin@example.test','active'),('${OPERATOR}','drift@example.test','active'),('${FOREIGN}','b@example.test','active');
    insert into admin_users(user_id,role,is_active) values ('${ADMIN}','super_admin',true);
    insert into companies(id,name) values ('${COMPANY}','A'),('${OTHER}','B');
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values ('${COMPANY}','${OPERATOR}','active',true,now(),'company_admin'),('${OTHER}','${OPERATOR}','active',true,now(),'company_admin'),('${OTHER}','${FOREIGN}','active',true,now(),'company_admin');
    insert into permissions(id,key,name) values ('${id(60)}','communication.send','Skicka');
    insert into roles(id,key,name) values ('${id(61)}','company_admin','Bolagsadministratör');
    insert into role_permissions(role_id,role_key,permission_id,permission_key) values ('${id(61)}','company_admin','${id(60)}','communication.send');
    insert into user_roles(user_id,company_id,role_id,role,status,is_active) select '${OPERATOR}', c, '${id(61)}', 'company_admin', 'active', true from unnest(array['${COMPANY}','${OTHER}']::uuid[]) c;
    insert into user_roles(user_id,company_id,role_id,role,status,is_active) values ('${FOREIGN}','${OTHER}','${id(61)}','company_admin','active',true);
    set session_replication_role = origin`)
}, 240_000)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-18T11:00:00Z') })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.scope = COMPANY; io.selected = COMPANY; io.user = ADMIN
  await seedMessage('PRODAT', PRODAT)
}, 30_000)
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('NY.03: omsändning efter osäker leverans', () => {
  it('en fri motivering räcker inte; kontakten prövas i databasen och ingenting köas', async () => {
    await uncertain()
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_required')
    expect(await queue()).toEqual([{ id: OUTBOX, status: 'delivery_uncertain' }])
    expect(await rows('select id from ediel_outbound_requeues')).toEqual([])
  }, 30_000)

  it('när motparten saknar filen köas den om och journalen bär vem, när, hur, med vem och vad', async () => {
    await uncertain()
    expect(await submit(contact)).toEqual({ status: 'ok', message: 'saved' })
    const result = await requeue() as { messageId: string; outboxId: string }
    expect(await queue()).toEqual(expect.arrayContaining([{ id: OUTBOX, status: 'delivery_uncertain' }, { id: result.outboxId, status: 'queued' }]))
    expect(await rows('select original_status, actor_user_id, counterparty_contact from ediel_outbound_requeues')).toEqual([{
      original_status: 'delivery_uncertain', actor_user_id: OPERATOR,
      counterparty_contact: { contactedAt: '2026-11-18T10:45:00.000Z', channel: 'phone', counterpartyContact: 'Nätbolagets driftjour', reference: 'ärende 7',
        outcome: 'missing', confirmation: 'Filen har inte kommit in i deras system', recordedBy: ADMIN, recordedAt: expect.any(String) } }])
    expect(await rows(`select actor_user_id, new_values->>'channel' channel from audit_logs where action='ediel_withdrawal_contact_recorded'`)).toEqual([{ actor_user_id: ADMIN, channel: 'phone' }])
  }, 30_000)

  it.each(['PRODAT', 'UTILTS'] as const)('%s: bara beskedet att filen saknas räcker; ett medgivande eller en mottagen fil gör det inte', async family => {
    await seedMessage(family, family === 'PRODAT' ? PRODAT : UTILTS)
    await uncertain()
    await submit({ ...contact, outcome: 'unknown', confirmation: 'De vet inte, men ber oss sända filen på nytt' })
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_not_sufficient')
    await submit({ ...contact, outcome: 'received', reportedReceivedAt: '2026-11-18T11:06', confirmation: 'Filen är inläst' })
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_not_sufficient')
    expect(await queue()).toHaveLength(1)
    await submit(contact)
    await expect(requeue()).resolves.toMatchObject({ messageId: expect.any(String) })
  }, 30_000)

  it.each([
    ['positiv CONTRL', `contrl_status='accepted'`], ['mottagen CONTRL', `contrl_status='received'`], ['negativ CONTRL', `contrl_status='rejected'`], ['underkänd CONTRL', `contrl_status='failed'`],
    ['positiv APERAK', `aperak_status='accepted'`], ['negativ APERAK', `aperak_status='rejected'`], ['underkänd APERAK', `aperak_status='failed'`], ['UTILTS-ERR', `utilts_err_status='received'`],
  ])('%s stoppar omsändningen fast motparten sa att filen saknas', async (_label, state) => {
    await uncertain()
    await submit(contact)
    await replica(() => io.db.exec(`update ediel_messages set ${state} where id='${MESSAGE}'`))
    await expect(requeue()).rejects.toThrow('ediel_requeue_acknowledged')
    expect(await queue()).toHaveLength(1)
  }, 30_000)

  it.each([`related_message_id`, `original_message_id`])('ett inkommande svar som pekar på originalet (%s) stoppar, men bara i samma bolag och miljö', async column => {
    await uncertain()
    await submit(contact)
    const reply = (n: number, company: string, environment: string, family = 'CONTRL') => replica(() => io.db.exec(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,${column})
      values ('${id(n)}','${company}','${environment}','inbound','edifact','${family}','${family}','received','${MESSAGE}')`))
    await reply(70, OTHER, 'production')
    await reply(71, COMPANY, 'test', 'APERAK')
    expect(await blocker()).toBeNull()
    await reply(72, COMPANY, 'production')
    expect(await blocker()).toBe('ediel_requeue_acknowledged')
    await expect(requeue()).rejects.toThrow('ediel_requeue_acknowledged')
  }, 30_000)

  it('ett svar stoppar även en säkert nekad sändning', async () => {
    await failed()
    await replica(() => io.db.exec(`update ediel_messages set contrl_status='accepted' where id='${MESSAGE}'`))
    await expect(requeue()).rejects.toThrow('ediel_requeue_acknowledged')
  }, 30_000)

  it('kontakten gäller bara försöken före den: ett nytt osäkert försök kräver ny kontakt', async () => {
    await uncertain()
    await submit(contact)
    await uncertain(SECOND, '2026-11-18T10:50:00Z')
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_required')
    await submit({ ...contact, attemptId: SECOND, contactedAt: '2026-11-18T11:55' })
    await expect(requeue()).resolves.toMatchObject({ messageId: expect.any(String) })
  }, 30_000)

  it('en annan sändnings kontakt och ett annat bolags operatör ger ingen rätt att köa om', async () => {
    await uncertain()
    await submit(contact)
    await replica(() => io.db.exec(`update ediel_manual_review_items set company_id='${OTHER}'`))
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_required')
    await expect(requeue(OTHER)).rejects.toThrow('ediel_requeue_outbox_not_found')
    // Även direkt i tabellen: en osäker omsändning utan kontakt kan inte journalföras.
    await expect(replica(() => io.db.exec(`insert into ediel_outbound_requeues(company_id,original_message_id,original_outbox_id,original_status,original_interchange_reference,new_message_id,new_outbox_id,new_interchange_reference,actor_user_id,reason)
      values ('${COMPANY}','${MESSAGE}','${OUTBOX}','delivery_uncertain','OLDREF','${id(50)}','${id(51)}','NEWREF','${OPERATOR}','utan kontakt')`))).rejects.toThrow(/ediel_outbound_requeues_proof_of_loss/)
  }, 30_000)

  it('en CONTRL utan återkallelsebevakning får sin kontakt i ett eget ärende', async () => {
    await seedMessage('CONTRL', CONTRL)
    await uncertain()
    expect(await rows('select id from ediel_manual_review_items')).toEqual([])
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_required')
    expect(await submit({ ...contact, channel: '' })).toEqual({ status: 'error', message: 'withdrawal_watch_facts_invalid' })
    expect(await submit({ ...contact, attemptId: id(99) })).toEqual({ status: 'error', message: 'withdrawal_watch_not_found' })
    expect(await submit(contact)).toEqual({ status: 'ok', message: 'contact_saved' })
    expect(await rows('select issue_type, status from ediel_manual_review_items')).toEqual([{ issue_type: 'ediel_resend_contact', status: 'in_review' }])
    await expect(requeue()).resolves.toMatchObject({ messageId: expect.any(String) })
  }, 30_000)

  it('säkert nekade försök kräver ingen kontakt', async () => {
    for (const [n, classification] of ['explicit_negative', 'all_rejected', 'pre_connect_negative'].entries()) await attempt(80 + n, { classification })
    await specialLane(90, 'all_rejected')
    // Förberett men aldrig startat: filen har inte lämnat oss.
    await attempt(84, { entered: null, observed: null })
    await failed()
    await expect(requeue()).resolves.toMatchObject({ messageId: expect.any(String) })
    expect(await rows('select original_status, counterparty_contact from ediel_outbound_requeues')).toEqual([{ original_status: 'failed', counterparty_contact: null }])
  }, 30_000)

  it.each([
    ['okänt utfall', 'failed', () => attempt(80, { classification: 'unknown' })],
    ['mottagen av transporten', 'blocked', () => attempt(80, { classification: 'accepted' })],
    ['delvis mottagen', 'failed', () => attempt(80, { classification: 'partial' })],
    ['startat utan sparat utfall', 'failed', () => attempt(80, { observed: null })],
    ['särskild sändväg, osäkert', 'failed', () => specialLane(80, 'uncertain')],
    ['särskild sändväg, utan sparat utfall', 'blocked', () => specialLane(80, null)],
  ])('raden är %s: ett tidigare osäkert försök kräver samma bevis', async (_label, status, seedAttempt) => {
    await seedAttempt()
    await attempt(81, { classification: 'explicit_negative', entered: '2026-11-18T10:20:00Z', observed: '2026-11-18T10:21:00Z' })
    await failed(status)
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_required')
    expect(await queue()).toHaveLength(1)

    // Försökssidan öppnas för raden, visar skälet och tar emot kontakten.
    io.user = OPERATOR
    const html = renderToStaticMarkup(await EdielOutboxAttemptPage({ params: Promise.resolve({ id: OUTBOX, attemptId: ATTEMPT }), searchParams: Promise.resolve({}) }))
    expect(html).toContain('Registrera först en kontakt med motparten')
    io.user = ADMIN
    expect(await submit({ ...contact, contactedAt: '2026-11-18T10:59' })).toEqual({ status: 'error', message: 'withdrawal_watch_contact_before_attempt' })
    expect(await submit({ ...contact, outcome: 'unknown' })).toEqual({ status: 'ok', message: 'contact_saved' })
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_not_sufficient')
    expect(await submit(contact)).toEqual({ status: 'ok', message: 'contact_saved' })
    await expect(requeue()).resolves.toMatchObject({ messageId: expect.any(String) })
    expect(await rows(`select original_status, counterparty_contact->>'outcome' outcome from ediel_outbound_requeues`)).toEqual([{ original_status: status, outcome: 'missing' }])
  }, 30_000)

  it('en bevakning av ett tidigare försök räcker inte utan kontakt när raden senare misslyckades', async () => {
    await uncertain()
    await failed('failed', SECOND)
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_required')
    expect(await submit({ ...contact, attemptId: SECOND })).toEqual({ status: 'ok', message: 'contact_saved' })
    await expect(requeue()).resolves.toMatchObject({ messageId: expect.any(String) })
  }, 30_000)

  it('ett annat bolags osäkra försök räknas inte, och dess kontakt ger ingen rätt', async () => {
    await attempt(80, { company: OTHER, classification: 'unknown' })
    await failed()
    expect(await rows(`select public.gridex_ediel_resend_evidence_v1('${OTHER}','${OUTBOX}') e`)).toEqual([{ e: null }])
    expect(await blocker()).toBeNull()
    await attempt(81, { classification: 'unknown' })
    expect(await blocker()).toBe('ediel_requeue_contact_required')
    // Bolag B kan inte registrera en kontakt på bolag A:s rad.
    io.scope = OTHER
    expect(await submit(contact)).toEqual({ status: 'error', message: 'withdrawal_watch_not_found' })
    await expect(io.db.query(`select public.gridex_record_ediel_withdrawal_fact_v1('${OTHER}','${MESSAGE}','contact',$1::jsonb,'${ADMIN}')`,
      [JSON.stringify({ ...contact, contactedAt: '2026-11-18T10:45:00Z' })])).rejects.toThrow('withdrawal_watch_not_found')
    await expect(requeue()).rejects.toThrow('ediel_requeue_contact_required')
  }, 30_000)

  it('en person som bara är medlem i bolag B kan varken registrera kontakt eller köa om i bolag A', async () => {
    await uncertain()
    await expect(io.db.query(`select public.gridex_record_ediel_withdrawal_fact_v1('${COMPANY}','${MESSAGE}','contact',$1::jsonb,'${FOREIGN}')`,
      [JSON.stringify({ ...contact, contactedAt: '2026-11-18T10:45:00Z' })])).rejects.toThrow('withdrawal_watch_forbidden')
    await submit(contact)
    await expect(requeue(COMPANY, FOREIGN)).rejects.toThrow('ediel_requeue_actor_forbidden')
    expect(await queue()).toHaveLength(1)
  }, 30_000)

  it('bara servern läser beviset', async () => {
    expect(await rows(`select r, has_function_privilege(r, 'public.gridex_ediel_resend_evidence_v1(uuid,uuid)', 'execute') evidence,
      has_function_privilege(r, 'gridex_ediel_transport.uncertain_delivery_at_v1(uuid,uuid)', 'execute') attempts from unnest(array['anon','authenticated','service_role']) r`)).toEqual([
      { r: 'anon', evidence: false, attempts: false }, { r: 'authenticated', evidence: false, attempts: false }, { r: 'service_role', evidence: true, attempts: false }])
  })
})

describe('omsändningen på sidan för det osäkra försöket', () => {
  const page = async (query: Record<string, string> = {}) => {
    const html = renderToStaticMarkup(await EdielOutboxAttemptPage({ params: Promise.resolve({ id: OUTBOX, attemptId: ATTEMPT }), searchParams: Promise.resolve(query) }))
    const at = html.indexOf('id="omsandning"')
    return at < 0 ? null : html.slice(at)
  }
  const press = (values: Record<string, string> = {}) => replica(() => submit({ reason: 'Motparten saknar filen', ...values }, requeueAttemptAction))
  const open = async (family: 'PRODAT' | 'CONTRL' = 'PRODAT') => {
    if (family === 'CONTRL') await seedMessage('CONTRL', CONTRL)
    await uncertain()
    io.user = OPERATOR
  }

  it.each(['PRODAT', 'CONTRL'] as const)('%s: inaktiv med skäl utan kontakt, aktiv med kontakt, och knappen köar om en gång', async family => {
    await open(family)
    const before = await page()
    expect(before).toContain('<fieldset disabled=""')
    expect(before).toContain('Registrera först en kontakt med motparten')
    // Även om formuläret skickas ändå nekar databasen, och svaret visas i klartext.
    const refused = await press() as Record<string, string>
    expect(refused).toEqual({ status: 'error', message: 'ediel_requeue_contact_required' })
    expect(await page(refused)).toContain('role="alert"')
    expect(await queue()).toHaveLength(1)

    io.user = ADMIN; await submit(contact); io.user = OPERATOR
    const ready = await page()
    expect(ready).not.toContain('<fieldset disabled')
    expect(ready).toContain('Motparten har bekräftat att meddelandet saknas')
    const done = await press() as Record<string, string>
    expect(done).toEqual({ status: 'ok', message: 'requeued' })
    expect((await queue()).map(row => row.status).sort()).toEqual(['delivery_uncertain', 'queued'])
    expect(await rows('select reason, actor_user_id from ediel_outbound_requeues')).toEqual([{ reason: 'Motparten saknar filen', actor_user_id: OPERATOR }])

    const after = await page(done)
    expect(after).toContain('Meddelandet är köat om som ett nytt meddelande')
    expect(after).toContain('<fieldset disabled=""')
    expect(after).toContain('Meddelandet är redan köat om')
    expect(await press()).toEqual({ status: 'error', message: 'ediel_requeue_already_superseded' })
    expect(await queue()).toHaveLength(2)
  }, 60_000)

  it.each([
    ['mottaget meddelande', { outcome: 'received', reportedReceivedAt: '2026-11-18T11:06' }, 'Motparten har tagit emot meddelandet. Det ska inte sändas om.'],
    ['okänt besked', { outcome: 'unknown', confirmation: 'De ber oss sända filen på nytt' }, 'Motparten har inte bekräftat att meddelandet saknas.'],
  ])('%s: knappen är inaktiv och databasen nekar', async (_label, over, reason) => {
    await open()
    io.user = ADMIN; await submit({ ...contact, ...over }); io.user = OPERATOR
    const html = await page()
    expect(html).toContain('<fieldset disabled=""')
    expect(html).toContain(reason)
    expect(await press()).toEqual({ status: 'error', message: 'ediel_requeue_contact_not_sufficient' })
    expect(await page({ status: 'error', message: 'ediel_requeue_contact_not_sufficient' })).toContain('Den registrerade kontakten räcker inte.')
  }, 60_000)

  it('ett svar från motparten gör knappen inaktiv, och databasen nekar', async () => {
    await open()
    io.user = ADMIN; await submit(contact); io.user = OPERATOR
    await replica(() => io.db.exec(`update ediel_messages set contrl_status='rejected' where id='${MESSAGE}'`))
    const html = await page()
    expect(html).toContain('<fieldset disabled=""')
    expect(html).toContain('Är svaret negativt ska ett rättat meddelande skapas.')
    expect(await press()).toEqual({ status: 'error', message: 'ediel_requeue_acknowledged' })
    expect(await queue()).toHaveLength(1)
  }, 60_000)

  it('ett nytt osäkert försök kräver en ny kontakt på sidan', async () => {
    await open()
    io.user = ADMIN; await submit(contact); io.user = OPERATOR
    await uncertain(SECOND, '2026-11-18T10:50:00Z')
    const html = renderToStaticMarkup(await EdielOutboxAttemptPage({ params: Promise.resolve({ id: OUTBOX, attemptId: SECOND }), searchParams: Promise.resolve({}) }))
    expect(html).toContain('Registrera först en kontakt med motparten')
    expect(html).toContain('<fieldset disabled=""')
    expect(await press()).toEqual({ status: 'error', message: 'ediel_requeue_contact_required' })
  }, 60_000)

  it('syns inte för en person utan rätt att sända i bolaget, och servern nekar i klartext', async () => {
    await open()
    io.user = ADMIN; await submit(contact)
    // Plattformsadministratören är inte medlem i bolaget.
    expect(await page()).toBeNull()
    expect(await press()).toEqual({ status: 'error', message: 'ediel_requeue_actor_forbidden' })
    expect(await page({ status: 'error', message: 'ediel_requeue_actor_forbidden' })).toMatch(/Du saknar behörighet att sända Ediel-meddelanden i bolaget\.(?![\s\S]*<fieldset)/)
    io.user = OPERATOR
    await replica(() => io.db.exec('update user_roles set is_active = false'))
    try { expect(await page()).toBeNull() } finally { await replica(() => io.db.exec('update user_roles set is_active = true')) }
    // Ett annat valt bolag än sändningens.
    io.selected = OTHER
    expect(await page()).toBeNull()
    expect(await press()).toEqual({ status: 'error', message: 'ediel_requeue_wrong_company' })
    expect(await queue()).toHaveLength(1)
  }, 60_000)

  it('ett oväntat fel visas som obekräftat, inte som lyckat', async () => {
    await open()
    io.user = ADMIN; await submit(contact); io.user = OPERATOR
    await replica(() => io.db.exec(`update ediel_messages set raw_payload = 'trasig' where id='${MESSAGE}'`))
    const answer = await press() as Record<string, string>
    expect(answer).toEqual({ status: 'error', message: 'ediel_requeue_failed' })
    expect(await page(answer)).toContain('Kontrollera utkorgen innan du försöker igen.')
  }, 60_000)
})
