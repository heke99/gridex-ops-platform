// r4456: PB.07, PF.01, PF.15, PF.16
import type { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { agreement, db, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { invoiceDraft, invoiceId, itemId, openInvoiceGates, ownInvoiceSeries, plan } from './helpers/productionInvoice'

// Plattformens reservadress finns, så att provet visar att den inte används.
const service = vi.hoisted(() => { process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'reserv@example.com'; return { client: null as unknown } })
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: new Proxy({}, { get: (_t, key) => (service.client as Record<string | symbol, unknown>)[key] }) }))
const partner = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('@/lib/integrations/billing/capway/client', async original => ({ ...await original<object>(), CapwayApticClient: class { createInvoices = partner.create } }))
vi.mock('@/lib/integrations/billing/capway/auth', () => ({ resolveCapwayConnectionConfig: async ({ companyId, environment }: { companyId: string; environment: string }) =>
  ({ companyId, environment, provider: 'capway_aptic', baseUrl: 'http://127.0.0.1', authMode: 'apikey', defaultPreferredChannel: 'Email', defaultPaymentProductCode: 'INVOICE', defaultPaymentCode: null, defaultPrintCode: null, defaultFormCode: null, defaultService: 'exempel', defaultFinancingMode: 'invoice_service' }) }))

vi.setConfig({ testTimeout: 60_000 })
setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120680658_shared_outbound_pause'], ['billing_underlay.export'])

/** Provet har en öppen transaktion. Varje anrop får en egen återställningspunkt, som en egen transaktion i tjänsten. */
function nested(): PGlite {
  let queue: Promise<unknown> = Promise.resolve()
  const transaction = <T>(run: (tx: unknown) => Promise<T>) => {
    const next = queue.then(async () => {
      await db.exec('savepoint service_call')
      try { const result = await run(db); await db.exec('reset role; release savepoint service_call'); return result }
      catch (error) { await db.exec('rollback to savepoint service_call; reset role'); throw error }
    })
    queue = next.catch(() => undefined)
    return next
  }
  return { transaction, query: db.query.bind(db), exec: db.exec.bind(db) } as unknown as PGlite
}

beforeEach(async () => {
  await openInvoiceGates()
  await db.exec('alter role service_role bypassrls; grant usage on schema public, extensions, auth to service_role')
  const database = nested()
  service.client = pgliteServiceClient(() => database)
  partner.create.mockReset()
  await db.exec(`update public.companies set status='active',is_active=true,invoice_export_enabled=true,support_email='kundservice@example.com' where id in ('${id(1)}','${id(2)}')`)
})

type Way = { provider: 'nordfin' | 'capway_aptic' | 'file_export'; amount: number; delivery?: 'email' | 'paper'; email?: string | null; sender?: boolean; n?: number; electronic?: boolean }
async function invoice({ provider, amount, delivery, email = 'kund@example.com', sender = true, n = 1, electronic = true }: Way) {
  await vat(n); await agreement(n, electronic); await statement(n)
  await invoiceDraft({ n, amount, provider })
  await db.exec('set session_replication_role=replica')
  await db.query(`insert into public.pricing_preview_lines(company_id,pricing_run_id,line_type,description,quantity,unit,unit_price_ex_vat,amount_ex_vat,vat_rate,vat_amount,amount_inc_vat,sort_order)
    values ($1,$2,'energy','Elförbrukning',100,'kWh',$3,$4,0.25,$5,$6,1)`, [id(n), id(n * 1000 + 301), amount * 0.008, amount * 0.8, amount * 0.2, amount])
  await db.query(`update public.customer_invoices set calculation_snapshot=$2 where id=$1`, [invoiceId(n), JSON.stringify({ schema: 'gridex_invoice_calculation_v1', invoice_delivery_method: delivery ?? null })])
  await db.query(`insert into public.billing_export_run_items(id,company_id,billing_export_run_id,customer_id,billing_underlay_id,status,invoice_email,invoice_address_snapshot) values ($1,$2,$1,$3,$4,'ready',$5,$6)`,
    [itemId(n), id(n), id(n + 20), id(n * 1000 + 201), email, JSON.stringify({ recipient: 'Syntetisk kund', email, street: 'Testvägen 2', postal_code: '22222', city: 'Teststad', country: 'SE' })])
  if (sender) await db.query(`insert into public.company_email_settings(company_id,sender_name,sender_email,sender_mode,verification_status,is_active,verified_at) values ($1,'Bolag','faktura@example.com','verified_domain','verified',true,now())`, [id(n)])
  await db.exec('set session_replication_role=origin')
  await ownInvoiceSeries(n)
  await plan(n)
}
async function approveMonth(provider: Way['provider'], n = 1) {
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  const { approveAndSendReadyInvoicesForMonth } = await import('@/lib/billing/invoiceApprovedDispatch')
  const selection = await readInvoiceApprovalSelection({ companyId: id(n), billingMonth: '2026-01', provider, environment: 'production' })
  return { selection, result: await approveAndSendReadyInvoicesForMonth({ companyId: id(n), billingMonth: '2026-01', actorUserId: id(n + 10), reviewedSelectionSha256: selection.sha256 }) }
}
const mails = async () => (await db.query<{ company_id: string; to_email: string; subject: string; html_body: string; text_body: string }>('select * from public.tenant_email_outbox')).rows
const settled = async () => (await db.query<{ delivery_status: string; delivery_method: string; delivery_reference: string }>('select delivery_status,delivery_method,delivery_reference from gridex_production_settings.settled_invoices')).rows
const tasks = async () => (await db.query<{ task_type: string }>(`select task_type from public.customer_operation_tasks where task_type like '%zero%'`)).rows.length
const status = () => value<string>('select status from public.customer_invoices where id=$1', [invoiceId(1)])

