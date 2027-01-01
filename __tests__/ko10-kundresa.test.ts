// Samma syntetiska person i tre åtskilda uppdragsbolag på ett gemensamt ombud.
// Signeringskvittot, nätägaren och transporten är lokala provfixturer.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { ownPoint, quietly, smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { installJourneyMigrations } from './helpers/collection13Journey'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { mailIn, mailWire } from './helpers/prodatMailStack'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { readAnswerView, sendAnswer } from '@/lib/ediel/answers/gridOwnerAnswer'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-02' })
const clients = principals.slice(1)
type Account = Awaited<ReturnType<typeof chain.switchIn>>
const rows = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await stack.db().query<T>(sql, args)).rows

beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  await chain.start({ journey: true })
  await installJourneyMigrations(stack.db())
  // PGlite saknar standardrättigheten för digest och schemafångsten saknar Ediels registerrader.
  await stack.db().exec('grant usage on schema extensions to service_role')
  await insertMigrationReferenceRows(stack.db(), ['gridex_ediel_common_header.source_editions', 'gridex_ediel_header_negative_birth.guide_extensions'])
}, 300000)
afterAll(async () => {
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

async function bill(a: Account, billingMonth: string) {
  const { c } = a
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  const run = await generateBillingUnderlaysForMonth({ companyId: c.id, billingMonth, createdBy: c.actor })
  expect(run.readyForPricing, JSON.stringify(run)).toBe(1)
  const priced = await calculatePricingPreviewForBillingMonth({ companyId: c.id, billingMonth, persist: true })
  expect(priced, JSON.stringify(priced.errors)).toMatchObject({ priced: 1, errors: [] })
  if (billingMonth === '2026-12' && c === clients[1]) {
    const { createBillingExportRun } = await import('@/lib/billing/exportCenter')
    const exported = await createBillingExportRun({ companyId: c.id, actorUserId: c.actor, periodMonth: billingMonth, targetSystem: 'nordfin', exportFormat: 'json' })
    expect(exported, JSON.stringify(exported)).toMatchObject({ rows_ready: 1, rows_blocked: 0 })
  } else {
    const drafts = await prepareInvoiceDraftsForReview({ companyId: c.id, billingMonth, provider: 'file_export', environment: 'test', actorUserId: c.actor })
    expect(drafts, JSON.stringify(drafts)).toMatchObject({ created: 1, errors: [], failed: 0 })
  }
  const invoices = await rows<{ underlay: string; ex: number; inc: number }>(`
    select e.billing_underlay_id underlay, i.amount_ex_vat::float ex, i.amount_inc_vat::float inc
    from customer_invoices i join invoice_export_items e on (e.company_id,e.id)=(i.company_id,i.invoice_export_item_id)
    where i.company_id=$1 and i.customer_id=$2 and to_char(i.period_start, 'YYYY-MM')=$3 and i.status='draft' and e.sent_at is null`,
    [c.id, a.customer, billingMonth])
  expect(invoices).toHaveLength(1)
  return invoices[0]
}

it.each(clients)('kundresa i $key', async c => {
  const a = await chain.switchIn(c)
  expect(await rows(`select status, signed_version, signed_at is not null and signature_snapshot_sha256 is not null signed
    from customer_contracts where company_id=$1 and customer_id=$2 and id=$3`, [c.id, a.customer, a.contract]))
    .toEqual([{ status: 'signed', signed_version: 'v1', signed: true }])
  // Fel anläggning avslås i Svara nätägaren. Först rätt Z04 får öppna leveransen.
  await wrongPoint(a)
  const period = await chain.activate(a)
  // Inga värden för den första fakturamånaden trots påminnelse och passerad frist.
  await quietly(stack.db(), `
    insert into gridex_billing_source.annual_consumption_statements(company_id, customer_id, metering_point_id, source, annual_kwh)
      values ('${c.id}', '${a.customer}', '${a.pointId}', 'customer', 8760);
    insert into public.grid_owner_data_requests(company_id, customer_id, site_id, metering_point_id, grid_owner_id, request_scope, status, sent_at, request_payload, requested_period_start, requested_period_end)
      values ('${c.id}', '${a.customer}', '${a.site}', '${a.pointId}', '${c.grid}', 'meter_values', 'sent', now(), '{}', '2026-11-30', '2026-11-30')`)
  const november = await bill(a, '2026-11')

  // E66 kommer för sent till novemberfakturan. December får timvärden via mejl.
  const e66 = await chain.readings(a, '2026-11-30')
  await mailReadings(a)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  // Före Z05 är december ännu ofullständig. November kan redan rättas.
  const corrected = await generateBillingUnderlaysForMonth({ companyId: c.id, billingMonth: '2026-12', createdBy: c.actor })
  expect(corrected.readyForPricing).toBe(0)
  expect(await rows('select actual_kwh::float actual from gridex_billing_source.estimate_corrections where original_underlay_id=$1', [november.underlay])).toEqual([{ actual: 24 * c.n }])
  if (c === clients[0] || c === clients[1]) {
    await chain.planMove(a, '2026-12-01')
    if (c === clients[0]) {
      const held = await generateBillingUnderlaysForMonth({ companyId: c.id, billingMonth: '2026-12', createdBy: c.actor })
      expect(held, JSON.stringify(held)).toMatchObject({ readyForPricing: 0, needsReview: 1, results: [{ warnings: expect.arrayContaining([expect.stringContaining('nätägaren')]) }] })
      expect(await rows(`select id from customer_data_tasks where company_id=$1 and customer_id=$2 and metering_point_id=$3
        and task_type='invoice_review_required' and description like '%nätägaren%'`, [c.id, a.customer, a.pointId])).toHaveLength(1)
    }
  }
  await chain.moveOut(a, period)
  const december = await bill(a, '2026-12')

  // Den äldre vägen får bara ge exportklar för samma bolag och samma bundna underlag.
  expect(await rows(`select gridex_billing_source.export_ended_supply_v1($1,$2) own,
    gridex_billing_source.export_ended_supply_v1($3,$2) foreign_company,
    gridex_billing_source.export_ended_supply_v1($1,$4) earlier_month`,
    [c.id, december.underlay, principals[0].id, november.underlay]))
    .toEqual([{ own: true, foreign_company: false, earlier_month: false }])
  const { createBillingExportRun } = await import('@/lib/billing/exportCenter')
  await expect(createBillingExportRun({ companyId: c.id, actorUserId: c.actor, periodMonth: '2026-12', targetSystem: 'nordfin', exportFormat: 'json',
    idempotencyKey: 'annat-försök-' + c.id })).rejects.toMatchObject({ message: 'invoice_export_underlay_already_used' })
  // Två utkast. En enda rättelserad för den gamla perioden, till ursprungligt pris.
  await verifyHours(a, period, e66)
  const correction = await rows(`select x.actual_kwh::float actual,w.amount_ex_vat::float delta from gridex_billing_source.estimate_corrections x
    join gridex_billing_source.estimate_correction_applications w on (w.company_id,w.correction_id)=(x.company_id,x.id)
    join pricing_runs r on (r.company_id,r.id)=(w.company_id,w.pricing_run_id)
    where x.company_id=$1 and x.customer_id=$2 and x.original_underlay_id=$3 and r.billing_underlay_id=$4`, [c.id, a.customer, november.underlay, december.underlay])
  const price = (100 + 20 * c.n) / 100
  expect(correction).toEqual([{ actual: 24 * c.n, delta: expect.closeTo(24 * c.n * price - november.ex, 2) }])
  expect(november.ex + december.ex).toBeCloseTo((24 * c.n + 24) * price, 2)
  expect(november.inc + december.inc).toBeCloseTo((24 * c.n + 24) * price * 1.25, 2)
}, 180000)

async function wrongPoint(a: Account) {
  const { c } = a
  vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', c.actor)
  const wire = mailWire(c, { code: 'Z04', start: '202611300000', objects: [{ reason: 'Z22', point: ownPoint(600 + c.n) }] })
    .replace('+' + c.ediel + ':14+', '+' + principals[0].ediel + ':14+')
  const message = (await mailIn(stack.db(), c, wire))!
  expect(message).toBeTruthy()
  await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: message })
  const [task] = await rows<{ id: string }>(`select id from customer_operation_tasks where company_id=$1 and task_type='ediel_answer_review' and metadata->>'edielMessageId'=$2`, [c.id, message])
  expect(task).toBeDefined()
  const { createSupabaseServerClient } = await import('@/lib/supabase/server')
  for (const foreign of clients.filter(x => x.id !== c.id)) {
    stack.signIn(foreign.actor, foreign.id)
    expect(await readAnswerView(await createSupabaseServerClient(), task.id)).toBeNull()
  }
  stack.signIn(c.actor, c.id)
  const result = await sendAnswer(await createSupabaseServerClient(), task.id, [{ line: 1, choice: 'refuse', reason: 'point_unknown' }])
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
  expect(await rows(`select a.company_id,a.ack_outcome from ediel_messages a join ediel_outbox o on o.ediel_message_id=a.id where a.related_message_id=$1 and a.message_family='APERAK'`, [message])).toEqual([{ company_id: c.id, ack_outcome: 'negative' }])
  expect(await rows('select status from customer_operation_tasks where id=$1', [task.id])).toEqual([{ status: 'done' }])
  expect(await rows('select id from customer_supply_periods where company_id=$1 and contract_id=$2', [c.id, a.contract])).toEqual([])
}

