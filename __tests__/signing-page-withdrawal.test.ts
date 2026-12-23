// Lag 2005:59 2 kap. 10 a § och 12 §: ångerfunktionen utan inloggning och sen
// ånger, end to end over PGlite with the real DDL and the real forward migrations.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPortalWithdrawalDb, fixtureId as id, seedCompany, seedContract, seedCustomer } from './portal-withdrawal-fixture'
import { createPostgrestStandIn } from './portal-withdrawal-postgrest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown, api: null as unknown, verified: true }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => (port.api as { from: (t: string) => unknown }).from(table),
  rpc: (name: string, args: Row) => (port.api as { rpc: (n: string, a: Row) => unknown }).rpc(name, args),
} }))
vi.mock('@/lib/email/companyEmailSettings', async (original) => ({
  ...await original<object>(),
  getEffectiveSender: async (companyId: string) => {
    if (!port.verified) throw new (await import('@/lib/email/verifiedSenderRule')).VerifiedSenderRequiredError(companyId)
    return { from: 'Elbolaget <kund@elbolaget.test>', replyTo: 'kundservice@elbolaget.test', mode: 'verified_domain', senderEmail: 'kund@elbolaget.test', fromName: 'Elbolaget', domainVerifiedAt: '2026-01-01T00:00:00Z' }
  },
}))
vi.mock('@/lib/tenant/emailBranding', async (original) => ({ ...await original<object>(),
  getTenantEmailBranding: async () => ({ companyName: 'Elbolaget', supportEmail: 'kundservice@elbolaget.test' }), renderTenantEmailLayout: (input: { title: string; intro: string; body: string }) => `<h1>${input.title}</h1><p>${input.intro}</p>${input.body}` }))
vi.mock('@/lib/email/withdrawalLateNotice', () => ({ queueWithdrawalLateNotice: vi.fn(async () => 'sent') }))

import WithdrawalPage from '@/app/sign/anger/[token]/page'
import { confirmWithdrawalAction } from '@/app/sign/anger/[token]/actions'
import SigningPageWithdrawal from '@/app/sign/contract/[token]/SigningPageWithdrawal'
import { loadSigningPageWithdrawalView, submitSigningPageWithdrawal } from '@/lib/customer-legal/signingPageWithdrawal'
import { issueWithdrawalLink } from '@/lib/customer-legal/withdrawalLinks'
import { assessWithdrawalRight, listPortalWithdrawalOffers, submitPortalWithdrawalRequest } from '@/lib/customer-legal/withdrawalRequests'
import { WITHDRAWAL_FORM_BODY, WITHDRAWAL_FORM_TITLE, WITHDRAWAL_RIGHT_BODY, WITHDRAWAL_RIGHT_TITLE } from '@/lib/customer-legal/withdrawalInformation'
import { queueWithdrawalLateNotice } from '@/lib/email/withdrawalLateNotice'

const db = () => port.db as PGlite
const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
const table = (name: string) => schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'))![0]
const migration = (name: string) => fs.readFileSync(`supabase/migrations/${name}`, 'utf8')
const A = id(1), B = id(2), anna = id(10), firm = id(11), bertil = id(12), noMail = id(13), actor = id(90)
const token = (n: number) => String(n).padStart(64, '0')
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
let next = 1000

