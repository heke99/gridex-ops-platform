// finding: GDPR-RESTRICT-05 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Fakturaexport under begränsning (art. 18): berörda fakturor hålls tillbaka
// med status restricted_review ("Spärrad – för granskning") och resten av
// batchen fortsätter. En samlingsfaktura med begränsade uppgifter hålls hel.
// Kontrollen görs när exporten byggs och omedelbart före överlämning; en fil
// som ännu inte lämnats över stoppas och byggs om utan den spärrade fakturan
// (ny filidentitet, inget skickas om). Efter hävning eller dokumenterat
// undantag för invoice_export kan den spärrade fakturan exporteras separat.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ERASURE_FORWARDS, INVOICE_EXPORT_RESTRICTION_HOLDS, PROCESSING_RESTRICTIONS, RESTRICTION_COMMANDS_PERMISSION,
  RESTRICTION_ENFORCEMENT, RESTRICTION_PERMISSION, asServiceRole, createGdprDatabase,
} from './helpers/gdprErasureDatabase'

const id = (n: number) => `36000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2)
const gdprHandler = id(3), billing = id(4), foreignBilling = id(5), noExport = id(6)
const eva = id(10), bo = id(11), cia = id(12), foreignCustomer = id(13)
const run = id(20), foreignRun = id(21)

let db: PGlite

async function step<T>(sql: string, params: unknown[] = []) {
  await db.exec('savepoint step')
  try {
    const result = await db.query<T>(sql, params)
    await db.exec('release savepoint step')
    return result
  } catch (error) {
    await db.exec('rollback to savepoint step; release savepoint step')
    throw error
  }
}

async function call<T = Record<string, unknown>>(fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, index) => `$${index + 1}`).join(', ')
  const { rows } = await step<{ result: T }>(`select public.${fn}(${params}) as result`, args)
  return rows[0].result
}

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

async function restrict(customerId: string, operations = ['invoice_export'], companyId = company) {
  const applied = await call<{ restrictionId: string }>('gridex_apply_customer_processing_restriction_v1', companyId, customerId, gdprHandler, {
    gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'accuracy_contested',
    reason: 'Kunden bestrider att förbrukningen och adressen är korrekta.', categories: ['identity_master', 'accounting_records'],
    operations, reassessmentResponsible: gdprHandler, reassessmentDue: inDays(30),
  })
  return applied.restrictionId
}

async function insertItem(customerId: string, companyId = company, runId = run) {
  const { rows } = await step<{ id: string; status: string }>(`insert into public.invoice_export_items(company_id, export_run_id, customer_id,
    provider, environment, amount_inc_vat, billing_underlay_id) values($1, $2, $3, 'file_export', 'test', 125, gen_random_uuid())
    returning id, status`, [companyId, runId, customerId])
  return rows[0]
}

const items = async (ids: string[]) => (await db.query<{ id: string; status: string; export_file_id: string | null; provider_status: string | null }>(
  'select id, status, export_file_id, provider_status from public.invoice_export_items where id = any($1) order by array_position($1::uuid[], id)', [ids])).rows
const statusOf = async (itemId: string) => (await items([itemId]))[0]

let fileSeq = 900
async function createFile(itemIds: string[], fileId = id(fileSeq++)) {
  const rows = itemIds.map((itemId) => ({ invoice_export_item_id: itemId, amount_inc_vat: 125 }))
  await step(`insert into public.invoice_export_files(id, company_id, billing_month, environment, provider, row_count, total_inc_vat,
    rows, rows_sha256, created_by, handoff_phase) values($1, $2, '2026-11', 'test', 'file_export', $3, $4, $5, repeat('a', 64), $6, 'created')`,
  [fileId, company, itemIds.length, itemIds.length * 125, JSON.stringify(rows), billing])
  await step(`update public.invoice_export_items set export_file_id = $1, provider_status = 'file_created' where id = any($2)`, [fileId, itemIds])
  return fileId
}

type Held = { heldItemIds: string[]; heldGroupInvoiceIds: string[]; restrictedTransferredItemIds: string[] }
const hold = (itemIds: string[], groupIds: string[] = [], actor = billing, companyId = company, stage = 'build') =>
  call<Held>('gridex_hold_restricted_invoice_exports_v1', companyId, actor, stage, itemIds, groupIds)

type Transfer = { status: string; heldItemIds?: string[]; releasedItemIds?: string[]; heldGroupInvoiceIds?: string[];
  releasedGroupInvoiceIds?: string[]; restrictedItemIds?: string[]; transferId?: string }
const beginTransfer = (fileId: string, actor = billing, companyId = company) =>
  call<Transfer>('gridex_begin_invoice_file_transfer_v1', companyId, fileId, actor)

const release = (itemIds: string[], groupIds: string[] = [], actor = billing, companyId = company) =>
  call<{ releasedItemIds: string[]; releasedGroupInvoiceIds: string[]; stillRestrictedIds: string[] }>(
    'gridex_release_restricted_invoice_exports_v1', companyId, actor, itemIds, groupIds)

const audit = async (action: string) => (await db.query<{ entity_id: string; actor_user_id: string | null; metadata: Record<string, unknown> }>(
  'select entity_id, actor_user_id, metadata from public.audit_logs where action = $1 order by created_at', [action])).rows

async function liftRestriction(restrictionId: string) {
  await call('gridex_decide_customer_restriction_lift_v1', company, restrictionId, gdprHandler,
    { rationale: 'Uppgifterna är kontrollerade och korrekta.', liftGround: 'accuracy_verified' })
  await call('gridex_record_customer_restriction_lift_notice_v1', company, restrictionId, gdprHandler,
    { notifiedAt: new Date().toISOString(), channel: 'letter' })
  await call('gridex_lift_customer_processing_restriction_v1', company, restrictionId, gdprHandler)
}

beforeAll(async () => {
  db = await createGdprDatabase({
    forwards: [...ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_ENFORCEMENT, RESTRICTION_PERMISSION,
      RESTRICTION_COMMANDS_PERMISSION, INVOICE_EXPORT_RESTRICTION_HOLDS],
    beforeTables: 'create schema gridex_invoice_groups; create schema gridex_invoice_file_archive;',
    extraTables: ['customer_operation_tasks', 'tenant_email_outbox', 'manual_email_outbox', 'grid_owner_information_requests',
      'ediel_messages', 'ediel_outbox', 'partner_exports', 'invoice_export_items', 'customer_operation_jobs', 'invoice_export_files',
      'invoice_export_runs', 'billing_underlays', 'gridex_invoice_groups.drafts', 'gridex_invoice_groups.sources',
      'gridex_invoice_groups.customer_documents', 'gridex_invoice_groups.neutral_files', 'gridex_invoice_file_archive.mixed_members'],
    afterTables: `alter table public.invoice_export_files add constraint invoice_export_files_company_id_key unique (company_id, id);
      alter table gridex_invoice_file_archive.mixed_members add unique (company_id, group_invoice_id), add unique (company_id, item_id);`,
  })
  await db.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await db.query(`insert into public.test_actor_grants values ($1, $5, 'customers.restriction.execute'),
    ($2, $5, 'billing_underlay.export'), ($3, $6, 'billing_underlay.export'), ($4, $5, 'customers.read')`,
  [gdprHandler, billing, foreignBilling, noExport, company, otherCompany])
  await db.query(`insert into public.permissions(key, is_active) values ('customers.restriction.execute', true),
    ('billing_underlay.export', true), ('customers.read', true) on conflict (key) do nothing`)
  await db.exec(asServiceRole)
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  for (const [customerId, companyId, number] of [[eva, company, 'F-1'], [bo, company, 'F-2'], [cia, company, 'F-3'], [foreignCustomer, otherCompany, 'F-4']]) {
    await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, customer_type, status)
      values($1, $2, $3, 'Kund', 'Kund', 'private', 'active')`, [customerId, companyId, number])
  }
  await db.query(`insert into public.invoice_export_runs(id, company_id, provider, environment, billing_month) values
    ($1, $3, 'file_export', 'test', '2026-11'), ($2, $4, 'file_export', 'test', '2026-11')`, [run, foreignRun, company, otherCompany])
})
afterEach(async () => { await db.exec('rollback') })

