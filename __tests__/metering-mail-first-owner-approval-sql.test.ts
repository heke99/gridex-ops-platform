// Hela kedjan med riktig SQL: nej på begäran om mätvärden, mejl i kön, stopp av spärren för första mejlet,
// ägarens ja, utskick och påminnelse. Bara leverantören är utbytt, så inget mejl skickas på riktigt.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { addBusinessDays } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ service: null as unknown, session: null as unknown, sent: [] as Array<{ to: string; subject: string }> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => (io.service as { from: (t: string) => unknown }).from(table), rpc: (name: string, args: unknown) => (io.service as { rpc: (n: string, a: unknown) => unknown }).rpc(name, args) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => io.session }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: async (mail: { to: string; subject: string }) => { io.sent.push(mail); return { providerMessageId: `prov-${io.sent.length}` } } }) }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
import { approveFirstMail, readFirstMailView } from '@/lib/email/firstMailApproval'
import { assignFirstSendOwner } from '@/lib/email/firstSendOwner'
import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { meteringMailRpc } from '@/lib/metering/mailRequest/store'
import { runMeteringMailSweep } from '@/lib/metering/mailRequest/worker'

const id = (n: number) => `e6660000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), gridOwner = id(7), companyOwner = id(21), superadmin = id(23), membership = id(24), actor = id(29)
const HOLD = 'first_mail_owner_consent_required'
let db: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const seed = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const sweep = async () => expect((await runMeteringMailSweep()).errors).toEqual([])
const mails = () => rows<{ id: string; status: string; blocked_reason: string | null; customer_id: string }>(`select o.id, o.status, o.blocked_reason, r.customer_id from public.manual_email_outbox o join public.grid_owner_information_requests r on r.id = o.request_id order by o.created_at, o.id`)
const cases = () => rows<{ status: string; action_code: string | null }>('select status, action_code from public.metering_request_cases order by customer_id')
const tasks = () => rows(`select status from public.customer_operation_tasks where task_type = 'first_mail_approval' order by customer_id`)

/** Den inloggades egen session. Rättigheterna och auth.uid() prövas i databasen. */
const session = (user: string) => ({
  rpc: async (name: string, args: Record<string, unknown>) => {
    const names = Object.keys(args)
    try {
      const data = await db.transaction(async tx => {
        await tx.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ role: 'authenticated', sub: user, session_id: user === companyOwner ? id(90) : id(91), aal: 'aal2' }), user])
        await tx.exec('set local role authenticated')
        return (await tx.query<{ v: unknown }>(`select public.${name}(${names.map((key, n) => `${key} => $${n + 1}`).join(', ')}) v`, names.map(key => args[key]))).rows[0].v
      })
      return { data, error: null, status: 200 }
    } catch (error) { return { data: null, error: { code: (error as { code?: string }).code, message: (error as Error).message }, status: 400 } }
  },
})

/** En kund med anläggning, leverans och en begäran som nätägaren har nekat av tekniskt skäl. */
const refusedCustomer = (n: number) => {
  const customer = id(n), site = id(n + 1), point = id(n + 2), request = id(n + 3), e73 = id(n + 4), answer = id(n + 5), contract = id(n + 6), facility = `7359990000000${String(n).padStart(5, '0')}`
  return seed(`
    insert into public.customers(id, company_id, status, first_name, last_name) values ('${customer}', '${A}', 'active', 'Kund', 'Exempel');
    insert into public.customer_sites(id, company_id, customer_id, grid_owner_id, facility_id) values ('${site}', '${A}', '${customer}', '${gridOwner}', '${facility}');
    insert into public.metering_points(id, company_id, customer_id, site_id, customer_site_id, grid_owner_id, metering_point_id, meter_point_id, grid_area_code) values ('${point}', '${A}', '${customer}', '${site}', '${site}', '${gridOwner}', '${facility}', '${facility}', 'NÄT');
    insert into public.customer_contracts(id, company_id, customer_id, status) values ('${contract}', '${A}', '${customer}', 'active');
    insert into public.customer_supply_periods(company_id, customer_id, metering_point_id, contract_id, customer_contract_id, start_date, status) values ('${A}', '${customer}', '${point}', '${contract}', '${contract}', '2026-01-01', 'active');
    insert into public.grid_owner_data_requests(id, company_id, customer_id, site_id, metering_point_id, grid_owner_id, request_scope, status, sent_at, request_payload, requested_period_start, requested_period_end)
      values ('${request}', '${A}', '${customer}', '${site}', '${point}', '${gridOwner}', 'meter_values', 'failed', now(), '{"requested_period_start":"2026-10-31T23:00:00.000Z","requested_period_end":"2026-11-30T23:00:00.000Z","requested_resolution":"month"}', '2026-10-31', '2026-11-30');
    insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, grid_owner_data_request_id, message_sent_at, ack_outcome, related_message_id)
      values ('${e73}', '${A}', 'outbound', 'UTILTS', 'E73', 'production', '${request}', now(), 'negative', '${answer}');
    insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload, message_received_at)
      values ('${answer}', '${A}', 'inbound', 'APERAK', 'APERAK', 'production', $raw$UNA:+.? 'UNH+1+APERAK:D:96A:UN'BGM+313+X+27'ERC+42::260'FTX+AAO++202::260+TEXT'UNT+5+1'$raw$, now())`)
}

beforeAll(async () => {
  vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('GRIDEX_E2E_TARGET', ''); vi.stubEnv('GRIDEX_E2E_ALLOW_OUTBOUND', '')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', 'production')
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false), set_config('request.jwt.claim.role', 'service_role', false)`)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await insertMigrationReferenceRows(db, ['gridex_ediel_retention.record_class_catalog'], file => file.startsWith('20261001012305_'))
  for (const name of ['20270120679289_first_z03_owner_consent', '20270120679294_first_mail_gate', '20270120679298_contract_mail_complaint_guard', '20270120679850_metering_mail_cases',
    '20270120680050_first_mail_approval_page', '20270120680051_first_send_owner_assignment', '20270120680052_first_mail_never_stuck',
    '20270120680658_shared_outbound_pause', '20270120680665_mail_pause_reason']) await applyForwardMigration(db, name)
  io.service = pgliteServiceClient(() => db)
  await seed(`
    insert into public.companies(id, name, legal_name, status, is_active, operating_environment) values ('${A}', 'Bolag A', 'Bolag A AB', 'active', true, 'production');
    insert into public.platform_outbound_state(id, globally_frozen, frozen_channels) values (true, false, '{}') on conflict (id) do update set globally_frozen = false, frozen_channels = '{}';
    insert into public.company_capabilities(company_id, capability_code, enabled, readiness_status) values ('${A}', 'email_outbound', true, 'ready');
    insert into public.platform_market_actors(id, name, status, match_status, verified_at) values ('${actor}', 'Exempelnät', 'active', 'verified', now());
    insert into public.platform_actor_roles(actor_id, actor_role) values ('${actor}', 'grid_owner');
    insert into public.grid_owners(id, name, owner_code, verified_for_customer_flow, verification_status, technical_owner_only, platform_market_actor_id, is_active) values ('${gridOwner}', 'Exempelnät', 'EXN', true, 'verified', false, '${actor}', true);
    insert into public.grid_owner_contact_channels(grid_owner_id, channel_type, email, is_enabled, is_verified, verified_at) values ('${gridOwner}', 'facility_information_request', 'matvarden@example.test', true, true, now());
    insert into public.manual_communication_mailboxes(company_id, mailbox_name, mailbox_type, environment, from_email, reply_to_email, is_active, is_verified, verified_at)
      values ('${A}', 'Drift', 'general_manual_operations', 'production', 'drift@example.test', 'svar@example.test', true, true, now());
    insert into auth.users(id, email, email_confirmed_at) values ('${companyOwner}', 'agare@example.test', now()), ('${superadmin}', 'super@example.test', now());
    insert into auth.sessions(id, user_id, aal) values ('${id(90)}', '${companyOwner}', 'aal2'), ('${id(91)}', '${superadmin}', 'aal2');
    insert into public.user_profiles(id, user_status, full_name) values ('${companyOwner}', 'active', 'Prov Ägare'), ('${superadmin}', 'active', 'Prov Admin') on conflict (id) do update set user_status = 'active', full_name = excluded.full_name;
    insert into public.admin_users(user_id, role, is_active) values ('${superadmin}', 'super_admin', true);
    insert into public.permissions(id, key, name, is_active) values ('${id(30)}', 'switching.read', 'switching.read', true), ('${id(31)}', 'switching.write', 'switching.write', true), ('${id(32)}', 'metering.write', 'metering.write', true), ('${id(33)}', 'metering.read', 'metering.read', true) on conflict do nothing;
    insert into public.company_memberships(id, company_id, user_id, status, is_active, role, membership_role, accepted_at) values ('${membership}', '${A}', '${companyOwner}', 'active', true, 'company_admin', 'owner', now());
    insert into public.user_permissions(user_id, company_id, permission_id, permission_key) select '${companyOwner}', '${A}', id, key from public.permissions where key in ('switching.read', 'switching.write')`)
  await meteringMailRpc('gridex_metering_mail_set_sending_v1', { p_company_id: A, p_actor_user_id: superadmin, p_enabled: true })
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })

it('nej, mejl, stopp, ägarens ja, utskick och påminnelse', async () => {
  await refusedCustomer(100); await refusedCustomer(200)
  await sweep(); expect((await processManualEmailOutbox()).errors).toEqual([HOLD, HOLD]); await sweep()
  // Spärren stoppade båda mejlen. Inget har gått till leverantören, och båda ärendena säger vad som väntar.
  expect(io.sent).toEqual([])
  expect((await mails()).map(mail => [mail.status, mail.blocked_reason])).toEqual([['blocked_tenant_state', HOLD], ['blocked_tenant_state', HOLD]])
  expect(await cases()).toEqual([{ status: 'behover_atgard', action_code: 'forsta_mejlet' }, { status: 'behover_atgard', action_code: 'forsta_mejlet' }])
  expect(await tasks()).toEqual([{ status: 'open' }, { status: 'open' }])

  // Utan utsedd ägare kan ingen godkänna. Ägaren själv kan inte utse sig.
  io.session = session(companyOwner)
  expect((await readFirstMailView(A, companyOwner)).isOwner).toBe(false)
  await expect(assignFirstSendOwner(A, membership)).rejects.toThrow('first_send_owner_unverified')
  io.session = session(superadmin)
  expect(await assignFirstSendOwner(A, membership)).toBe('assigned')

  io.session = session(companyOwner)
  const view = await readFirstMailView(A, companyOwner)
  expect(view).toMatchObject({ isOwner: true, waiting: 2 })
  const first = view.items[0]
  expect(first).toMatchObject({ kind: 'Begäran om mätvärden', recipientAddress: 'matvarden@example.test', obstacle: null })
  expect(await approveFirstMail(A, companyOwner, first.channel, first.id, first.approval!.binding, first.approval!.basis, true)).toBe('queued')

  await sweep(); await processManualEmailOutbox()
  expect(io.sent).toHaveLength(1)
  expect((await mails()).find(mail => mail.id === first.id)).toMatchObject({ status: 'sent', blocked_reason: null })
  // Den andra kundens mejl låg i kön före ja:et. Det görs om och går utan nytt ja, en enda gång.
  await sweep(); await processManualEmailOutbox(); await sweep(); await processManualEmailOutbox()
  expect(io.sent).toHaveLength(2)
  const sent = (await mails()).filter(mail => mail.status === 'sent')
  expect(new Set(sent.map(mail => mail.customer_id))).toEqual(new Set([id(100), id(200)]))
  expect(await cases()).toEqual([{ status: 'vantar_pa_svar', action_code: null }, { status: 'vantar_pa_svar', action_code: null }])
  // Mejlet som gjordes om ska inte ligga kvar som något att godkänna.
  expect(await tasks()).toEqual(expect.arrayContaining([{ status: 'completed' }, { status: 'cancelled' }]))
  expect(await tasks()).toHaveLength(2)

  // Fem arbetsdagar senare går en påminnelse per kund genom samma spärr.
  // Fast tid mitt på dagen. Att behålla UTC-klockslaget flyttade sena prov till nästa svenska dag.
  const sentAt = reminderFixture(new Date())
  await seed(`update public.manual_email_outbox set sent_at = '${sentAt}'::timestamptz where status = 'sent'`)
  await sweep(); await processManualEmailOutbox(); await sweep(); await processManualEmailOutbox()
  expect(io.sent).toHaveLength(4)
  expect(io.sent.slice(2).every(mail => /påminnelse/i.test(mail.subject))).toBe(true)
}, 120_000)