/** A contract signed on 5 December 2026 (ordinary last day 21 December) through a used link. */
async function signed(options: { company?: string; customer?: string; used?: boolean; revoked?: boolean; bundle?: 'approved' | 'old' | 'custom' | 'incomplete'; status?: string; source?: string } = {}) {
  const contractId = id(next++), requestId = id(next++), link = token(next++), bundleId = id(next++)
  const company = options.company ?? A, customer = options.customer ?? anna
  await seedContract(db(), { id: contractId, companyId: company, customerId: customer, signedAt: '2026-12-05T10:00:00Z', status: options.status, metadata: { signature_request_id: requestId } })
  await db().query(`update customer_contracts set legal_bundle_version_id = $2, signature_snapshot = $3, contract_number = 'AV-1', source_type = $4 where id = $1`,
    [contractId, bundleId, JSON.stringify({ signature_request_id: requestId }), options.source ?? 'manual'])
  await db().query(`insert into customer_contract_signature_requests (id, company_id, customer_id, customer_contract_id, token_hash, recipient_email, expires_at, used_at, revoked_at, created_at)
    values ($1, $2, $3, $4, $5, $6, '2026-12-08T10:00:00Z', $7, $8, '2026-12-04T10:00:00Z')`, [requestId, company, customer, contractId, hash(link),
    customer === noMail ? 'x@y.test' : 'anna@example.test', options.used === false ? null : '2026-12-05T10:00:00Z', options.revoked ? '2026-12-06T10:00:00Z' : null])
  if (options.bundle) {
    await db().query(`insert into legal_bundle_version_documents (legal_bundle_version_id, module_key, legal_template_version_id, title, rendered_body, content_sha256, tenant_customized)
      select $1, t.module_key, v.id, v.title, replace(replace(replace(v.body, '{{legal_name}}', 'Elbolaget AB'), '{{company_address}}', $3), '{{customer_service_email}}', 'kund@elbolaget.test'), 'x', $4
        from legal_templates t join legal_template_versions v on v.legal_template_id = t.id where v.version_number = $2`,
    [bundleId, options.bundle === 'old' ? 2 : 3, options.bundle === 'incomplete' ? '' : 'Elgatan 1, 111 22 Stockholm', options.bundle === 'custom'])
  }
  return { contractId, link }
}
const records = async (contractId: string) => (await db().query<{ details: Row; company_id: string; customer_id: string }>(`select company_id, customer_id, details from customer_legal_records where contract_id = $1`, [contractId])).rows
const count = async (name: string, where: string, values: unknown[]) => (await db().query<{ n: number }>(`select count(*)::int n from ${name} where ${where}`, values)).rows[0].n
const page = async (link: string, query: Row = {}) => renderToStaticMarkup(await WithdrawalPage({ params: Promise.resolve({ token: link }), searchParams: Promise.resolve(query) }))

beforeAll(async () => {
  port.db = await createPortalWithdrawalDb()
  port.api = createPostgrestStandIn(db)
  await db().exec(`${['legal_templates', 'legal_template_versions', 'legal_bundle_version_documents', 'platform_table_classification'].map(table).join('\n')}
    alter table platform_table_classification add primary key (table_name);
    create unique index on customer_contracts (company_id, id); create unique index on customers (company_id, id);
    create function ediel_require_contract_records_available_v1(uuid, uuid) returns void language sql as 'select null::void';
    insert into legal_templates (module_key, name) values ('withdrawal_right', 'x'), ('withdrawal_form', 'y');
    insert into legal_template_versions (legal_template_id, version_number, title, body, content_sha256, status) select id, 2, 'Gammal', 'Gammal text', module_key, 'published' from legal_templates;`)
  await db().exec(migration('20261231872000_withdrawal_information_standard_modules.sql'))
  await db().exec(migration('20261231873000_customer_withdrawal_links_and_late_review.sql'))
  await db().exec(migration('20261231999980_sender_domain_tasks_without_customer.sql'))
  await seedCompany(db(), A)
  await seedCompany(db(), B, 'Annat elbolag')
  await seedCustomer(db(), { id: anna, companyId: A })
  await seedCustomer(db(), { id: firm, companyId: A, type: 'business', name: 'Företaget AB', orgNumber: '556677-8899' })
  await seedCustomer(db(), { id: noMail, companyId: A, email: null, name: 'Utan E-post' })
  await seedCustomer(db(), { id: bertil, companyId: B, name: 'Bertil Berg', email: 'bertil@example.test' })
}, 120_000)
afterAll(async () => { vi.useRealTimers(); await db().close() })
beforeEach(() => { port.verified = true; vi.mocked(queueWithdrawalLateNotice).mockClear(); vi.useFakeTimers({ now: new Date('2026-12-10T09:30:00Z'), toFake: ['Date'] }) })