async function mailReadings(a: Account) {
  const { c } = a
  const { randomUUID, createHash } = await import('node:crypto')
  const { runMeteringMailSweep } = await import('@/lib/metering/mailRequest/worker')
  const { meteringMailRpc } = await import('@/lib/metering/mailRequest/store')
  const { billApprovedMailValues } = await import('@/lib/metering/mailRequest/billing')
  const request = randomUUID(), refusal = randomUUID(), info = randomUUID()
  const sweep = async () => {
    const result = await runMeteringMailSweep()
    expect(result.errors).toEqual([])
  }
  await quietly(stack.db(), `
    insert into grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope,status,sent_at,request_payload,requested_period_start,requested_period_end)
      values ('${request}','${c.id}','${a.customer}','${a.site}','${a.pointId}','${c.grid}','meter_values','failed',now(),
        '{"requested_period_start":"2026-11-30T23:00:00.000Z","requested_period_end":"2026-12-01T23:00:00.000Z","requested_resolution":"hour"}','2026-12-01','2026-12-01');
    insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,raw_payload,message_received_at)
      values ('${refusal}','${c.id}','inbound','APERAK','APERAK','test',$wire$UNA:+.? 'UNH+1+APERAK:D:96A:UN'BGM+313+X+27'ERC+42::260'FTX+AAO++202::260+TEXT'UNT+5+1'$wire$, now());
    insert into ediel_messages(company_id,direction,message_family,message_code,environment,grid_owner_data_request_id,message_sent_at,ack_outcome,related_message_id)
      values ('${c.id}','outbound','UTILTS','E73','test','${request}',now(),'negative','${refusal}')`)
  await sweep()
  const [entry] = await rows<{ id: string; decision: string; reason_text: string }>(`select id,decision,reason_text from metering_request_cases where company_id=$1 and customer_id=$2 and data_request_id=$3`, [c.id, a.customer, request])
  expect(entry).toMatchObject({ decision: 'mejla', reason_text: expect.stringContaining('Nätägaren nekade') })
  // Endast e-posttransporten ersätts. Bilagan ska läsas, granskas och prövas för fakturering.
  const stamp = (h: number) => new Date(Date.UTC(2026, 11, 1, h)).toISOString().slice(0, 16).replace('T', ' ')
  const file = Buffer.from('Anläggnings-id;Från;Till;Förbrukning (kWh)\r\n' + Array.from({ length: 24 }, (_, h) => `${a.point};${stamp(h)};${stamp(h + 1)};1\r\n`).join(''))
  const attachment = { mimePart: 2, filename: 'svar.csv', contentType: 'text/csv', sizeBytes: file.length, sourceRole: 'attachment', sha256: createHash('sha256').update(file).digest('hex'), contentBase64: file.toString('base64') }
  await quietly(stack.db(), `
    insert into grid_owner_information_requests(id,company_id,customer_id,customer_site_id,grid_owner_id,request_type,channel,status,requires_poa,requested_fields,recipient_email,metadata,sent_at)
      values ('${info}','${c.id}','${a.customer}','${a.site}','${c.grid}','metering_values_request','manual_email','manual_email_sent',false,'{metering_values}','nat@example.invalid','{"metering_case_id":"${entry.id}","data_request_id":"${request}"}',now());
    update metering_request_cases set information_request_id='${info}',mail_requested_at=now(),step='mejlat',status='vantar_pa_svar' where id='${entry.id}';
    insert into manual_inbound_messages(company_id,request_id,from_email,body_text,attachments,extracted_payload,resolution_status)
      values ('${c.id}','${info}','nat@example.invalid','Se bilaga','${JSON.stringify([attachment])}','{"sender_credible":true}','matched')`)
  await sweep()
  const [proposal] = await rows<{ id: string; rows_hash: string }>(`select id,rows_hash,jsonb_array_length(value_rows) n,status,issues from metering_mail_proposals where company_id=$1 and case_id=$2`, [c.id, entry.id])
  expect(proposal).toMatchObject({ n: 24, status: 'forslag' })
  const result = await meteringMailRpc('gridex_approve_metering_mail_proposal_v1', { p_company_id: c.id, p_proposal_id: proposal.id, p_actor_user_id: c.actor, p_rows_hash: proposal.rows_hash })
  expect(result).toMatchObject({ saved: 24, skipped: 0, complete: true })
  expect(await billApprovedMailValues()).toEqual({ ready: 24, held: 0 })
}

