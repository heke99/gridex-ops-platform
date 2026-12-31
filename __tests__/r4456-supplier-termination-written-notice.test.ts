// r4456: SV.07, NY.47, R5.02, T26, J03, AV.03
// Bolaget säger upp ett uttagsavtal utan att häva det: nätföretaget får en skriftlig anmälan samma dag, på en
// kontaktväg som är godkänd för just det nätföretaget. Uppgiften har en ansvarig, larmar direkt och stängs
// bara av tid, mottagare, innehåll och kvitto. Den riktiga registreringen, sidan, åtgärderna och larmcronen
// körs mot hela databasen i PGlite. Bara inloggningen och e-postleverantören är utbytta: inget lämnar provet.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { seedCompanyPeople, seedRows } from './helpers/companyPeople'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { loadRetentionCatalogs, MIGRATION, SAME_DAY_MIGRATION, SWITCH_ALARM_MIGRATION } from './helpers/registeredSupplyBasisFixture'

type Mail = { to: string; subject: string; html: string; text?: string }
const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'larm@plattform.test'
  process.env.NEXT_PUBLIC_APP_URL = 'https://ops.test'
  process.env.CRON_SECRET = 'secret'
  return { db: null as unknown as PGlite, send: vi.fn(), actor: '', company: '' }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/email/providers', () => ({ EmailProviderBeforeRequestError: class extends Error {}, getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: async () => ({ deferred: 0 }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
const access = () => ({ userId: io.actor, companyId: io.company, permissions: [], isPlatformAdmin: false })
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => access(), requireAdminPageKeyAccess: async () => access() }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: async () => true }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: (scope: unknown) => scope }))
vi.mock('@/lib/operations/db', () => ({ canWriteOperationTaskCompany: async () => true }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(decodeURIComponent(url)) } }))

import { assignGridTerminationNoticeAction, registerGridTerminationNoticeReceiptAction } from '@/app/admin/operations/lagkrav/actions'
import LagkravPage from '@/app/admin/operations/lagkrav/page'
import { GET as alarmCron } from '@/app/api/cron/ediel/alarm-mail/route'
import { completeGridTerminationNotice, listTerminationNoticePeople, registerSupplierTerminationWithdrawal, watchGridTerminationNotices } from '@/lib/customer-contracts/terminationGridNotice'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), PLATFORM = id(3)
const CONTACT = id(11), HANDLER = id(12), READER = id(13), PROTECTOR = id(14), FOREIGN = id(15), REGISTRAR = id(16)
const CUSTOMER = id(21), PROTECTED = id(22), WRITE = 'masterdata.write', PROTECT = 'customers.protected_identity.manage'
const OWNER = id(51), OTHER_OWNER = id(52), CHANNEL = id(61), OTHER_CHANNEL = id(62), LATER_CHANNEL = id(63)
const PERSON = 'Anna Hemlig', POINT = '735999000000000001'
const CONTENT = 'Bolag A har sagt upp avtalet för mätpunkten. Sista leveransdag 28 februari 2027.'
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const seed = (sql: string) => seedRows(io.db, sql)
const at = (time: string) => vi.setSystemTime(new Date(time))
const tick = async () => (await alarmCron(new NextRequest('https://ops.test/api/cron/ediel/alarm-mail', { headers: { authorization: 'Bearer secret' } }))).json() as Promise<{ result: Record<string, number> }>
const mails = () => io.send.mock.calls.map(([mail]) => mail as Mail)

const contract = (customer: string) => customer === CUSTOMER ? id(31) : id(32)
const point = (customer: string) => customer === CUSTOMER ? id(41) : id(42)
/** Ett öppet kundärende från före prövningen, med handläggare. */
const customerCase = (n: number, assignee: string, options: { contract?: string; status?: string; customer?: string } = {}) => seed(`insert into customer_cases(id,company_id,customer_id,customer_contract_id,title,status,assigned_to,created_at,updated_at)
  values ('${id(n)}','${COMPANY}','${options.customer ?? CUSTOMER}',${options.contract ? `'${options.contract}'` : 'null'},'Ärende','${options.status ?? 'open'}','${assignee}',now()-interval '${n} minutes',now()-interval '${n} minutes')`)