describe('10 a §: withdrawing with the used signing link, without signing in', () => {
  it('shows the facts with a masked address, asks for a separate confirmation and gives a receipt with the time', async () => {
    const { contractId, link } = await signed()
    const first = await page(link)
    for (const part of ['Ångra avtalet här', 'Anna Andersson', 'Rörligt elpris (AV-1)', '2026-12-05', 'a•••@example.test', 'till och med 2026-12-21']) expect(first).toContain(part)
    expect(first).not.toContain('anna@example.test')
    expect(first).not.toContain('Bekräfta ånger')
    const second = await page(link, { steg: 'bekrafta' })
    expect(second).toContain('Bekräfta ånger')
    expect(second).toMatch(/type="checkbox"[^>]*required/)
    expect(await records(contractId)).toHaveLength(0)

    const form = new FormData()
    form.set('token', link)
    await expect(confirmWithdrawalAction(form)).rejects.toThrow('utfall=bekrafta')
    expect(await records(contractId)).toHaveLength(0)
    form.set('confirm', 'ja')
    await expect(confirmWithdrawalAction(form)).rejects.toThrow(`REDIRECT:/sign/anger/${link}?utfall=mottagen`)

    const [record, ...more] = await records(contractId)
    expect(more).toHaveLength(0)
    expect(record).toMatchObject({ company_id: A, customer_id: anna, details: { channel: 'signing_page', withinDeadline: true, receivedAt: '2026-12-10T09:30:00.000Z', lastWithdrawalDay: '2026-12-21' } })
    expect(await count('customer_cases', `customer_contract_id = $1 and case_type = 'withdrawal' and status = 'action_required'`, [contractId])).toBe(1)
    expect(await count('customer_operation_tasks', `task_type = 'customer_withdrawal_followup' and status = 'open' and metadata->>'contractId' = $1`, [contractId])).toBe(1)
    const receipt = await page(link)
    for (const part of ['Vi har tagit emot din ånger', String(record.details.receiptReference), '10 december 2026 kl. 10:30', 'a•••@example.test']) expect(receipt).toContain(part)
    const mail = (await db().query<Row>(`select to_email, status, text_body from tenant_email_outbox where subject like $1`, [`%${record.details.receiptReference}%`])).rows
    expect(mail).toHaveLength(1)
    expect(mail[0]).toMatchObject({ to_email: 'anna@example.test', status: 'queued' })
    expect(mail[0].text_body).toContain('10 december 2026 kl. 10:30')
  })

  it('a second press gives the same receipt, one case, one hold and one e-mail', async () => {
    const { contractId, link } = await signed()
    expect(await submitSigningPageWithdrawal(link)).toBe('mottagen')
    expect(await submitSigningPageWithdrawal(link)).toBe('mottagen')
    const rows = await records(contractId)
    expect(rows).toHaveLength(1)
    expect(await count('customer_cases', 'customer_contract_id = $1', [contractId])).toBe(1)
    expect(await count('communication_logs', 'contract_id = $1', [contractId])).toBe(1)
  })

  it('unknown, unused, revoked and malformed links all get the same answer and register nothing', async () => {
    const before = await count('customer_legal_records', 'true', [])
    const answers = new Set<string>()
    for (const link of [token(999999), (await signed({ used: false })).link, (await signed({ revoked: true })).link, 'fel']) {
      expect(await submitSigningPageWithdrawal(link)).toBe('ogiltig')
      answers.add(await page(link))
    }
    expect(answers.size).toBe(1)
    expect(await count('customer_legal_records', 'true', [])).toBe(before)
  })

  it('the link decides company, customer and contract; a contract moved to another customer is not reached', async () => {
    const other = await signed({ company: B, customer: bertil })
    const own = await signed()
    expect(await submitSigningPageWithdrawal(other.link)).toBe('mottagen')
    expect(await records(other.contractId)).toMatchObject([{ company_id: B, customer_id: bertil }])
    expect(await records(own.contractId)).toHaveLength(0)
    await db().query('update customer_contracts set customer_id = $2 where id = $1', [own.contractId, noMail])
    expect(await submitSigningPageWithdrawal(own.link)).toBe('ogiltig')
  })

  it('without a verified sender the receipt is held and staff get tasks; the page says so', async () => {
    port.verified = false
    const { contractId, link } = await signed()
    expect(await submitSigningPageWithdrawal(link)).toBe('mottagen')
    const [log] = (await db().query<Row>('select id, status from communication_logs where contract_id = $1', [contractId])).rows
    expect(log.status).toBe('blocked')
    expect(await count('tenant_email_outbox', `communication_log_id = $1 and status = 'blocked_tenant_state'`, [log.id])).toBe(1)
    expect(await count('customer_operation_tasks', `task_type = 'email_held_legal_post_required' and metadata->>'communicationLogId' = $1`, [log.id])).toBe(1)
    expect(await count('customer_operation_tasks', `task_type = 'email_verified_sender_required' and company_id = $1`, [A])).toBe(1)
    expect(await page(link)).toContain('Vi kan inte skicka kvittot med e-post just nu')
  })

  it('an AB has no right, a cancelled contract is not withdrawn again', async () => {
    const ab = await signed({ customer: firm })
    expect(await submitSigningPageWithdrawal(ab.link)).toBe('saknas')
    expect(renderToStaticMarkup(SigningPageWithdrawal({ token: ab.link, view: await loadSigningPageWithdrawalView(ab.link) }) ?? 'inget')).toBe('inget')
    expect(await submitSigningPageWithdrawal((await signed({ status: 'cancelled' })).link)).toBe('saknas')
  })

  it('the signed page shows the function, also when the facts cannot be read', async () => {
    const { link } = await signed()
    for (const view of [await loadSigningPageWithdrawalView(link), null]) {
      const html = renderToStaticMarkup(SigningPageWithdrawal({ token: link, view }))
      expect(html).toContain(`href="/sign/anger/${link}"`)
      expect(html).toContain('Ångra avtalet här')
    }
  })

  it('the link in the e-mail works, stores only its hash and shows the details given with the contract', async () => {
    const { contractId } = await signed()
    const url = await issueWithdrawalLink({ companyId: A, customerId: anna, contractId, recipientName: 'Anna A', recipientEmail: 'Ny@Adress.test' })
    const link = url.split('/').at(-1)!
    expect(link).toMatch(/^[0-9a-f]{64}$/)
    expect((await db().query<Row>('select token_hash from customer_contract_withdrawal_links where customer_contract_id = $1', [contractId])).rows).toEqual([{ token_hash: hash(link) }])
    const html = await page(link)
    expect(html).toContain('Anna A')
    expect(html).toContain('n•••@adress.test')
    expect(html).not.toContain('AV-1')
    expect(await submitSigningPageWithdrawal(link)).toBe('mottagen')
    await expect(issueWithdrawalLink({ companyId: B, customerId: anna, contractId, recipientName: null, recipientEmail: null })).rejects.toThrow('withdrawal_link_contract_not_signed')
  })
})