describe('nothing to pay', () => {
  it.each(['nordfin', 'capway_aptic'] as const)('%s: the company sends the whole invoice by e-mail, once, and the partner is never reached', async provider => {
    await invoice({ provider, amount: 40, delivery: 'email' })
    const { result, selection } = await approveMonth(provider)
    expect(result, JSON.stringify(result)).toMatchObject({ approved: 1, sent: 1, failed: 0 }); expect(selection.entries[0].amountToPay).toBe('0')
    expect(await status()).toBe('paid')
    const [mail, ...more] = await mails()
    expect(more).toEqual([]); expect(mail).toMatchObject({ company_id: id(1), to_email: 'kund@example.com' })
    for (const body of [mail.html_body, mail.text_body]) {
      for (const part of ['Att betala: 0,00 kr', 'Du behöver inte betala något', 'Elförbrukning', '32,00 kr', '8,00 kr', '40,00 kr', 'Produktion', '-60,00 kr', 'Sparas till nästa faktura', '20,00 kr', 'Självfakturering', 'F1-0001', 'ingen, det finns inget att betala']) expect(body).toContain(part)
      expect(body).not.toMatch(/OCR|förfallodag: ?(<\/strong>)? ?\d|betala senast|bankgiro|påminnelse|inkasso/i)
    }
    expect(await settled()).toMatchObject([{ delivery_status: 'queued', delivery_method: 'email' }])
    const { deliverWaitingSettledInvoices } = await import('@/lib/billing/settledInvoiceDelivery')
    await deliverWaitingSettledInvoices(null)
    expect(await mails()).toHaveLength(1); expect(partner.create).not.toHaveBeenCalled()
  })
  it('by post: a case with the printable invoice', async () => {
    await invoice({ provider: 'nordfin', amount: 40, delivery: 'paper' })
    expect((await approveMonth('nordfin')).result).toMatchObject({ approved: 1, sent: 1, failed: 0 })
    expect(await settled()).toMatchObject([{ delivery_status: 'task', delivery_method: 'paper' }]); expect(await tasks()).toBe(1); expect(await mails()).toEqual([])
    const { readSettledInvoice, settledInvoiceDocument } = await import('@/lib/billing/settledInvoiceDelivery')
    const document = await settledInvoiceDocument((await readSettledInvoice(id(1), invoiceId(1)))!)
    expect(document.html).toContain('Testvägen 2'); expect(document.html).toContain('Att betala: 0,00 kr')
    expect(await readSettledInvoice(id(2), invoiceId(1))).toBeNull()
  })
  it('by post, never by e-mail, when the customer has not accepted electronic self-billing', async () => {
    await invoice({ provider: 'nordfin', amount: 40, delivery: 'email', electronic: false })
    expect((await approveMonth('nordfin')).result).toMatchObject({ approved: 1, sent: 1, failed: 0 })
    expect(await settled()).toMatchObject([{ delivery_status: 'task', delivery_method: 'paper' }]); expect(await tasks()).toBe(1); expect(await mails()).toEqual([])
  })
  it('without a working address or sender: a case, so that the customer is never left without', async () => {
    await invoice({ provider: 'nordfin', amount: 40, delivery: 'email', email: null })
    await approveMonth('nordfin')
    expect(await settled()).toMatchObject([{ delivery_status: 'task', delivery_method: 'email' }]); expect(await tasks()).toBe(1)
  })
  it('without a sender: a case, and a sender that comes back later is not used twice', async () => {
    await invoice({ provider: 'nordfin', amount: 40, delivery: 'email', sender: false })
    await approveMonth('nordfin')
    expect(await settled()).toMatchObject([{ delivery_status: 'task' }]); expect(await tasks()).toBe(1); expect(await mails()).toEqual([])
  })
  it('never uses the address of the platform, even when the company allows a fallback', async () => {
    await invoice({ provider: 'nordfin', amount: 40, delivery: 'email', sender: false })
    await db.query(`insert into public.company_email_settings(company_id,sender_name,sender_email,sender_mode,verification_status,is_active,fallback_allowed) values ($1,'Bolag','faktura@example.com','fallback_platform_sender','not_started',true,true)`, [id(1)])
    await approveMonth('nordfin')
    expect(await settled()).toMatchObject([{ delivery_status: 'task', delivery_method: 'email' }]); expect(await mails()).toEqual([]); expect(await tasks()).toBe(1)
  })
  it('without a number series: a case and an open invoice that can be settled later', async () => {
    await invoice({ provider: 'nordfin', amount: 40, delivery: 'email' })
    await db.query('delete from public.company_number_sequences where company_id=$1', [id(1)])
    const { result } = await approveMonth('nordfin')
    expect(result).toMatchObject({ approved: 1, sent: 0, failed: 1 }); expect(result.errors[0].error).toContain('nummerserie'); expect(await status()).toBe('draft')
    expect(await value<number>(`select count(*)::int from public.customer_data_tasks where task_type='invoice_review_required' and customer_id=$1`, [id(21)])).toBe(1)
    await ownInvoiceSeries(1)
    expect((await approveMonth('nordfin')).result).toMatchObject({ approved: 0, sent: 1, failed: 0 }); expect(await mails()).toHaveLength(1)
  })
  it('stays in the company file for a company that sends its own invoices', async () => {
    await invoice({ provider: 'file_export', amount: 40, delivery: 'email' })
    expect((await approveMonth('file_export')).result).toMatchObject({ approved: 1, sent: 0, failed: 0 })
    expect(await settled()).toEqual([]); expect(await status()).toBe('draft'); expect(await mails()).toEqual([])
  })
})