/** Bolaget säger upp avtalet lördag 2 januari 2027 klockan 23.50. Det är inte en hävning. */
const terminate = async (customer = CUSTOMER, terminatedAt = '2027-01-02T23:50:00+01:00') => {
  await seed(`insert into customer_disconnection_reviews(company_id,customer_id,contract_id,metering_point_id,matter,action_on,assessed_on,source,applicable_law_reviewed,complaint,resolution,decision,created_by,created_at)
    values ('${COMPANY}','${customer}','${contract(customer)}','${point(customer)}','Flytt','${terminatedAt.slice(0, 10)}','${terminatedAt.slice(0, 10)}','register',true,'none','none','proceed','${REGISTRAR}','${terminatedAt}')`)
  return registerSupplierTerminationWithdrawal({ companyId: COMPANY, customerContractId: contract(customer), customerId: customer, actorUserId: REGISTRAR, ground: 'Flytt',
    kind: 'other', supplyEndOn: '2027-02-28', terminatedAt, registeredAt: terminatedAt })
}
type Task = { id: string; title: string; assigned_to: string | null; status: string; priority: string; due: string; metadata: Record<string, unknown> }
const task = async () => (await rows<Task>(`select id, title, assigned_to, status, priority, due_at::text due, metadata from customer_operation_tasks where task_type='grid_termination_notice'`))[0]
const page = async () => { vi.stubGlobal('React', React); return renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve({}) })) }
const submit = (action: (form: FormData) => Promise<void>, values: Record<string, string>) => {
  const form = new FormData()
  for (const [key, value] of Object.entries(values)) form.set(key, value)
  return action(form).then(() => '', (error: Error) => error.message)
}
const assign = (taskId: string, person: string) => submit(assignGridTerminationNoticeAction, { task_id: taskId, responsible_user_id: person })
const receipt = (taskId: string, changes: Record<string, string> = {}) => submit(registerGridTerminationNoticeReceiptAction, {
  task_id: taskId, notified_at: '2027-01-02T23:55', channel_id: CHANNEL, receipt_reference: 'NÄT-2027-17', recipient_ediel_id: '10001', content: CONTENT, ...changes,
})

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-02T23:52:00+01:00') })
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await applyForwardMigration(io.db, MIGRATION)
  await applyForwardMigration(io.db, SWITCH_ALARM_MIGRATION)
  await applyForwardMigration(io.db, SAME_DAY_MIGRATION)
  await applyForwardMigration(io.db, '20270120545100_alarm_delivery_recipient')
  await applyForwardMigration(io.db, '20270120680001_contract_notice_days')
  await io.db.exec(`insert into gridex_correction_process.epochs(table_name) select unnest(array['customer_operation_tasks','customer_cases','customer_contracts','customer_contract_events','metering_points'])`)
  await loadRetentionCatalogs(io.db)
  await seedCompanyPeople(io.db, [{ id: COMPANY, name: 'Bolag A', contact: 'drift@bolag.test' }, { id: OTHER, name: 'Bolag B' }, { id: PLATFORM, name: 'Plattformsbolaget' }], [
    { id: CONTACT, company: COMPANY, name: 'Dag Drift', email: 'drift@bolag.test', permissions: [WRITE] },
    { id: HANDLER, company: COMPANY, name: 'Hanna Handläggare', email: 'hanna@bolag.test', permissions: [WRITE] },
    { id: READER, company: COMPANY, name: 'Lars Läsare', email: 'lars@bolag.test', permissions: ['masterdata.read'] },
    { id: PROTECTOR, company: COMPANY, name: 'Siv Skydd', email: 'siv@bolag.test', permissions: [WRITE, PROTECT] },
    { id: FOREIGN, company: OTHER, name: 'Fia Främmande', email: 'fia@annat.test', permissions: [WRITE, PROTECT] },
    { id: REGISTRAR, company: COMPANY, name: 'Rut Registrator', email: 'rut@bolag.test', permissions: [WRITE] },
  ])
  const customer = (n: string, name: string) => `insert into customers(id,company_id,full_name,status) values ('${n}','${COMPANY}','${name}','active');
    insert into metering_points(id,company_id,site_id,customer_id,metering_point_id,meter_point_id,grid_owner_id) values ('${point(n)}','${COMPANY}','${id(50)}','${n}','${POINT}${n.slice(-1)}','${POINT}${n.slice(-1)}','${OWNER}');
    insert into customer_contracts(id,company_id,customer_id,contract_name,energy_direction,metering_point_id) values ('${contract(n)}','${COMPANY}','${n}','Avtal','consumption','${point(n)}')`
  const channel = (n: string, owner: string, approvedAt: string) => `insert into grid_owner_termination_notice_channels(id,grid_owner_id,channel_type,address,evidence_reference,approved_by,approved_at)
    values ('${n}','${owner}','email','anmalan-${n.slice(-2)}@natagare.example.test','Skriftlig bekräftelse','${PROTECTOR}','${approvedAt}')`
  await seed(`insert into grid_owners(id,name,owner_code,ediel_id) values ('${OWNER}','Syntetiskt nät','SYN','10001'),('${OTHER_OWNER}','Annat nät','ANN','10002');
    ${channel(CHANNEL, OWNER, '2026-12-01T10:00:00Z')}; ${channel(OTHER_CHANNEL, OTHER_OWNER, '2026-12-01T10:00:00Z')}; ${channel(LATER_CHANNEL, OWNER, '2027-01-03T10:00:00Z')};
    ${customer(CUSTOMER, PERSON)}; ${customer(PROTECTED, 'Skyddad Person')};
    insert into customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by) values ('${COMPANY}','${PROTECTED}','U-1','2026-12-01','${PROTECTOR}')`)
}, 300_000)
afterAll(async () => { await io.db?.close(); vi.useRealTimers() })
beforeEach(async () => {
  at('2027-01-02T23:52:00+01:00')
  Object.assign(io, { actor: REGISTRAR, company: COMPANY })
  io.send.mockReset().mockResolvedValue({ status: 'sent', providerMessageId: 'fake' })
  await seed(`delete from ops_alarm_mails; delete from tenant_email_outbox; delete from customer_operation_tasks; delete from customer_contract_events; delete from customer_disconnection_reviews;
    delete from customer_cases; delete from audit_logs; delete from ops_alarm_mail_settings; update user_profiles set user_status='active'; update companies set operations_contact='{"email":"drift@bolag.test"}' where id='${COMPANY}';
    insert into ops_alarm_mail_settings(recipient_email,sending_company_id,updated_by) values ('larm@plattform.test','${PLATFORM}','${REGISTRAR}')`)
}, 30_000)