describe('GDPR-RESTRICT-05: batchen fortsätter, den begränsade fakturan hålls', () => {
  it('en ny faktura för en begränsad kund skapas spärrad; resten av batchen skapas som vanligt', async () => {
    await restrict(eva)
    const created = [await insertItem(eva), await insertItem(bo), await insertItem(cia)]
    expect(created.map((row) => row.status)).toEqual(['restricted_review', 'pending', 'pending'])
    const holds = await db.query<{ invoice_export_item_id: string; stage: string; held_by: string | null }>(
      'select invoice_export_item_id, stage, held_by from public.invoice_export_restriction_holds where released_at is null')
    expect(holds.rows).toEqual([{ invoice_export_item_id: created[0].id, stage: 'draft', held_by: null }])
    expect(await audit('invoice_export.restriction_held')).toEqual([expect.objectContaining({ entity_id: created[0].id, actor_user_id: null })])
  })

  it('3 fakturor där 1 är begränsad: 2 byggs in i filen, 1 blir restricted_review och markeras aldrig som skickad', async () => {
    const [a, b, c] = [await insertItem(eva), await insertItem(bo), await insertItem(cia)]
    await restrict(eva)
    const held = await hold([a.id, b.id, c.id])
    expect(held).toEqual({ heldItemIds: [a.id], heldGroupInvoiceIds: [], restrictedTransferredItemIds: [] })
    expect((await items([a.id, b.id, c.id])).map((row) => [row.id, row.status])).toEqual(
      [[a.id, 'restricted_review'], [b.id, 'pending'], [c.id, 'pending']])
    const fileId = await createFile([b.id, c.id])
    expect((await items([b.id, c.id])).every((row) => row.export_file_id === fileId)).toBe(true)
    // Bakstopp: den spärrade fakturan kan inte knytas till en fil eller skickas.
    await expect(step('update public.invoice_export_items set export_file_id = $1 where id = $2', [fileId, a.id]))
      .rejects.toMatchObject({ code: '42501', message: 'customer_processing_restricted' })
    await expect(step(`update public.invoice_export_items set status = 'sent' where id = $1`, [a.id]))
      .rejects.toMatchObject({ code: '42501', message: 'invoice_export_restricted_review_held' })
    await expect(step(`update public.invoice_export_items set status = 'restricted_review' where id = $1`, [b.id]))
      .rejects.toMatchObject({ message: 'invoice_export_restricted_review_requires_hold' })
    // Idempotent: samma urval igen ger samma spärr och ingen ny revisionsrad.
    expect(await hold([a.id, b.id, c.id].filter((x) => x !== b.id && x !== c.id))).toMatchObject({ heldItemIds: [a.id] })
    expect(await audit('invoice_export.restriction_held')).toEqual([
      expect.objectContaining({ entity_id: a.id, actor_user_id: billing, metadata: expect.objectContaining({ stage: 'build', previous_status: 'pending' }) }),
    ])
  })

  it('en redan skickad faktura ändras aldrig av spärren', async () => {
    const sent = await insertItem(eva)
    await step(`update public.invoice_export_items set status = 'sent', provider_invoice_guid = 'G-1' where id = $1`, [sent.id])
    await restrict(eva)
    expect(await hold([sent.id])).toEqual({ heldItemIds: [], heldGroupInvoiceIds: [], restrictedTransferredItemIds: [sent.id] })
    expect(await statusOf(sent.id)).toMatchObject({ status: 'sent' })
  })

  it('tenant och behörighet: annat bolags faktura nås inte, aktören måste ha billing_underlay.export i bolaget', async () => {
    const foreign = await insertItem(foreignCustomer, otherCompany, foreignRun)
    const own = await insertItem(eva)
    await restrict(eva)
    await expect(hold([foreign.id])).rejects.toMatchObject({ code: 'P0002', message: 'invoice_export_hold_item_not_found' })
    await expect(hold([own.id], [], foreignBilling)).rejects.toMatchObject({ code: '42501', message: 'invoice_export_hold_forbidden' })
    await expect(hold([own.id], [], noExport)).rejects.toMatchObject({ code: '42501', message: 'invoice_export_hold_forbidden' })
    await expect(hold([own.id], [], foreignBilling, otherCompany)).rejects.toMatchObject({ message: 'invoice_export_hold_item_not_found' })
    expect(await statusOf(own.id)).toMatchObject({ status: 'pending' })
    await db.exec(`select set_config('request.jwt.claims', '{"role":"authenticated"}', false)`)
    await expect(hold([own.id])).rejects.toMatchObject({ message: 'invoice_export_hold_service_role_required' })
    await db.exec(asServiceRole)
  })
})

