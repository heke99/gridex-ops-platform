// r4456: NY.65, NY.64, PF.18, PB.13, NY.57
// En kund utan inloggning får specifikationen av en person. Databasen är riktig, bara mejlutskicket är låtsat.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { agreement, db, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { approveInvoice, groupDraft, invoiceDraft, invoiceId, itemId, openInvoiceGates, plan, refused } from './helpers/productionInvoice'

const io = vi.hoisted(() => ({ sender: 'verified_domain' as string | null, mails: [] as Array<Record<string, string>>, breakAfterQueue: false, companies: [] as string[], held: 0 }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: Record<string, unknown>) => {
    if (name === 'ediel_mark_production_specification_v1') { io.held = await value<number>(`select count(*)::int from public.automation_locks where lock_key=$1`, [`production-specification:${args.p_company_id}:${args.p_item_id}`]) }
    if (name === 'ediel_mark_production_specification_v1' && io.breakAfterQueue) { io.breakAfterQueue = false; return { data: null, error: { message: 'avbrott' } } }
    const keys = Object.keys(args)
    await db.exec('savepoint rpc')
    try { return { data: (await db.query<{ v: unknown }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) v`, keys.map(key => args[key] && typeof args[key] === 'object' && !Array.isArray(args[key]) ? JSON.stringify(args[key]) : args[key]))).rows[0].v, error: null } }
    catch (error) { await db.exec('rollback to savepoint rpc'); return { data: null, error: { message: (error as Error).message } } }
  },
  from: (table: string) => {
    const where: unknown[] = []
    const q = { select: () => q, order: () => q, eq: (_: string, v: unknown) => { where.push(v); return q }, range: async () => ({ data: io.companies.map(id => ({ id })), error: null }),
      limit: async () => ({ data: (await db.query(`select id from public.${table} where company_id=$1 and communication_log_id=$2`, where)).rows, error: null }) }
    return q
  },
} }))
vi.mock('@/lib/tenant/governance', () => ({ getCompanyById: async (company: string) => ({ id: company, name: company === id(1) ? 'Elbolaget Ett' : 'Elbolaget Två', legal_name: null, support_email: 'kundtjanst@example.test' }) }))
vi.mock('@/lib/email/companyEmailSettings', () => ({ getEffectiveSender: async () => { if (!io.sender) throw new Error('Bolaget saknar avsändare'); return { mode: io.sender, from: 'El <el@example.test>', senderEmail: 'el@example.test', replyTo: null } } }))
vi.mock('@/lib/email/communicationLogs', () => ({
  findCommunicationLogByIdempotencyKey: async (company: string, key: string) => (await db.query('select id from public.communication_logs where company_id=$1 and idempotency_key=$2', [company, key])).rows[0] ?? null,
  createCommunicationLog: async (log: Record<string, string>) => (await db.query(`insert into public.communication_logs(company_id,customer_id,channel,recipient_email,status,idempotency_key) values ($1,$2,'email',$3,'queued',$4) returning id`, [log.companyId, log.customerId, log.recipientEmail, log.idempotencyKey])).rows[0],
}))
vi.mock('@/lib/email/emailOutbox', () => ({ enqueueTenantEmail: async (mail: Record<string, string>) => {
  io.mails.push(mail)
  await db.query(`insert into public.tenant_email_outbox(company_id,customer_id,communication_log_id,email_type,to_email,from_email,subject,html_body,status) values ($1,$2,$3,$4,$5,$6,$7,$8,'queued')`, [mail.companyId, mail.customerId, mail.communicationLogId, mail.emailType, mail.to, mail.from, mail.subject, mail.html])
} }))
import { runProductionSpecifications } from '@/lib/production/finalPayouts'
import { markSpecificationPosted, openSpecification, readSpecifications, sendSpecification, specificationDocument, specificationEmail, specificationErrorText } from '@/lib/production/specification'

setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120660001_production_settings_balance_payouts'], ['billing_underlay.export', 'billing_underlay.read', 'customers.read', 'billing.settings.manage'])
const raw = async (sql: string, params: unknown[] = []) => { await db.exec('set session_replication_role=replica'); try { return await db.query(sql, params) } finally { await db.exec('set session_replication_role=origin').catch(() => undefined) } }
const scope = (n = 1) => ({ companyId: id(n), actorUserId: id(n + 10) })
const run = (n = 1) => value<{ created: number; closed: number }>('select public.ediel_run_production_specifications_v1($1)', [id(n)])
const tasks = async (n = 1) => (await db.query<{ status: string; title: string; metadata: Record<string, unknown> }>(`select status,title,metadata from public.customer_operation_tasks where company_id=$1 and task_type='production_specification' order by created_at,id`, [id(n)])).rows
const outbox = (status: string, n = 1) => raw('update public.tenant_email_outbox set status=$2 where company_id=$1', [id(n), status])
/** Fakturan med produktion, godkänd men inte skickad. */
async function approved(n = 1, email: string | null = 'kund@example.test', consent = true) {
  await vat(n); await agreement(n, consent); await statement(n); await invoiceDraft({ n }); await plan(n); await approveInvoice(n)
  await raw(`update public.invoice_export_items set metadata=jsonb_set(metadata,'{approval,invoice_snapshot,distribution}',$2) where id=$1`, [itemId(n), JSON.stringify({ invoice_address_snapshot: { email, recipient: 'Anna & Bo', street: 'Provgatan 1', postal_code: '111 11', city: 'Provstad' } })])
}
const sent = (n = 1, status = 'sent') => raw('update public.customer_invoices set status=$2,invoice_number=$3 where id=$1', [invoiceId(n), status, `F${n}`])
const portal = (more = '', n = 1) => raw(`insert into public.customer_portal_accounts(company_id,customer_id,user_id,match_method,status,is_active) values ($1,$2,$3,'prov',${more || "'active',true"})`, [id(n), id(n + 20), id(n + 10)])
beforeEach(async () => { await openInvoiceGates(); Object.assign(io, { sender: 'verified_domain', mails: [], breakAfterQueue: false, companies: [id(1), id(2)] }) })

describe('uppgiften om specifikationen', () => {
  it('kommer en gång när fakturan är skickad, och inget mejl går av sig självt', async () => {
    await approved(); expect(await run()).toMatchObject({ created: 0 })
    await sent(); expect(await runProductionSpecifications()).toEqual({ companies: 2, failed: 0, created: 1, closed: 0 }); expect(await run()).toMatchObject({ created: 0, closed: 0 })
    expect(await tasks()).toMatchObject([{ status: 'open', title: 'Skicka specifikationen till kunden', metadata: { invoiceId: invoiceId(1), billingMonth: '2026-01' } }]); expect(await tasks(2)).toEqual([])
    expect(io.mails).toEqual([]); expect(await value('select count(*)::int from public.tenant_email_outbox')).toBe(0)
  })
  it('kommer inte för testfakturor, eller fakturor på 0 kr som bolaget skickar själv', async () => {
    await approved(); await sent(); await raw(`update public.invoice_export_items set environment='test' where id=$1`, [itemId(1)]); expect(await run()).toMatchObject({ created: 0 })
    await approved(2); await sent(2)
    await raw(`insert into gridex_production_settings.settled_invoices(company_id,invoice_id,customer_id,invoice_number,environment,issued_on,settled_by) values ($1,$2,$3,'F2','production','2026-02-01',$4)`, [id(2), invoiceId(2), id(22), id(12)])
    expect(await run(2)).toMatchObject({ created: 0 }); await raw('delete from gridex_production_settings.settled_invoices')
    expect(await run(2)).toMatchObject({ created: 1 })
  })
  it('kommer inte när kunden kan logga in, och stängs när kunden får inloggning', async () => {
    await approved(); await sent(); await portal(); expect(await run()).toMatchObject({ created: 0 })
    // Ett avstängt konto, ett konto utan inloggning och ett annat bolags konto räknas inte.
    await raw(`update public.customer_portal_accounts set is_active=false`); expect(await run()).toMatchObject({ created: 1 })
    await raw(`update public.customer_portal_accounts set is_active=true,user_id=null`); expect(await run()).toMatchObject({ closed: 0 })
    await raw(`update public.customer_portal_accounts set user_id=$1,company_id=$2`, [id(11), id(2)]); expect(await run()).toMatchObject({ closed: 0 })
    await raw(`update public.customer_portal_accounts set company_id=$1`, [id(1)]); expect(await run()).toMatchObject({ created: 0, closed: 1 })
    expect(await tasks()).toMatchObject([{ status: 'completed', metadata: { closedBy: 'portal' } }])
  })
  it('gäller också samlingsfakturor, med kundens faktura-e-post', async () => {
    await vat(1); await agreement(1); await statement(); const group = await groupDraft(); await plan()
    await raw('update gridex_production_settings.invoice_offsets set frozen_at=now(),frozen_by=$1', [id(11)]); await raw(`update public.customer_invoices set status='issued' where id=$1`, [group]); await raw(`update public.customers set invoice_email='samling@example.test' where id=$1`, [id(21)])
    expect(await run()).toMatchObject({ created: 1 }); expect((await readSpecifications(scope())).rows).toMatchObject([{ invoiceId: group, email: 'samling@example.test' }])
  })
})

describe('bilagan och knappen', () => {
  it('visar samma specifikation som Mina sidor och skickar ett mejl även vid dubbeltryck', async () => {
    await approved(); await sent(); await run()
    const row = (await openSpecification(scope(), invoiceId(1)))!, document = await specificationDocument(row)
    expect(document.subject).toBe('Specifikation av din elproduktion till faktura F1, Elbolaget Ett'); expect(document.html).toContain('Självfakturering'); expect(document.html).toContain('Anna &amp; Bo<br>Provgatan 1<br>111 11 Provstad'); expect(document.text).toContain('Det här är inget du ska betala.')
    expect(await sendSpecification(scope(), invoiceId(1))).toMatchObject({ sent: true, message: expect.stringContaining('lagd för utskick') })
    expect(await sendSpecification(scope(), invoiceId(1))).toEqual({ sent: true, message: 'Mejlet är redan på väg.' })
    expect(io.mails).toHaveLength(1); expect(io.mails[0]).toMatchObject({ companyId: id(1), customerId: id(21), to: 'kund@example.test', from: 'El <el@example.test>', subject: document.subject })
    // Uppgiften stängs först när mejlet är skickat.
    await run(); expect(await tasks()).toMatchObject([{ status: 'in_progress' }]); await outbox('sent'); expect(await run()).toMatchObject({ closed: 1 })
    expect(await tasks()).toMatchObject([{ status: 'completed', metadata: { closedBy: 'email' } }]); expect(await sendSpecification(scope(), invoiceId(1))).toMatchObject({ message: 'Uppgiften är redan klar.' }); expect(io.mails).toHaveLength(1)
    expect(await value(`select count(*)::int from public.audit_logs where company_id=$1 and action='production_specification.email' and actor_user_id=$2`, [id(1), id(11)])).toBe(1)
  })
  it('skickar inte igen efter ett avbrott, men ett nytt mejl efter ett misslyckat', async () => {
    await approved(); await sent(); await run(); io.breakAfterQueue = true
    await expect(sendSpecification(scope(), invoiceId(1))).rejects.toThrow('avbrott'); expect(await tasks()).toMatchObject([{ status: 'open' }])
    // Mejlet ligger redan i kön, så det går inte att också markera brevet.
    expect(await refused(() => markSpecificationPosted(scope(), invoiceId(1)))).toBe('production_specification_email_waiting')
    await sendSpecification(scope(), invoiceId(1)); expect(io.mails).toHaveLength(1)
    expect(await refused(() => markSpecificationPosted(scope(), invoiceId(1)))).toBe('production_specification_email_waiting')
    await outbox('failed'); await run(); expect((await readSpecifications(scope())).rows).toMatchObject([{ emailState: 'failed', emailLogId: null, tries: 1 }])
    await sendSpecification(scope(), invoiceId(1)); expect(io.mails).toHaveLength(2)
    await outbox('delivery_uncertain'); await run(); expect(await sendSpecification(scope(), invoiceId(1))).toMatchObject({ sent: false }); expect(io.mails).toHaveLength(2)
    await markSpecificationPosted(scope(), invoiceId(1)); expect(await tasks()).toMatchObject([{ status: 'completed', metadata: { closedBy: 'paper' } }])
  })
  it('hänvisar till utskrift utan giltig adress, vid papper och utan egen avsändare', async () => {
    expect(specificationEmail({ paperOnly: false, method: 'paper', email: 'kund@example.test' })).toBeNull(); expect(specificationEmail({ paperOnly: false, method: null, email: 'fel' })).toBeNull()
    await approved(1, null); await sent(); await run(); expect(await sendSpecification(scope(), invoiceId(1))).toMatchObject({ sent: false, message: expect.stringContaining('skicka den med post') })
    await approved(2); await sent(2); await run(2)
    for (const mode of ['platform_fallback', null]) { io.sender = mode; expect(await sendSpecification(scope(2), invoiceId(2))).toMatchObject({ sent: false, message: expect.stringContaining('ingen egen godkänd avsändare') }) }
    expect(io.mails).toEqual([]); expect(await tasks()).toMatchObject([{ status: 'open' }])
    expect(await markSpecificationPosted(scope(), invoiceId(1))).toContain('skickad med post'); expect(await markSpecificationPosted(scope(), invoiceId(1))).toBe('Uppgiften är redan klar.')
  })
})

describe('självfaktura utan godkänd elektronisk faktura', () => {
  const documents = async (n = 1) => (await db.query<{ id: string; document: { objectionUntil: string; issuedOn: string } }>('select id,document from gridex_production_settings.self_billing_documents where company_id=$1 order by sequence_number', [id(n)])).rows
  const deliveries = async () => (await db.query('select document_id,method,recorded_by from gridex_production_settings.self_billing_deliveries')).rows
  const card = async () => (await value<{ documents: Array<{ objectionUntil: string | null; objectionInstructions: string; sentOn?: string }> }>('select public.ediel_self_billing_card_v1($1,$2,$3)', [id(1), id(11), id(21)])).documents[0]
  const portalView = async () => (await value<{ documents: Array<{ objectionUntil: string | null }> }>('select public.gridex_read_portal_production_v1($1,$2)', [id(1), id(21)])).documents[0]
  it('går bara på papper även när kunden kan logga in, och tiden att invända räknas från dagen den skickas', async () => {
    await approved(1, 'kund@example.test', false); await sent(); await portal(); expect(await run()).toMatchObject({ created: 1 }); expect(await run()).toMatchObject({ created: 0, closed: 0 })
    const [stored] = await documents(), days = (Date.parse(stored.document.objectionUntil) - Date.parse(stored.document.issuedOn)) / 86_400_000; expect(days).toBeGreaterThan(0)
    // Ingen sista dag på någon plats förrän den är skickad.
    for (const shown of [await card(), await portalView()]) expect(shown.objectionUntil).toBeNull()
    const row = (await openSpecification(scope(), invoiceId(1)))!; expect(row.paperOnly).toBe(true); expect(specificationEmail(row)).toBeNull()
    const print = (await specificationDocument(row)).text; expect(print).toContain(`Du kan invända i ${days} dagar från den dag självfakturan skickas till dig.`); expect(print).not.toContain('Invänd senast')
    expect(await sendSpecification(scope(), invoiceId(1))).toEqual({ sent: false, message: expect.stringContaining('inte godkänt elektronisk självfaktura') }); expect(io.mails).toEqual([]); expect(await deliveries()).toEqual([])
    // En handläggare som bara bockar av uppgiften har inte skickat något.
    await raw(`update public.customer_operation_tasks set status='done' where task_type='production_specification'`); expect((await readSpecifications(scope())).rows).toHaveLength(1)
    await markSpecificationPosted(scope(), invoiceId(1)); await markSpecificationPosted(scope(), invoiceId(1)); expect(await deliveries()).toEqual([{ document_id: stored.id, method: 'paper', recorded_by: id(11) }])
    const until = await value<string>(`select ((clock_timestamp() at time zone 'Europe/Stockholm')::date+$1::int)::text`, [days])
    expect(await card()).toMatchObject({ objectionUntil: until, sentOn: expect.any(String) }); expect((await portalView()).objectionUntil).toBe(until); expect((await documents())[0].document).toEqual(stored.document)
    await expect(db.exec('delete from gridex_production_settings.self_billing_deliveries')).rejects.toThrow(/immutable/)
  })
  it('räknar från en senare dag när brevet skickas senare', async () => {
    await approved(1, null, false); await sent(); await run(); const [stored] = await documents()
    await raw(`insert into gridex_production_settings.self_billing_deliveries(company_id,document_id,customer_id,method,sent_at,recorded_by) values ($1,$2,$3,'paper',now()+interval '10 days',$4)`, [id(1), stored.id, id(21), id(11)])
    expect((Date.parse((await card()).objectionUntil!) - Date.parse(stored.document.objectionUntil)) / 86_400_000).toBe(10)
  })
  it('ger också en uppgift för en självfaktura utan elfaktura och för en faktura på 0 kr', async () => {
    await vat(1); await agreement(1, false); const s = await statement(); await value('select public.ediel_issue_production_self_billing_v1($1,$2,$3,$4,$5)', [id(1), id(11), id(21), s, false])
    expect(await run()).toMatchObject({ created: 1 }); const [row] = (await readSpecifications(scope())).rows, [stored] = await documents()
    expect(row).toMatchObject({ itemId: stored.id, invoiceId: null, paperOnly: true }); const { html } = await specificationDocument(row); expect(html).toContain('Självfakturering'); expect(html).not.toContain('På elfakturan')
    expect(await markSpecificationPosted(scope(), stored.id)).toContain('skickad med post'); expect(await run()).toMatchObject({ created: 0 })
    await approved(2, null, false); await sent(2)
    await raw(`insert into gridex_production_settings.settled_invoices(company_id,invoice_id,customer_id,invoice_number,environment,issued_on,settled_by) values ($1,$2,$3,'F2','production','2026-02-01',$4)`, [id(2), invoiceId(2), id(22), id(12)])
    expect(await run(2)).toMatchObject({ created: 1 }); expect((await readSpecifications(scope(2))).rows).toMatchObject([{ settled: true, paperOnly: true, exportItemId: itemId(2) }])
  })
  it('visar dag och konto när beloppet betalas ut för sig', async () => {
    await approved(); await sent(); await run(); const row = (await openSpecification(scope(), invoiceId(1)))!
    const text = (await specificationDocument({ ...row, payouts: [{ amountOre: '24000', status: 'approved', dueOn: '2027-02-26', accountLastDigits: '4321', completedAt: null }] })).text
    expect(text).toContain('Utbetalas 2027-02-26: 240,00 kr till konto som slutar på 4321')
  })
})

describe('en specifikation per självfaktura', () => {
  const early = async (consent = false) => { await vat(1); await agreement(1, consent); const s = await statement(); await value('select public.ediel_issue_production_self_billing_v1($1,$2,$3,$4,$5)', [id(1), id(11), id(21), s, consent]); await run() }
  const invoice = async (amount = 1000) => { await invoiceDraft({ n: 1, amount }); await plan(1); await approveInvoice(1); await sent() }
  it('fakturans uppgift tar över när självfakturan inte är skickad', async () => {
    await early(); await invoice(); expect(await run()).toMatchObject({ created: 1, closed: 1 }); expect(await run()).toMatchObject({ created: 0, closed: 0 })
    const { rows, total } = await readSpecifications(scope()); expect(total).toBe(1); expect(rows).toMatchObject([{ invoiceId: invoiceId(1), documents: [{ id: expect.any(String) }] }])
    // Stoppas fakturan behövs självfakturans egen uppgift igen.
    const old = rows[0].documents[0].id; expect(await refused(() => markSpecificationPosted(scope(), old))).toBe('production_specification_not_found')
    await sent(1, 'void'); expect(await run()).toMatchObject({ created: 1, closed: 1 }); expect((await readSpecifications(scope())).rows).toMatchObject([{ itemId: old, invoiceId: null }])
  })
  it('ger ingen ny uppgift när självfakturan redan är skickad eller är på väg', async () => {
    await early(); await markSpecificationPosted(scope(), (await readSpecifications(scope())).rows[0].itemId); await invoice(); expect(await run()).toMatchObject({ created: 0, closed: 0 }); expect(await tasks()).toHaveLength(1)
  })
  it('säger vad som sparas och betalas ut när självfakturan redan är skickad, utan att skicka den igen', async () => {
    await early(); const [first] = (await readSpecifications(scope())).rows; await markSpecificationPosted(scope(), first.itemId)
    const [{ number }] = first.documents; await invoice(10); expect(await run()).toMatchObject({ created: 1, closed: 0 }); expect(await run()).toMatchObject({ created: 0, closed: 0 })
    const { rows } = await readSpecifications(scope()); expect(rows).toMatchObject([{ invoiceId: invoiceId(1), documents: [] }])
    const { text } = await specificationDocument(rows[0]); expect(text).toContain('Sparas till nästa faktura: '); expect(text).toContain(`Självfaktura ${number}`); expect(text).toContain('Självfakturor du redan har fått'); expect(text).not.toContain('Köpare:'); expect(text).not.toContain('momsnummer')
    const paid = { ...rows[0], payouts: [{ amountOre: '24000', status: 'approved' as const, dueOn: '2027-02-26', accountLastDigits: '4321', completedAt: null }] }; expect((await specificationDocument(paid)).text).toContain('Utbetalas 2027-02-26: 240,00 kr')
    const delivered = async () => (await db.query('select document_id,sent_at from gridex_production_settings.self_billing_deliveries')).rows, before = await delivered()
    await markSpecificationPosted(scope(), invoiceId(1)); expect(await delivered()).toEqual(before); expect(before).toHaveLength(1); expect(await run()).toMatchObject({ created: 0, closed: 0 })
  })
  it('skickar inget extra till en kund som ser utbetalningen på Mina sidor', async () => {
    await early(); await markSpecificationPosted(scope(), (await readSpecifications(scope())).rows[0].itemId); await portal(); await invoice(10); expect(await run()).toMatchObject({ created: 0 })
  })
  it('känner igen ett mejl i kön som uppgiften inte fick veta om, och sparar dagen det skickades', async () => {
    await early(true); await raw(`update public.customers set invoice_email='kund@example.test' where id=$1`, [id(21)]); const [{ itemId: document }] = (await readSpecifications(scope())).rows
    io.breakAfterQueue = true; await expect(sendSpecification(scope(), document)).rejects.toThrow('avbrott'); expect(io.mails).toHaveLength(1)
    // Fakturan får inte ta över: mejlet är på väg.
    await invoice(); expect(await run()).toMatchObject({ created: 0, closed: 0 }); expect(await tasks()).toMatchObject([{ status: 'in_progress', metadata: { itemId: document, emailState: 'queued', emailLogId: expect.any(String) } }])
    await raw(`update public.tenant_email_outbox set status='sent',sent_at='2026-12-20 10:00+01'`); expect(await run()).toMatchObject({ closed: 1 }); expect(await run()).toMatchObject({ created: 0 })
    expect((await db.query('select document_id,method,sent_at from gridex_production_settings.self_billing_deliveries')).rows).toEqual([{ document_id: document, method: 'email', sent_at: new Date('2026-12-20T09:00:00Z') }])
    expect(io.mails).toHaveLength(1); expect(await tasks()).toMatchObject([{ status: 'completed', metadata: { closedBy: 'email' } }])
  })
  it('tar inte ett annat bolags mejl för sitt', async () => {
    await early(true); const [{ itemId: document }] = (await readSpecifications(scope())).rows, log = await value<string>(`insert into public.communication_logs(company_id,channel,recipient_email,status,idempotency_key) values ($1,'email','x@example.test','queued',$2) returning id`, [id(2), `production-specification:${document}:0`])
    await raw(`insert into public.tenant_email_outbox(company_id,communication_log_id,email_type,to_email,from_email,subject,html_body,status) values ($1,$2,'x','x@example.test','y@example.test','x','x','sent')`, [id(2), log])
    expect(await run()).toMatchObject({ closed: 0 }); expect(await tasks()).toMatchObject([{ status: 'open' }])
  })
  it('väntar med fakturans uppgift medan någon skickar eller mejlet är på väg', async () => {
    await early(true); const [{ itemId: document }] = (await readSpecifications(scope())).rows; await invoice()
    await raw(`insert into public.automation_locks(lock_key,company_id,lock_token,expires_at) values ($1,$2,gen_random_uuid(),now()+interval '5 minutes')`, [`production-specification:${id(1)}:${document}`, id(1)])
    expect(await run()).toMatchObject({ created: 0, closed: 0 })
    for (const attempt of [() => markSpecificationPosted(scope(), document), () => sendSpecification(scope(), document)]) await expect(attempt()).rejects.toMatchObject({ name: 'AutomationAlreadyRunningError' })
    await raw('delete from public.automation_locks'); await raw(`update public.customers set invoice_email='kund@example.test' where id=$1`, [id(21)])
    expect(await sendSpecification(scope(), document)).toMatchObject({ sent: true }); expect(io.held).toBe(1); expect(await run()).toMatchObject({ created: 0, closed: 0 })
    await outbox('sent'); expect(await run()).toMatchObject({ created: 0, closed: 1 }); expect(io.mails).toHaveLength(1)
  })
  it('visar alla uppgifter sida för sida', async () => {
    await raw(`insert into public.customer_operation_tasks(company_id,customer_id,task_type,priority,title,metadata) select $1,$2,'production_specification','normal','x',jsonb_build_object('itemId',gen_random_uuid(),'documentIds','[]'::jsonb,'billingMonth','2026-01') from generate_series(1,205)`, [id(1), id(21)])
    const pages = await Promise.all([1, 2, 3].map(page => readSpecifications(scope(), null, false, page))); expect(pages.map(page => [page.total, page.rows.length])).toEqual([[205, 100], [205, 100], [205, 5]])
    expect(new Set(pages.flatMap(page => page.rows.map(row => row.itemId))).size).toBe(205)
  })
})

describe('bolag och behörighet', () => {
  it('håller två bolag helt åtskilda för läsning och skrivning', async () => {
    for (const n of [1, 2]) { await approved(n); await sent(n); await run(n) }
    expect((await readSpecifications(scope(1))).rows.map(r => r.invoiceId)).toEqual([invoiceId(1)]); expect(await openSpecification(scope(1), invoiceId(2))).toBeNull()
    for (const attempt of [() => sendSpecification(scope(1), invoiceId(2)), () => markSpecificationPosted(scope(1), invoiceId(2))]) expect(await refused(attempt)).toBe('production_specification_not_found')
    for (const attempt of [() => readSpecifications({ companyId: id(2), actorUserId: id(11) }), () => sendSpecification({ companyId: id(2), actorUserId: id(11) }, invoiceId(2)), () => markSpecificationPosted({ companyId: id(2), actorUserId: id(11) }, invoiceId(2))]) expect(await refused(attempt)).toBe('production_balance_forbidden')
    expect(io.mails).toEqual([]); expect(await tasks(2)).toMatchObject([{ status: 'open' }])
    // Ett utskick från det andra bolaget kan inte stänga uppgiften.
    await sendSpecification(scope(2), invoiceId(2)); const log = (await tasks(2))[0].metadata.emailLogId
    expect(await refused(() => value('select public.ediel_mark_production_specification_v1($1,$2,$3,$4,$5)', [id(1), id(11), invoiceId(1), 'email', log]))).toBe('production_specification_email_waiting')
  })
  it('visar begripliga fel', () => {
    expect(specificationErrorText(new Error('production_balance_forbidden'))).toBe('Du saknar behörighet till kundens faktura.'); expect(specificationErrorText(new Error('column x'))).not.toContain('column')
  })
})