async function verifyHours(a: Account, period: string, e66: string) {
  const start = Date.parse('2026-11-30T00:00:00+01:00')
  const hour = (n: number) => new Date(start + n * 3600000)
  const readings = await rows(`
    select period_start as start, period_end as stop, quantity_kwh::float as kwh, source_message_id as message, source_type='mejl' as mail
    from normalized_metering_values where company_id=$1 and customer_id=$2 and metering_point_id=$3 and revision_status='current'
    order by period_start`, [a.c.id, a.customer, a.pointId])
  expect(readings).toEqual(Array.from({ length: 48 }, (_, h) => ({
    start: hour(h), stop: hour(h + 1), kwh: h < 24 ? a.c.n : 1, message: h < 24 ? e66 : null, mail: h >= 24,
  })))

  // Dela även en eventuell dygnsrad i timmar. Jämför varje start med en oberoende
  // kalender så att en lucka och en dubbeldebitering inte tar ut varandra.
  const actual = await rows(`
    select h as hour, x.source_table as source
    from customer_invoices i
    join invoice_export_items e on (e.company_id,e.id,e.customer_id)=(i.company_id,i.invoice_export_item_id,i.customer_id)
    join billing_underlays u on (u.company_id,u.id,u.customer_id)=(i.company_id,e.billing_underlay_id,i.customer_id)
    join billing_underlay_items x on (x.company_id,x.billing_underlay_id,x.customer_id)=(u.company_id,u.id,u.customer_id)
    cross join lateral generate_series(x.period_start,x.period_end-interval '1 second',interval '1 hour') h
    where i.company_id=$1 and i.customer_id=$2 and e.customer_contract_id=$3 and u.supply_period_id=$4 order by h`, [a.c.id, a.customer, a.contract, period])
  expect(actual).toEqual(Array.from({ length: 48 }, (_, h) => ({
    hour: hour(h), source: h < 24 ? 'consumption_estimate' : 'normalized_metering_values',
  })))
}

it.each(clients)('handläggaren i $key ser bara det egna bolagets kundresa', async c => {
  await stack.db().transaction(async tx => {
    await tx.query("select set_config('request.jwt.claims',$1,true),set_config('request.jwt.claim.sub',$2,true)", [JSON.stringify({ role: 'authenticated', sub: c.actor }), c.actor])
    await tx.exec('set local role authenticated; set local row_security=on')
    for (const table of ['customers', 'customer_contracts', 'supplier_switch_requests', 'ediel_messages', 'customer_supply_periods', 'normalized_metering_values', 'customer_invoices', 'billing_underlays']) {
      const result = await tx.query(`select distinct company_id from public.${table}`)
      expect(result.rows, table).toEqual([{ company_id: c.id }])
    }
    for (const table of ['metering_request_cases', 'metering_mail_proposals', 'ediel_answer_choices']) {
      const result = await tx.query(`select has_table_privilege('authenticated','public.${table}','SELECT') as allowed`)
      expect(result.rows, table).toEqual([{ allowed: false }])
    }
  })
})