describe('an amount to pay', () => {
  it('okänd moms före sändning lämnar ett enda ärende och inget avslag från partnern', async () => {
    await invoice({ provider: 'capway_aptic', amount: 1000, delivery: 'email' })
    await db.exec('set session_replication_role=replica')
    await db.query('update public.pricing_preview_lines set vat_rate=0.249 where company_id=$1', [id(1)])
    await db.exec('set session_replication_role=origin')
    for (let attempt = 0; attempt < 2; attempt++) {
      const { result } = await approveMonth('capway_aptic')
      expect(result, JSON.stringify(result)).toMatchObject({ sent: 0, failed: 1 })
    }
    const cases = (await db.query(`select company_id, customer_id, task_type from public.customer_operation_tasks
      where task_type in ('capway_vat_review','production_invoice_refused')`)).rows
    expect(cases).toEqual([{ company_id: id(1), customer_id: id(21), task_type: 'capway_vat_review' }])
    expect(partner.create).not.toHaveBeenCalled()
    expect(await mails()).toEqual([])
  })
  it('sparar avstämningen utan att spara ett fakturasvar', async () => {
    await invoice({ provider: 'capway_aptic', amount: 1000, delivery: 'email' })
    const { saveCapwayStatusReceipt } = await import('@/lib/integrations/billing/capway/statusReceipt')
    await saveCapwayStatusReceipt({ companyId: id(1), actorUserId: id(11), itemId: itemId(1), environment: 'test',
      storedInvoice: 'unpaid', storedFinance: 'service', observedInvoice: 'paid', observedFinance: 'service', unavailable: [] })
    const rows = (await db.query(`select company_id, actor_user_id, entity_id, metadata from public.audit_logs
      where action='capway_status_reconciled'`)).rows
    expect(rows).toMatchObject([{ company_id: id(1), actor_user_id: id(11), entity_id: itemId(1),
      metadata: { outcome: 'different', observedInvoice: 'paid', storedInvoice: 'unpaid', environment: 'test' } }])
  })
  it('is approved with the deduction and waits for the partner file; the selection hash covers the amount', async () => {
    await invoice({ provider: 'nordfin', amount: 1000, delivery: 'email' })
    const { result, selection } = await approveMonth('nordfin')
    expect(result, JSON.stringify(result)).toMatchObject({ approved: 1, sent: 0, failed: 0 })
    expect(selection.entries[0]).toMatchObject({ amountIncVat: '1000', amountToPay: '940' }); expect(await status()).toBe('draft'); expect(await mails()).toEqual([])
  })
  // Med ett okänt svar efter att sändningen har börjat ska partnern tillfrågas. Fakturan har då samma läge för kunden.
  it.each([['before it was accepted', false], ['after the sending had begun', true]])('refused by the partner %s: an urgent case, and the balance is unchanged', async (_when, begun) => {
    const { CapwayApiError } = await import('@/lib/integrations/billing/capway/client')
    partner.create.mockImplementation(async (_payload: unknown, _key: string, begin: (body: string) => Promise<void>) => {
      if (begun) await begin('{}')
      throw new CapwayApiError({ message: 'Okänd rad', httpStatus: 400 })
    })
    await invoice({ provider: 'capway_aptic', amount: 1000, delivery: 'email' })
    const before = await value('select gridex_production_settings.credit_balance_v1($1,$2)', [id(1), id(21)])
    const { result } = await approveMonth('capway_aptic')
    expect(result, JSON.stringify(result)).toMatchObject({ approved: 1, sent: 0, failed: 1 }); expect(partner.create).toHaveBeenCalledTimes(1); expect(await status()).toBe(begun ? 'draft' : 'failed')
    expect(await value(`select count(*)::int from public.customer_operation_tasks where task_type='production_invoice_refused' and priority='urgent' and customer_id=$1`, [id(21)])).toBe(1)
    expect(await value('select gridex_production_settings.credit_balance_v1($1,$2)', [id(1), id(21)])).toBe(before)
  })
  it('one company with failing rows does not stop another, and a person takes over after five tries', async () => {
    await invoice({ provider: 'nordfin', amount: 40, delivery: 'email' }); await invoice({ provider: 'nordfin', amount: 40, delivery: 'email', email: 'annan@example.com', n: 2 })
    // Bolagets kö tar inte emot brevet. Fakturan är ändå reglerad och väntar på leverans.
    await db.exec(`create function pg_temp.stop() returns trigger language plpgsql as 'begin raise exception ''kön svarar inte''; end'; create trigger zz_stop before insert on public.tenant_email_outbox for each row execute function pg_temp.stop()`)
    for (const n of [1, 2]) await approveMonth('nordfin', n)
    await db.exec(`drop trigger zz_stop on public.tenant_email_outbox; create trigger zz_stop before insert on public.tenant_email_outbox for each row when (new.company_id='${id(1)}') execute function pg_temp.stop()`)
    const { deliverWaitingSettledInvoices } = await import('@/lib/billing/settledInvoiceDelivery')
    expect(await deliverWaitingSettledInvoices(null)).toEqual({ delivered: 1, waiting: 1 }); expect((await mails()).map(m => m.company_id)).toEqual([id(2)])
    for (let i = 0; i < 4; i += 1) await deliverWaitingSettledInvoices(null)
    expect(await deliverWaitingSettledInvoices(null)).toEqual({ delivered: 0, waiting: 0 }); expect(await tasks()).toBe(1)
    expect(await value('select delivery_status from gridex_production_settings.settled_invoices where company_id=$1', [id(1)])).toBe('task')
  })
  it('stops when the production has changed after the plan', async () => {
    await invoice({ provider: 'nordfin', amount: 1000 })
    await db.query(`update gridex_production_settings.invoice_offsets set sha256=repeat('e',64) where invoice_id=$1`, [invoiceId(1)])
    const { result } = await approveMonth('nordfin')
    expect(result).toMatchObject({ approved: 0, failed: 1, errors: [{ error: 'Produktionen har räknats om. Förbered fakturan igen.' }] })
  })
  it('two companies keep their own customers and mail', async () => {
    await invoice({ provider: 'nordfin', amount: 40, delivery: 'email' }); await invoice({ provider: 'nordfin', amount: 40, delivery: 'email', email: 'annan@example.com', n: 2 })
    await approveMonth('nordfin', 1); await approveMonth('nordfin', 2)
    expect((await mails()).map(m => [m.company_id, m.to_email]).sort()).toEqual([[id(1), 'kund@example.com'], [id(2), 'annan@example.com']])
  })
})
