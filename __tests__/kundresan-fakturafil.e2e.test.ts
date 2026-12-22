// F22: fakturor som lämnas till Nordfin i en fil. De utfärdas när personalen bekräftar att filen är skickad, aldrig av en avvisad fil,
// och fungerar sedan som varje annan faktura: Mina sidor, sparad kopia, kredit, omfakturering, bevakning, månadslåsning och ånger.
// Vad som simuleras står överst i kundresan.e2e.test.ts. Här dessutom, märkt "FÖR HAND": en äldre fil och ett ångerärende.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startJourney, type Journey } from './helpers/kundresan/resa'
import type { Company } from './helpers/kundresan/bolag'
import { activeCompany, creditInvoice, registerSigned, startSupply } from './helpers/kundresan/stationer'
import { receiveDays, type Supply } from './helpers/kundresan/ediel'
import { answerFile, connectInvoicing, createFile, deliverFile, downloadFile, invoiceMonth, invoices, invoiceUnderlays, lockSpotMonth, rebill } from './helpers/kundresan/faktura'

describe('fakturafilen till Nordfin', () => {
  let j: Journey, company: Company, supply: Supply, fileId = ''
  const today = '2027-03-03'
  const sentToday = { decision: 'delivered' as const, delivered_on: today }
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { supabaseService } = await import('@/lib/supabase/service')
    return (supabaseService as unknown as { rpc(n: string, a: unknown): Promise<{ data: unknown; error: { message: string } | null }> }).rpc(name, args)
  }
  const reconcile = async () => (await import('@/lib/billing/invoiceFileReconciliation')).runInvoiceFileReconciliation()
  const locks = () => j.stack.query(`select billing_year, billing_month from public.billing_period_locks where company_id = $1 and status in ('locked', 'exported') order by 1, 2`, [company.companyId])
  const byHand = (sql: string) => j.stack.query(`do $do$ begin perform set_config('session_replication_role', 'replica', true); ${sql} end $do$`)

  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z')
    const { company: active, offers } = await activeCompany(j)
    company = active
    await registerSigned(j, company, offers, 'private')
    supply = await startSupply(j, company, 'private')
    await j.stack.setClock(`${today}T08:00:00Z`)
    await receiveDays(supply, 2027, 2, [26, 27, 28])
    await connectInvoicing(j, company)
    await lockSpotMonth(company, '2027-02');
    ({ fileId } = await invoiceMonth(j, company, '2027-02'))
    await j.stack.failures()
  }, 500_000)
  afterAll(async () => { await j?.stack.close() })

  it('en fil som inte är hämtad, fel dag, fel bolag eller fel person utfärdar ingenting', async () => {
    expect(await answerFile(j, company, fileId, sentToday)).toMatchObject({ status: 'error', message: expect.stringContaining('har inte hämtats än') })
    expect((await downloadFile(j, company, fileId)).status).toBe(200)
    for (const day of ['2027-03-02', '2027-03-04']) expect(await answerFile(j, company, fileId, { ...sentToday, delivered_on: day })).toMatchObject({ status: 'error', message: expect.stringContaining('före dagen filen skapades') })
    const args = { p_company_id: company.companyId, p_file_id: fileId, p_actor_user_id: company.staff, p_delivered_on: today }
    expect((await rpc('gridex_confirm_invoice_file_delivered_v1', { ...args, p_actor_user_id: randomUUID() })).error?.message).toBe('invoice_file_outcome_forbidden')
    expect((await rpc('gridex_confirm_invoice_file_delivered_v1', { ...args, p_company_id: randomUUID() })).error?.message).toBe('invoice_file_outcome_forbidden')
    expect((await rpc('gridex_confirm_invoice_file_delivered_v1', { ...args, p_file_id: randomUUID() })).error?.message).toBe('invoice_file_not_found')
    const [grants] = await j.stack.query(`select bool_or(has_function_privilege(r, p.oid, 'execute')) as execute, bool_or(has_table_privilege(r, 'public.invoice_export_file_outcomes', 'select')) as read
      from unnest(array['anon', 'authenticated']) r, pg_proc p where p.proname in ('gridex_confirm_invoice_file_delivered_v1', 'gridex_reject_invoice_file_v1', 'gridex_repair_delivered_invoice_files_v1')`)
    expect(grants).toEqual({ execute: false, read: false })
    expect(await invoices(j, supply)).toMatchObject([{ status: 'draft', issued_at: null }])
    await j.stack.failures()
  }, 60_000)

  it('en avvisad fil utfärdar ingenting, lämnas inte ut igen och släpper fakturorna till en ny fil', async () => {
    const rejected = fileId
    expect(await answerFile(j, company, rejected, { decision: 'rejected', reason: '' })).toMatchObject({ status: 'error' })
    expect(await answerFile(j, company, rejected, { decision: 'rejected', reason: 'Fel format hos Nordfin' })).toMatchObject({ status: 'success', message: expect.stringContaining('1 faktura kan läggas i en ny fil') })
    expect(await invoices(j, supply)).toMatchObject([{ status: 'draft', issued_at: null }])
    expect(await answerFile(j, company, rejected, sentToday)).toMatchObject({ status: 'error', message: expect.stringContaining('avvisad') })
    expect(await downloadFile(j, company, rejected)).toMatchObject({ status: 409, body: expect.stringContaining('avvisad') });
    ({ fileId } = await createFile(j, company, '2027-02', 1))
    expect(fileId).not.toBe(rejected)
    // Den avvisade filen kan inte heller utfärda fakturan nu när den ligger i en ny fil.
    expect(await answerFile(j, company, rejected, sentToday)).toMatchObject({ status: 'error' })
    const { listUnconfirmedInvoiceFiles } = await import('@/lib/billing/invoiceFileOutcome')
    expect(await listUnconfirmedInvoiceFiles(company.companyId)).toMatchObject([{ id: fileId, rowCount: 1 }])
    expect(await listUnconfirmedInvoiceFiles(randomUUID())).toEqual([])
    await j.stack.failures()
  }, 60_000)

  it('stämmer en faktura inte med filen utfärdas ingen', async () => {
    expect((await downloadFile(j, company, fileId)).status).toBe(200)
    await byHand(`update public.customer_invoices set amount_inc_vat = amount_inc_vat + 1 where company_id = '${company.companyId}';`)
    expect(await answerFile(j, company, fileId, sentToday)).toMatchObject({ status: 'error', message: expect.stringMatching(/stämmer inte längre.*Det gäller faktura KR-/) })
    expect(await j.stack.query('select 1 from public.invoice_export_file_outcomes where outcome = $1', ['delivered'])).toEqual([])
    await byHand(`update public.customer_invoices set amount_inc_vat = amount_inc_vat - 1 where company_id = '${company.companyId}';`)
    await j.stack.failures()
  }, 60_000)

  it('bekräftad fil utfärdar fakturan en gång, med filens uppgifter', async () => {
    expect(await answerFile(j, company, fileId, sentToday)).toMatchObject({ status: 'success', message: expect.stringContaining('1 faktura är nu utfärdad') })
    const [file] = await j.stack.query<{ row: Record<string, unknown> }>('select rows->0 as row from public.invoice_export_files where id = $1', [fileId])
    const [invoice] = await invoices(j, supply)
    expect(invoice).toMatchObject({ status: 'sent', due_date: file.row.due_date, invoice_number: file.row.invoice_number })
    expect(invoice.issued_at!.slice(0, 10)).toBe(file.row.invoice_date)
    const [item] = await j.stack.query(`select i.status, i.provider_status, i.sent_at is not null as sent, r.status as run, (select count(*)::int from public.customer_invoice_lines l where l.invoice_id = $2) > 0 as lines
      from public.invoice_export_items i join public.invoice_export_runs r on r.id = i.export_run_id where i.export_file_id = $1`, [fileId, invoice.id])
    expect(item).toEqual({ status: 'sent', provider_status: 'file_delivered', sent: true, run: 'sent', lines: true })
    // Samma besked igen, och ett avvisande efteråt, ändrar ingenting.
    expect(await answerFile(j, company, fileId, sentToday)).toMatchObject({ status: 'success' })
    expect(await answerFile(j, company, fileId, { decision: 'rejected', reason: 'Nordfin sa nej senare' })).toMatchObject({ status: 'error', message: expect.stringContaining('redan markerad som skickad') })
    expect(await invoices(j, supply)).toEqual([invoice])
    expect(await j.stack.query(`select event_type from public.domain_events where company_id = $1 and event_type = 'invoice.sent'`, [company.companyId])).toHaveLength(1)
    const { listInvoiceReviewRows } = await import('@/lib/billing/invoiceReviewData')
    expect(await listInvoiceReviewRows({ companyId: company.companyId, billingMonth: '2027-02', activePath: { provider: 'nordfin', environment: 'test' } })).toMatchObject([{ status: 'sent', statusLabel: 'Skickad' }])
    await j.stack.failures()
  }, 60_000)

  it('fakturan finns på Mina sidor, får en sparad kopia och räknas i fakturabevakningen', async () => {
    const [invoice] = await invoices(j, supply)
    const { getPortalInvoiceDetail, listPortalInvoices } = await import('@/lib/customer-portal/db')
    const context = { companyId: company.companyId, customerIds: [supply.customerId] }
    expect(await listPortalInvoices(context as never)).toMatchObject([{ id: invoice.id }])
    expect((await getPortalInvoiceDetail(context, invoice.id)).invoice).toMatchObject({ id: invoice.id, due_date: invoice.due_date })
    const { listMissingInvoiceCopies } = await import('@/lib/billing/savedInvoiceCopy')
    expect(await listMissingInvoiceCopies(company.companyId, new Date('2027-03-01'))).toMatchObject([{ kind: 'invoice', documentId: invoice.id }])
    const { saveMissingInvoiceCopies } = await import('@/lib/customer-portal/invoicePdfCopyResponse')
    await saveMissingInvoiceCopies(company.companyId, new Date())
    expect(await listMissingInvoiceCopies(company.companyId, new Date('2027-03-01'))).toEqual([])
    // Bevakningen av fakturor räknar bara produktion: samma faktura prövas som produktion.
    const issued = async () => (await j.stack.query<{ issued: boolean }>(`select public.gridex_final_invoice_is_issued_v1($1, $2, $3, null, '2027-02-28') as issued`, [company.companyId, supply.customerId, supply.contractId]))[0].issued
    await byHand(`update public.invoice_export_items set environment = 'production' where company_id = '${company.companyId}';`)
    expect(await issued()).toBe(true)
    await byHand(`update public.invoice_export_items set environment = 'test' where company_id = '${company.companyId}';`)
    expect(await issued()).toBe(false)
    await j.stack.failures()
  }, 60_000)

  it('månaden låses när den är slut och skickad, men aldrig av enbart en omfakturering', async () => {
    expect(await reconcile()).toMatchObject({ status: 'completed', period: { locked: 1 } })
    expect(await locks()).toEqual([{ billing_year: 2027, billing_month: 2 }])
    const [invoice] = await invoices(j, supply)
    expect(await creditInvoice(j, company, invoice.id)).toMatchObject({ status: 201 })
    const [next] = await rebill(j, company, invoice.id)
    expect(next.month).toBe('2027-03')
    const file = await invoiceUnderlays(j, company, next.month, [next.underlayId])
    expect(await deliverFile(j, company, file.fileId)).toMatchObject({ status: 'success' })
    expect(await reconcile()).toMatchObject({ status: 'completed', period: { locked: 0, incomplete: 1 } })
    await j.stack.setClock('2027-04-02T08:00:00Z')
    // Mars är slut, men kundens ordinarie underlag för mars saknas.
    await byHand(`update gridex_invoice_file_archive.period_reconciliations set status = 'pending' where company_id = '${company.companyId}' and file_id = '${file.fileId}';`)
    await reconcile()
    expect(await locks()).toEqual([{ billing_year: 2027, billing_month: 2 }])
    expect(await j.stack.failures()).toEqual([])
  }, 120_000)

  it('en äldre fil som är bokförd som skickad får sina fakturor utfärdade av jobbet, en obekräftad fil inte', async () => {
    const before = (await invoices(j, supply)).at(-1)!
    // FÖR HAND: fakturan står kvar som utkast fast posten är skickad.
    await byHand(`update public.customer_invoices set status = 'draft', issued_at = null where id = '${before.id}';`)
    expect(await reconcile()).toMatchObject({ repair: { files: 1, invoices: 1, failed: 0 } })
    expect((await invoices(j, supply)).at(-1)).toMatchObject({ id: before.id, status: 'sent', issued_at: before.issued_at, due_date: before.due_date })
    expect(await reconcile()).toMatchObject({ repair: { files: 0, invoices: 0, failed: 0 } })
    // FÖR HAND: en väntande post är ingen bekräftelse.
    await byHand(`update public.customer_invoices set status = 'draft', issued_at = null where id = '${before.id}'; update public.invoice_export_items set status = 'pending' where id = (select invoice_export_item_id from public.customer_invoices where id = '${before.id}');`)
    expect(await reconcile()).toMatchObject({ repair: { files: 0, invoices: 0 } })
    expect((await invoices(j, supply)).at(-1)).toMatchObject({ status: 'draft' })
    await byHand(`update public.customer_invoices set status = 'sent', issued_at = '${before.issued_at}' where id = '${before.id}'; update public.invoice_export_items set status = 'sent' where id = (select invoice_export_item_id from public.customer_invoices where id = '${before.id}');`)
    await j.stack.failures()
  }, 60_000)

  it('efter en ånger får personalen en uppgift att kreditera filfakturan, och krediten betalas ut', async () => {
    const invoice = (await invoices(j, supply)).at(-1)!
    // FÖR HAND: ärendet. Beslutet om ersättningen tas av den riktiga funktionen.
    await j.stack.query(`insert into public.customer_cases(company_id, customer_id, customer_contract_id, case_type, status, title, withdrawal_requested_at, metadata) values ($1, $2, $3, 'withdrawal', 'action_required', 'Ånger', now(), '{}')`,
      [company.companyId, supply.customerId, supply.contractId])
    const decided = await rpc('gridex_decide_withdrawal_settlement_v1', { p_company_id: company.companyId, p_customer_id: supply.customerId, p_contract_id: supply.contractId, p_decision: 'none', p_reason: 'Kunden bad inte om leverans under ångerfristen', p_actor_user_id: company.staff })
    expect(decided.error).toBeNull()
    const tasks = () => j.stack.query(`select title, metadata->>'sourceId' as invoice from public.customer_operation_tasks where company_id = $1 and task_type = 'invoice_correction_manual' and status = 'open'`, [company.companyId])
    expect(await tasks()).toEqual([{ title: `Kreditera efter ånger: faktura ${invoice.invoice_number}`, invoice: invoice.id }])
    expect(await creditInvoice(j, company, invoice.id)).toMatchObject({ status: 201 })
    // Avtalet är avslutat, så ingen kommande faktura finns att dra av krediten på.
    await byHand(`update public.customer_contracts set status = 'cancelled' where id = '${supply.contractId}';`)
    expect((await rpc('gridex_open_credit_refund_tasks_v1', { p_company_id: company.companyId })).error).toBeNull()
    const [refund] = await j.stack.query<{ total: string }>('select coalesce(sum(amount_inc_vat), 0)::text as total from public.customer_refunds where company_id = $1', [company.companyId])
    expect(Number(refund.total)).toBeGreaterThan(0)
  }, 60_000)
})