describe('GDPR-RESTRICT-05: samlingsfaktura hålls hel', () => {
  async function groupWith(groupId: string, sourceCustomers: string[], owner = eva) {
    await step(`insert into gridex_invoice_groups.drafts(company_id, customer_id, billing_month, provider, environment, invoice_id, intent)
      values($1, $2, '2026-11', 'file_export', 'test', $3, '{}')`, [company, owner, groupId])
    for (const customerId of sourceCustomers) {
      const underlay = await step<{ id: string }>(`insert into public.billing_underlays(company_id, customer_id) values($1, $2) returning id`,
        [company, customerId])
      await step(`insert into gridex_invoice_groups.sources(company_id, billing_underlay_id, invoice_id, snapshot) values($1, $2, $3, '{}')`,
        [company, underlay.rows[0].id, groupId])
    }
    return groupId
  }

  it('en samlingsfaktura med en begränsad kunds anläggning hålls i sin helhet och kan inte läggas i en fil', async () => {
    const group = await groupWith(id(501), [eva, bo])
    const free = await groupWith(id(502), [cia], cia)
    const single = await insertItem(eva)
    await restrict(bo)
    expect(await hold([single.id], [group, free])).toEqual({ heldItemIds: [], heldGroupInvoiceIds: [group], restrictedTransferredItemIds: [] })
    const fileId = await createFile([single.id])
    await expect(step(`insert into gridex_invoice_file_archive.mixed_members(company_id, file_id, position, group_invoice_id) values($1, $2, 1, $3)`,
      [company, fileId, group])).rejects.toMatchObject({ code: '42501', message: 'customer_processing_restricted' })
    await expect(step(`insert into gridex_invoice_file_archive.mixed_members(company_id, file_id, position, group_invoice_id) values($1, $2, 2, $3)`,
      [company, fileId, free])).resolves.toBeTruthy()
  })

  it('den utfärdade samlingsfakturans egen fil skapas inte för en spärrad samlingsfaktura', async () => {
    const group = await groupWith(id(503), [bo])
    const free = await groupWith(id(504), [cia], cia)
    await restrict(bo)
    const neutral = (invoiceId: string) => step(`insert into gridex_invoice_groups.neutral_files(company_id, invoice_id, issue_hash,
      body_sha256, created_by) values($1, $2, repeat('c', 64), repeat('d', 64), $3)`, [company, invoiceId, billing])
    await expect(neutral(group)).rejects.toMatchObject({ code: '42501', message: 'customer_processing_restricted' })
    await expect(neutral(free)).resolves.toBeTruthy()
    // Överlämning av en redan skapad fil: samlingsfakturan spärras hel vid kontrollen.
    expect(await hold([], [group], billing, company, 'transfer')).toMatchObject({ heldGroupInvoiceIds: [group] })
  })
})