type Update = { update: (values: Record<string, unknown>) => unknown }
/** Kör en ändring precis före en viss skrivning, som när en annan körning hinner emellan. */
const between = (table: string, match: (values: Record<string, unknown>) => boolean, act: () => unknown, always = false) => {
  const real = io.service as { from: (t: string) => Update; rpc: unknown }; let done = false
  io.service = { rpc: real.rpc, from: (name: string) => {
    const builder = real.from(name)
    if (name !== table) return builder
    const update = builder.update.bind(builder)
    builder.update = values => { if ((always || !done) && match(values)) { done = true; act() } return update(values) }
    return builder
  } }
  return () => { io.service = real; return done }
}
const mailsOf = async (n: number) => (await mails()).filter(mail => mail.customer_id === id(n))
/** Ett mejl som spärren stoppade före ja:et, med uppgiften som hör till. Bolaget har sedan skickat ett mejl av samma slag. */
const heldBeforeApproval = async (n: number) => {
  await refusedCustomer(n); await sweep()
  const [mail] = await mailsOf(n)
  await seed(`update public.manual_email_outbox set status = 'blocked_tenant_state', blocked_reason = '${HOLD}', created_at = now() - interval '1 hour' where id = '${mail.id}';
    insert into public.customer_operation_tasks(company_id, customer_id, task_type, status, title, metadata) values ('${A}', '${id(n)}', 'first_mail_approval', 'open', 'Godkänn', '{"outboxId":"${mail.id}"}')`)
  return mail.id
}