describe('12 §: a late withdrawal', () => {
  const late = () => vi.setSystemTime(new Date('2027-01-20T09:00:00Z'))

  it('is refused only with proof: approved texts in the frozen bundle of an online signature', async () => {
    late()
    const proven = await signed({ bundle: 'approved' })
    expect(await submitSigningPageWithdrawal(proven.link)).toBe('forsent')
    expect(await records(proven.contractId)).toHaveLength(0)
    expect(queueWithdrawalLateNotice).toHaveBeenCalledWith(expect.objectContaining({ lastWithdrawalDay: '2026-12-21', attemptDay: '2027-01-20', actorUserId: null, channel: 'signing_page' }))
    expect(await page(proven.link)).toContain('gällde till och med 2026-12-21')
  })

  it.each(['old', 'custom', 'incomplete', undefined] as const)('without proof (%s) it is registered, receipted and assessed by staff', async (bundle) => {
    late()
    const { contractId, link } = await signed({ bundle })
    expect(await page(link)).toContain('kan du ha rätt att ångra avtalet även senare')
    expect(await submitSigningPageWithdrawal(link)).toBe('mottagen')
    const [record] = await records(contractId)
    expect(record.details).toMatchObject({ withinDeadline: null, lastWithdrawalDay: '2026-12-21' })
    const [open] = (await db().query<Row>('select description, withdrawal_possible from customer_cases where customer_contract_id = $1', [contractId])).rows
    expect(open.description).toContain('inte visat i systemet att kunden har fått fullständig ångerinformation')
    expect(open.withdrawal_possible).toBe(true)
    expect(queueWithdrawalLateNotice).not.toHaveBeenCalled()
  })

  it('an imported contract is never proof, and the stored deadline is no proof', async () => {
    late()
    const imported = await signed({ bundle: 'approved', source: 'import' })
    await db().query(`update customer_contracts set withdrawal_deadline_at = '2026-12-19T22:59:59Z' where id = $1`, [imported.contractId])
    expect(await submitSigningPageWithdrawal(imported.link)).toBe('mottagen')
  })

  it('the function stays in all three places for the whole right: to the last day with proof, to one year after it without', async () => {
    const proven = await signed({ bundle: 'approved' }), unproven = await signed()
    const places = async ({ contractId, link }: { contractId: string; link: string }, mailLink: string, now: string) => {
      vi.setSystemTime(new Date(now))
      const offers = await listPortalWithdrawalOffers({ companyId: A, customerIds: [anna], knownCustomers: [{ id: anna, customer_type: 'private' }], today: now.slice(0, 10),
        contracts: [{ id: contractId, customer_id: anna, signed_at: '2026-12-05T10:00:00Z', withdrawal_deadline_at: null, status: 'signed' }] })
      const signedPage = SigningPageWithdrawal({ token: link, view: await loadSigningPageWithdrawalView(link) })
      return [signedPage !== null && renderToStaticMarkup(signedPage).includes('Ångra avtalet här'), (await page(mailLink, { steg: 'bekrafta' })).includes('Bekräfta ånger'), offers.has(contractId)]
    }
    for (const [contract, open, closed] of [
      [proven, ['2026-12-05T12:00:00Z', '2026-12-21T12:00:00Z'], '2026-12-22T12:00:00Z'],
      [unproven, ['2026-12-05T12:00:00Z', '2026-12-21T12:00:00Z', '2026-12-22T12:00:00Z', '2027-12-21T12:00:00Z'], '2027-12-22T12:00:00Z'],
    ] as const) {
      const mailLink = (await issueWithdrawalLink({ companyId: A, customerId: anna, contractId: contract.contractId, recipientName: 'Anna', recipientEmail: 'anna@example.test' })).split('/').at(-1)!
      for (const now of open) expect(await places(contract, mailLink, now), now).toEqual([true, true, true])
      expect(await places(contract, mailLink, closed), closed).toEqual([false, false, false])
    }
  })

  it('ends one year after the ordinary period without proof', async () => {
    const { link, contractId } = await signed()
    vi.setSystemTime(new Date('2027-12-22T09:00:00Z'))
    expect(await submitSigningPageWithdrawal(link)).toBe('forsent')
    vi.setSystemTime(new Date('2027-12-21T09:00:00Z'))
    expect(await submitSigningPageWithdrawal(link)).toBe('mottagen')
    expect(await records(contractId)).toHaveLength(1)
  })

  it('the database refuses on its own: a proven late one, a forged last day and an unsigned actor in the portal', async () => {
    const { link, contractId } = await signed({ bundle: 'approved' })
    const call = (lastDay: string, receivedAt = '2027-01-20T09:00:00Z') => db().query('select gridex_register_signing_page_withdrawal_v1($1, $2, $3, $4)', [hash(link), receivedAt,
      JSON.stringify({ receiptReference: 'ANGER-0000AAAA', channel: 'signing_page', receivedAt, receivedOn: receivedAt.slice(0, 10), lastWithdrawalDay: lastDay, earlyStartRequested: false, actualSupplyStarted: false }), 'lag 2005:59'])
    await expect(call('2026-12-21')).rejects.toThrow('portal_withdrawal_period_passed')
    await expect(call('2027-01-25')).rejects.toThrow('portal_withdrawal_last_day_mismatch')
    await expect(db().query(`select gridex_register_portal_withdrawal_v2($1, $2, $3, null, now(), '{}', 'x')`, [A, anna, contractId])).rejects.toThrow('portal_withdrawal_invalid_input')
    for (const role of ['anon', 'authenticated']) {
      const rows = (await db().query<{ ok: boolean }>(`select has_function_privilege($1, p.oid, 'execute') ok from pg_proc p where proname ~ 'withdrawal_link|signing_page_withdrawal|portal_withdrawal_v2|withdrawal_core|information_proof'`, [role])).rows
      expect(rows.length).toBeGreaterThanOrEqual(6)
      expect(rows.some((row) => row.ok)).toBe(false)
      expect((await db().query<{ ok: boolean }>(`select has_table_privilege($1, 'customer_contract_withdrawal_links', 'select') ok`, [role])).rows[0].ok).toBe(false)
    }
  })

  it('the portal offers and accepts the late withdrawal for review, only for the customer\'s own contract', async () => {
    late()
    const unproven = await signed(), proven = await signed({ bundle: 'approved' })
    const contract = (contractId: string) => ({ id: contractId, customer_id: anna, signed_at: '2026-12-05T10:00:00Z', withdrawal_deadline_at: null, status: 'signed' })
    const offers = await listPortalWithdrawalOffers({ companyId: A, customerIds: [anna], knownCustomers: [{ id: anna, customer_type: 'private' }], today: '2027-01-20', contracts: [contract(unproven.contractId), contract(proven.contractId)] })
    expect([...offers]).toEqual([[unproven.contractId, { lastDay: '2026-12-21', review: true }]])
    await expect(submitPortalWithdrawalRequest({ companyId: A, customerIds: [noMail], contractId: unproven.contractId, actorUserId: actor })).rejects.toThrow('portal_withdrawal_contract_not_found')
    await expect(submitPortalWithdrawalRequest({ companyId: A, customerIds: [anna], contractId: unproven.contractId, actorUserId: actor })).resolves.toMatchObject({ withinDeadline: null, receiptEmail: 'queued' })
    expect((await records(unproven.contractId))[0].details.channel).toBe('portal')
    await expect(submitPortalWithdrawalRequest({ companyId: A, customerIds: [anna], contractId: proven.contractId, actorUserId: actor })).rejects.toThrow('portal_withdrawal_period_passed')
  })

  it('an unknown signing day is never an automatic refusal', () => {
    expect(assessWithdrawalRight({ status: 'active', signed_at: null, withdrawal_deadline_at: null }, { customer_type: 'private', org_number: null }, '2027-01-20', false)).toEqual({ kind: 'review', lastDay: null })
    expect(assessWithdrawalRight({ status: 'pending_signature', signed_at: null, withdrawal_deadline_at: null }, { customer_type: 'private', org_number: null }, '2027-01-20', false)).toEqual({ kind: 'none' })
  })
})

it('the bundle texts used as proof are the ones in the code', () => {
  for (const [title, body] of [[WITHDRAWAL_RIGHT_TITLE, WITHDRAWAL_RIGHT_BODY], [WITHDRAWAL_FORM_TITLE, WITHDRAWAL_FORM_BODY]]) expect(migration('20261231872000_withdrawal_information_standard_modules.sql')).toContain(hash(`${title}\n${body}`))
})