describe('GDPR-RESTRICT-05: kontroll omedelbart före överlämning', () => {
  it('begränsning efter bygget men före överlämning: filen stoppas och byggs om utan fakturan, inget skickas om', async () => {
    const [a, b, c] = [await insertItem(eva), await insertItem(bo), await insertItem(cia)]
    const fileId = await createFile([a.id, b.id, c.id])
    await restrict(eva)
    const stopped = await beginTransfer(fileId)
    expect(stopped).toMatchObject({ status: 'stopped', heldItemIds: [a.id], releasedItemIds: [b.id, c.id].sort() })
    expect((await items([a.id, b.id, c.id])).map((row) => [row.status, row.export_file_id, row.provider_status])).toEqual([
      ['restricted_review', null, 'file_stopped'], ['pending', null, 'file_stopped'], ['pending', null, 'file_stopped']])
    expect(await db.query('select 1 from public.invoice_export_file_transfers')).toMatchObject({ rows: [] })
    // Stoppad fil lämnas aldrig ut igen.
    expect(await beginTransfer(fileId)).toMatchObject({ status: 'stopped', heldItemIds: [a.id] })

    const rebuilt = await createFile([b.id, c.id])
    await expect(call('gridex_record_invoice_file_rebuild_v1', company, fileId, rebuilt, billing))
      .resolves.toMatchObject({ rebuiltFileId: rebuilt, replayed: false })
    expect(await beginTransfer(rebuilt)).toMatchObject({ status: 'allowed' })
    expect((await items([b.id, c.id])).map((row) => row.status)).toEqual(['pending', 'pending'])
    expect((await audit('invoice_export_file.stopped'))[0]).toMatchObject({ entity_id: fileId, actor_user_id: billing,
      metadata: { held_item_count: 1, held_group_count: 0, released_item_count: 2, released_group_count: 0 } })
  })

  it('en ombyggd fil får inte innehålla den spärrade fakturan', async () => {
    const [a, b] = [await insertItem(eva), await insertItem(bo)]
    const fileId = await createFile([a.id, b.id])
    await restrict(eva)
    await beginTransfer(fileId)
    await expect(step('update public.invoice_export_items set export_file_id = gen_random_uuid() where id = $1', [a.id]))
      .rejects.toMatchObject({ code: '42501' })
    const other = await insertItem(cia)
    const wrong = await createFile([other.id])
    await expect(call('gridex_record_invoice_file_rebuild_v1', company, fileId, wrong, billing))
      .rejects.toMatchObject({ code: '22023', message: 'invoice_file_rebuild_invalid' })
  })

  it('en fil som redan lämnats över byggs aldrig om; den vägras och fakturorna rörs inte', async () => {
    const [a, b] = [await insertItem(eva), await insertItem(bo)]
    const fileId = await createFile([a.id, b.id])
    expect(await beginTransfer(fileId)).toMatchObject({ status: 'allowed' })
    await restrict(eva)
    expect(await beginTransfer(fileId)).toMatchObject({ status: 'restricted_after_handoff', restrictedItemIds: [a.id] })
    expect((await items([a.id, b.id])).map((row) => [row.status, row.export_file_id])).toEqual([['pending', fileId], ['pending', fileId]])
    expect(await db.query('select 1 from public.invoice_export_file_stops')).toMatchObject({ rows: [] })
  })

  it('en blandad fil med en spärrad samlingsfaktura stoppas; medlemskapet bevaras på stoppet', async () => {
    const groupId = id(777)
    await step(`insert into gridex_invoice_groups.drafts(company_id, customer_id, billing_month, provider, environment, invoice_id, intent)
      values($1, $2, '2026-11', 'file_export', 'test', $3, '{}')`, [company, eva, groupId])
    const single = await insertItem(bo)
    const fileId = id(778)
    await step(`insert into public.invoice_export_files(id, company_id, billing_month, environment, provider, row_count, total_inc_vat,
      rows, rows_sha256, created_by, handoff_phase, preparation_kind, artifact_archive_version)
      values($1, $2, '2026-11', 'test', 'file_export', 2, 250, '[]', repeat('b', 64), $3, 'created', 'mixed_neutral_v1', 2)`, [fileId, company, billing])
    await step(`insert into gridex_invoice_file_archive.mixed_members(company_id, file_id, position, item_id, group_invoice_id)
      values($1, $2, 1, $3, null), ($1, $2, 2, null, $4)`, [company, fileId, single.id, groupId])
    await step('update public.invoice_export_items set export_file_id = $1 where id = $2', [fileId, single.id])
    await restrict(eva)
    expect(await beginTransfer(fileId)).toMatchObject({ status: 'stopped', heldItemIds: [], heldGroupInvoiceIds: [groupId],
      releasedItemIds: [single.id], releasedGroupInvoiceIds: [] })
    expect(await db.query('select 1 from gridex_invoice_file_archive.mixed_members where file_id = $1', [fileId])).toMatchObject({ rows: [] })
    const stop = await db.query<{ mixed_members: unknown[] }>('select mixed_members from public.invoice_export_file_stops where file_id = $1', [fileId])
    expect(stop.rows[0].mixed_members).toHaveLength(2)
  })

  it('överlämning kräver behörighet i rätt bolag', async () => {
    const a = await insertItem(bo)
    const fileId = await createFile([a.id])
    await expect(beginTransfer(fileId, foreignBilling)).rejects.toMatchObject({ code: '42501', message: 'invoice_export_hold_forbidden' })
    await expect(beginTransfer(fileId, foreignBilling, otherCompany)).rejects.toMatchObject({ code: 'P0002', message: 'invoice_file_not_found' })
  })
})