describe('annan uppsägning anmäls skriftligt samma dag', { timeout: 60_000 }, () => {
  it('uppsagt 23.50 och anmält 23.55: uppgiften stängs i tid med tid, mottagare och innehåll', async () => {
    const { taskId } = await terminate()
    expect(await task()).toMatchObject({ title: 'Anmäl uppsägningen skriftligt till nätföretaget i dag', status: 'open', priority: 'urgent', due: '2027-01-02 22:59:59.999+00',
      metadata: { termination_kind: 'other', supplyEndOn: '2027-02-28', gridOwnerEdielId: '10001', externalCode: null } })
    const html = await page()
    for (const text of ['Annan uppsägning', 'Syntetiskt nät', `${POINT}1`, '2027-02-28', 'anmalan-61@natagare.example.test', 'name="content"']) expect(html).toContain(text)
    expect(html).not.toContain('anmalan-62@natagare.example.test')
    expect(html).not.toContain('Ediel (standardkanal)')

    at('2027-01-03T08:00:00+01:00')
    expect(await receipt(taskId!)).toContain('status=ok&message=notice-within')
    expect(await task()).toMatchObject({ status: 'completed', metadata: { onTime: true, recipientEdielId: '10001', noticeContent: CONTENT, channelId: CHANNEL, receiptReference: 'NÄT-2027-17', recordedBy: REGISTRAR } })
    expect(new Date(String((await task()).metadata.notifiedAt)).toISOString()).toBe('2027-01-02T22:55:00.000Z')
    // Ingen Z08H och ingen Z08LK skapas av uppsägningen.
    expect(await rows('select (select count(*)::int from ediel_messages) messages, (select count(*)::int from ediel_outbox) outbox, (select count(*)::int from gridex_supply_rescission.mandates) mandates')).toEqual([{ messages: 0, outbox: 0, mandates: 0 }])
  })

  it('en anmälan efter midnatt stänger uppgiften men markeras som sen', async () => {
    const { taskId } = await terminate()
    at('2027-01-03T08:00:00+01:00')
    expect(await receipt(taskId!, { notified_at: '2027-01-03T00:05' })).toContain('message=notice-after')
    expect(await task()).toMatchObject({ status: 'completed', metadata: { onTime: false } })
  })

  it.each([
    ['utan innehåll', { content: ' ' }, 'vad anmälan innehöll'],
    ['med ett internt köbesked som innehåll', { content: 'Meddelandet är köat i utkorg' }, 'Ett internt köbesked är inget leveransbevis'],
    ['med ett internt köbesked som kvitto', { receipt_reference: 'outbox 17' }, 'Ett internt köbesked är inget leveransbevis'],
    ['till ett annat nätföretag', { recipient_ediel_id: '10002' }, 'Mottagaren är inte'],
    ['på ett annat nätföretags kontaktväg', { channel_id: OTHER_CHANNEL }, 'Kontaktvägen är inte godkänd för nätföretaget'],
    ['på en kontaktväg som godkändes senare', { channel_id: LATER_CHANNEL }, 'Kontaktvägen är inte godkänd för nätföretaget'],
    ['med Ediel som kontaktväg', { channel_id: 'ediel' }, 'Välj en godkänd kontaktväg'],
    ['före uppsägningen', { notified_at: '2027-01-02T23:49' }, 'före uppsägningstiden'],
  ])('ett kvitto %s stänger inte uppgiften', async (_name, changes, text) => {
    const { taskId } = await terminate()
    at('2027-01-03T12:00:00+01:00')
    const message = await receipt(taskId!, changes)
    expect(message).toContain('status=error')
    expect(message).toContain(text)
    expect((await task()).status).toBe('open')
  })

  it('en hävning kan inte stängas med ett skriftligt kvitto, och en uppgift utan slag måste rättas först', async () => {
    const { taskId } = await terminate()
    at('2027-01-03T12:00:00+01:00')
    await seed(`update customer_operation_tasks set metadata = metadata || '{"termination_kind":"rescission"}'`)
    expect(await receipt(taskId!)).toContain('Uppsägningen är en hävning')
    expect(await page()).not.toContain('name="content"')
    // Den som registrerade är enda personen med rätt att ändra uppgifterna här, men ingen får godkänna Z08H.
    expect(await page()).toContain('Ingen i bolaget får godkänna underlaget till hävningen')
    expect(await page()).not.toContain('produktionsavtal')
    await seed(`insert into customer_contracts(id,company_id,customer_id,contract_name,energy_direction,status) values ('${id(33)}','${COMPANY}','${CUSTOMER}','Produktion','production','active')`)
    try { expect(await page()).toContain('Kunden har också ett produktionsavtal. Hävningen avslutar inte det.') } finally { await seed(`delete from customer_contracts where id = '${id(33)}'`) }
    await seed(`update customer_operation_tasks set metadata = metadata - 'termination_kind'`)
    expect(await receipt(taskId!)).toContain('saknar uppgift om den är en hävning')
    expect((await task()).status).toBe('open')
  })

  it('utan godkänd kontaktväg visas vad som saknas och inget kvitto kan registreras', async () => {
    await terminate()
    await seed(`update grid_owner_termination_notice_channels set revoked_at='2027-01-04', revoked_by='${PROTECTOR}' where grid_owner_id='${OWNER}'`)
    try {
      const html = await page()
      expect(html).toContain('Ingen kontaktväg är godkänd för nätföretaget')
      expect(html).not.toContain('name="content"')
    } finally { await seed(`update grid_owner_termination_notice_channels set revoked_at=null, revoked_by=null`) }
  })

  it('ett annat bolag kan varken läsa, tilldela eller stänga uppgiften', async () => {
    const { taskId } = await terminate()
    Object.assign(io, { actor: FOREIGN, company: OTHER })
    expect(await page()).toContain('Inga öppna uppsägningar')
    expect(await receipt(taskId!)).toContain('kan inte ändras i det här bolaget')
    await expect(completeGridTerminationNotice({ companyId: OTHER, taskId: taskId!, notifiedAt: '2027-01-02T22:55:00Z', channelId: CHANNEL, receiptReference: 'R', recipientEdielId: '10001', content: CONTENT, actorUserId: FOREIGN, recordedAt: '2027-01-02T22:56:00Z' }))
      .rejects.toThrow('termination_notice_task_not_in_company')
    expect(await task()).toMatchObject({ status: 'open' })
  })

  it('en uppsägning före 2027 ger ingen uppgift, och kundens egen uppsägning startar ingenting', async () => {
    at('2026-12-31T23:50:00+01:00')
    expect(await terminate(CUSTOMER, '2026-12-31T23:40:00+01:00')).toMatchObject({ result: 'not_applicable', taskId: null })
    const { addCustomerContractEvent } = await import('@/lib/customer-contracts/db')
    at('2027-01-04T09:00:00+01:00')
    await addCustomerContractEvent({ companyId: COMPANY, customerContractId: contract(PROTECTED), customerId: PROTECTED, eventType: 'termination_notice_received', happenedAt: '2027-01-04T08:00:00Z', actorUserId: REGISTRAR })
    expect(await task()).toBeUndefined()
    await tick()
    expect(mails()).toEqual([])
  })
})