it('släpper ägaren mejlet medan svepet läser skapas inget andra mejl', async () => {
  const held = await heldBeforeApproval(300)
  const restore = between('manual_email_outbox', values => values.last_error_code === 'metering_case_stopped',
    () => { void seed(`update public.manual_email_outbox set status = 'sending', blocked_reason = null where id = '${held}'`) })
  try { await sweep() } finally { expect(restore()).toBe(true) }
  expect(await mailsOf(300)).toMatchObject([{ id: held, status: 'sending' }])
  await sweep()
  expect(await mailsOf(300)).toHaveLength(1)
}, 60_000)

it('har begäran redan skickats skapas inget nytt mejl', async () => {
  const held = await heldBeforeApproval(400)
  const restore = between('grid_owner_information_requests', values => values.dispatch_status === 'queued',
    () => { void seed(`update public.grid_owner_information_requests set sent_at = now() where customer_id = '${id(400)}'`) })
  try { await sweep() } finally { expect(restore()).toBe(true) }
  expect(await mailsOf(400)).toMatchObject([{ id: held, status: 'failed' }])
}, 60_000)

it('uppgiften stängs när databasen stoppade mejlet och ärendet redan är löst', async () => {
  const held = await heldBeforeApproval(600), waiting = await heldBeforeApproval(700)
  // Samma skrivningar som när mejlets värden godkänns.
  await seed(`update public.manual_email_outbox set status = 'failed', last_error_code = 'metering_case_stopped' where id = '${held}';
    update public.metering_request_cases set status = 'lost', step = 'klart', resolved_at = now() where customer_id in ('${id(600)}', '${id(700)}')`)
  await sweep()
  const task = (n: number) => rows(`select status from public.customer_operation_tasks where task_type = 'first_mail_approval' and customer_id = '${id(n)}'`)
  expect(await task(600)).toEqual([{ status: 'cancelled' }])
  // Ett mejl som fortfarande väntar behåller sin uppgift.
  expect(await task(700)).toEqual([{ status: 'open' }])
  expect(await mailsOf(700)).toMatchObject([{ id: waiting, status: 'blocked_tenant_state' }])
}, 60_000)

it('uppgiften stängs i nästa svep när skrivningen föll efter att mejlet stoppades', async () => {
  const held = await heldBeforeApproval(500)
  const restore = between('customer_operation_tasks', values => values.status === 'cancelled', () => { throw new Error('avbrott') }, true)
  try { expect((await runMeteringMailSweep()).errors).toEqual([expect.stringContaining('avbrott'), expect.stringContaining('avbrott')]) } finally { expect(restore()).toBe(true) }
  const task = () => rows(`select status from public.customer_operation_tasks where task_type = 'first_mail_approval' and customer_id = '${id(500)}'`)
  expect(await task()).toEqual([{ status: 'open' }])
  expect(await mailsOf(500)).toMatchObject([{ id: held, status: 'failed' }])
  await sweep(); await sweep()
  expect(await task()).toEqual([{ status: 'cancelled' }])
  expect((await mailsOf(500)).map(mail => mail.status)).toEqual(expect.arrayContaining(['failed', 'queued']))
  expect(await mailsOf(500)).toHaveLength(2)
}, 60_000)

function reminderFixture(instant: Date) {
  const today = stockholmDateForInstant(instant)
  let day = today
  while (addBusinessDays(day, 5) > today) day = addCalendarDays(day, -1)
  return `${day}T12:00:00Z`
}

it.each(['2026-12-31T23:56:45Z', '2027-03-28T22:30:00Z', '2027-10-31T23:30:00Z'])(
  'påminnelsen förfaller på rätt svensk dag även vid %s', instant => {
    const today = stockholmDateForInstant(instant)
    const day = stockholmDateForInstant(reminderFixture(new Date(instant)))
    expect(addBusinessDays(day, 5) <= today).toBe(true)
    expect(addBusinessDays(addCalendarDays(day, 1), 5) > today).toBe(true)
  },
)