describe('GDPR-RESTRICT-05: släpp efter hävning eller undantag', () => {
  it('ett dokumenterat art. 18.2-undantag för fakturaexport släpper fakturan; den exporteras ensam', async () => {
    const [a, b] = [await insertItem(eva), await insertItem(bo)]
    const restrictionId = await restrict(eva, ['invoice_export', 'communications'])
    await hold([a.id, b.id])
    expect(await release([a.id])).toEqual({ releasedItemIds: [], releasedGroupInvoiceIds: [], stillRestrictedIds: [a.id] })
    expect(await statusOf(a.id)).toMatchObject({ status: 'restricted_review' })
    await call('gridex_record_customer_restriction_exception_v1', company, restrictionId, gdprHandler,
      { operation: 'invoice_export', ground: 'legal_claims', documentation: 'Fakturan behövs för att göra gällande fordran.', evidenceReference: 'F-77' })
    expect(await release([a.id])).toEqual({ releasedItemIds: [a.id], releasedGroupInvoiceIds: [], stillRestrictedIds: [] })
    expect(await statusOf(a.id)).toMatchObject({ status: 'pending', export_file_id: null })
    const alone = await createFile([a.id])
    expect(await beginTransfer(alone)).toMatchObject({ status: 'allowed' })
    expect(await statusOf(b.id)).toMatchObject({ status: 'pending', export_file_id: null })
    expect((await audit('invoice_export.restriction_released'))[0]).toMatchObject({ entity_id: a.id, actor_user_id: billing,
      metadata: expect.objectContaining({ release_basis: 'exception_documented' }) })
  })

  it('hävning släpper en faktura som stoppats vid överlämning; skickade fakturor skickas inte om', async () => {
    const [a, b] = [await insertItem(eva), await insertItem(bo)]
    const fileId = await createFile([a.id, b.id])
    const restrictionId = await restrict(eva)
    await beginTransfer(fileId)
    const rebuilt = await createFile([b.id])
    await beginTransfer(rebuilt)
    await step(`update public.invoice_export_items set status = 'sent' where id = $1`, [b.id])
    await liftRestriction(restrictionId)
    expect(await release([a.id, b.id])).toMatchObject({ releasedItemIds: [a.id], stillRestrictedIds: [] })
    expect(await items([a.id, b.id])).toEqual([
      { id: a.id, status: 'pending', export_file_id: null, provider_status: null },
      { id: b.id, status: 'sent', export_file_id: rebuilt, provider_status: 'file_created' }])
    expect((await audit('invoice_export.restriction_released'))[0].metadata).toMatchObject({ release_basis: 'restriction_lifted', stage: 'transfer' })
    const listed = await call<unknown[]>('gridex_list_invoice_export_restriction_holds_v1', company, billing, 50)
    expect(listed).toEqual([])
  })

  it('listan över spärrade fakturor visar vilka som kan släppas', async () => {
    const a = await insertItem(eva)
    const restrictionId = await restrict(eva)
    await hold([a.id])
    const before = await call<Array<{ invoiceExportItemId: string; releasable: boolean; customerNumber: string }>>(
      'gridex_list_invoice_export_restriction_holds_v1', company, billing, 50)
    expect(before).toEqual([expect.objectContaining({ invoiceExportItemId: a.id, releasable: false, customerNumber: 'F-1', billingMonth: '2026-11' })])
    await liftRestriction(restrictionId)
    expect(await call('gridex_list_invoice_export_restriction_holds_v1', company, billing, 50))
      .toEqual([expect.objectContaining({ invoiceExportItemId: a.id, releasable: true })])
    await expect(call('gridex_list_invoice_export_restriction_holds_v1', company, foreignBilling, 50))
      .rejects.toMatchObject({ message: 'invoice_export_hold_forbidden' })
  })
})