describe('ansvarig och larm', { timeout: 60_000 }, () => {
  it('utser handläggaren i avtalets ärende före kundens, larmar direkt och en gång till när dagen har passerat', async () => {
    await customerCase(100, HANDLER, { contract: contract(CUSTOMER) })
    await customerCase(90, PROTECTOR)
    await customerCase(80, CONTACT, { contract: contract(CUSTOMER), status: 'closed' })
    const { taskId } = await terminate()
    expect(await task()).toMatchObject({ id: taskId, assigned_to: HANDLER, metadata: { responsibleSource: 'contract_case' } })
    await Promise.all([tick(), tick()])
    await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0]).toMatchObject({ to: 'hanna@bolag.test', subject: 'Larm i Gridex OPS: åtgärd behövs' })
    expect(mails()[0].text).toContain('ska anmälas skriftligt till nätföretaget i dag')
    expect(mails()[0].text).toContain('Frist: 2027-01-02 23:59 svensk tid.')
    expect(mails()[0].text).toContain('https://ops.test/admin/operations/lagkrav#uppsagning')
    expect(await page()).toContain('Hanna Handläggare')

    at('2027-01-03T00:10:00+01:00')
    expect(await watchGridTerminationNotices({ checkedAt: new Date().toISOString() })).toMatchObject({ overdue: 1, failed: 0 })
    expect((await task()).title).toContain('fristen har passerat')
    await tick(); await tick()
    expect(mails()).toHaveLength(2)
    expect(mails()[1].text).toContain('anmäldes inte till nätföretaget samma dag')
    const stored = JSON.stringify([mails(), await rows('select * from tenant_email_outbox'), await rows('select * from ops_alarm_mails')])
    for (const secret of [PERSON, 'Hemlig', POINT, 'Flytt', CUSTOMER, contract(CUSTOMER)]) expect(stored).not.toContain(secret)
  })

  it('tar driftkontakten när ingen handläggare finns', async () => {
    await terminate()
    expect(await task()).toMatchObject({ assigned_to: CONTACT, metadata: { responsibleSource: 'operations_contact' } })
    await tick()
    expect(mails().map(mail => mail.to)).toEqual(['drift@bolag.test'])
  })

  it('hittar inte på någon: utan behörig person syns det, larmet går ändå, och en behörig kan utse en ansvarig', async () => {
    // Fel bolag, saknad behörighet och avstängd person räknas inte, och inte den som registrerade.
    await customerCase(100, FOREIGN); await customerCase(90, READER); await customerCase(80, HANDLER)
    await seed(`update user_profiles set user_status='disabled' where id='${HANDLER}'; update companies set operations_contact='{}' where id='${COMPANY}'`)
    const { taskId } = await terminate()
    expect((await task()).assigned_to).toBeNull()
    await tick()
    expect(mails().map(mail => mail.to)).toEqual(['larm@plattform.test'])
    const html = await page()
    expect(html).toContain('Ingen ansvarig är utsedd')
    expect(html).toContain('Siv Skydd')
    for (const name of ['Fia Främmande', 'Lars Läsare', 'Hanna Handläggare']) expect(html).not.toContain(name)

    for (const person of [FOREIGN, READER]) expect(await assign(taskId!, person)).toContain('Personen kan inte väljas')
    expect(await assign(taskId!, 'x')).toContain('Välj en person.')
    for (const actor of [READER, FOREIGN]) { io.actor = actor; expect(await assign(taskId!, CONTACT)).toContain('Du saknar behörighet') }
    io.actor = REGISTRAR
    expect(await assign(taskId!, CONTACT)).toContain('status=ok&message=notice-assigned')
    expect(await task()).toMatchObject({ assigned_to: CONTACT, metadata: { responsibleSource: 'assigned' } })
    expect(await rows(`select actor_user_id, company_id, old_values, new_values from audit_logs where action='grid_termination_notice_assigned'`))
      .toEqual([{ actor_user_id: REGISTRAR, company_id: COMPANY, old_values: { assignedTo: null }, new_values: { assignedTo: CONTACT } }])
    await tick()
    expect(mails()).toHaveLength(1)
    await seed(`update customer_operation_tasks set status='completed'`)
    expect(await assign(taskId!, REGISTRAR)).toContain('redan stängd')
  })

  it('skyddad kund: bara den med rätten kan bli ansvarig, välja eller se personerna', async () => {
    await customerCase(100, HANDLER, { customer: PROTECTED })
    const { taskId } = await terminate(PROTECTED)
    expect((await task()).assigned_to).toBeNull()
    expect(await assign(taskId!, PROTECTOR)).toContain('Uppgiften saknas.')
    expect(await listTerminationNoticePeople({ companyId: COMPANY, actorUserId: REGISTRAR, taskIds: [taskId!] })).toEqual([])
    io.actor = PROTECTOR
    expect(await listTerminationNoticePeople({ companyId: COMPANY, actorUserId: PROTECTOR, taskIds: [taskId!] }))
      .toEqual([{ taskId, responsible: null, candidates: [{ id: PROTECTOR, name: 'Siv Skydd' }] }])
    expect(await assign(taskId!, HANDLER)).toContain('Personen kan inte väljas')
    expect(await assign(taskId!, PROTECTOR)).toContain('status=ok')
    await tick()
    expect(mails().map(mail => mail.to)).toEqual(['siv@bolag.test'])
    expect(JSON.stringify(mails())).not.toMatch(/Skyddad Person/)
  })

  it('uppsägningen registreras även när ansvarig inte kan utses och larmet inte kan skickas', async () => {
    await io.db.exec('alter function gridex_termination_notice_responsible_v1(customer_operation_tasks) rename to responsible_away')
    io.send.mockRejectedValue(new Error('leverantören svarar inte'))
    try {
      expect((await terminate()).result).toBe('created')
      expect(await task()).toMatchObject({ assigned_to: null, status: 'open' })
      await tick()
      expect(await rows(`select count(*)::int n from customer_contract_events where event_type='supplier_termination_withdrawal'`)).toEqual([{ n: 1 }])
    } finally { await io.db.exec('alter function responsible_away(customer_operation_tasks) rename to gridex_termination_notice_responsible_v1') }
  })
})
