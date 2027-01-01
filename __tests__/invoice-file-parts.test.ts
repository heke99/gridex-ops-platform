import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { invoiceFileParts } from '@/lib/billing/invoiceFileParts'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'

vi.mock('server-only', () => ({}))
const ports = vi.hoisted(() => ({ rpc: vi.fn(), holds: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc } }))
vi.mock('@/lib/billing/selfBillingInvoiceHolds', () => ({ listSelfBillingInvoiceHolds: ports.holds }))
import { previewInvoiceFileGroups, previewInvoiceFileSelection } from '@/lib/billing/invoiceFileExport'
import { readSignedInvoiceFileIntent, signInvoiceFileIntent } from '@/lib/billing/invoiceFileIntentToken'

const id = (n: number) => 'aa000000-0000-4000-8000-' + String(n).padStart(12, '0')
const reviewHash = 'a'.repeat(64)
const ordinary = Array.from({ length: 1001 }, (_, n) => ({
  itemId: id(n), approvedBy: id(9900), approvedAt: '2026-12-01T10:00:00Z', reviewHash,
}))
const grouped = Array.from({ length: 1002 }, (_, n) => ({ invoiceId: id(2000 + n), reviewHash }))
const context = { companyId: id(9000), actorUserId: id(9100), billingMonth: '2026-12' }
const scope = { provider: 'file_export', environment: 'test' } as const

it('alla valda efter spärrar, med blandad del och enbart grupper, kan läsas exakt en gång', async () => {
  ports.rpc.mockResolvedValueOnce({ data: [...ordinary].reverse() }).mockResolvedValueOnce({ data: [...grouped].reverse() })
  ports.holds.mockResolvedValue([{invoiceExportItemId:id(1)},{invoiceExportItemId:id(998)}])
  const selection = await previewInvoiceFileSelection({ ...context, ...scope })
  const groups = await previewInvoiceFileGroups({ ...context, ...scope })
  const parts = invoiceFileParts({ ...scope, selection, groups })
  expect(parts.map(part => [part.selection.length, part.groups?.length])).toEqual([[999,1],[0,1000],[0,1]])
  const signed = parts.map((part, i) => signInvoiceFileIntent({ ...context, intentId: id(i), scope: part }))
  const decoded = signed.map(token => readSignedInvoiceFileIntent(token).scope)
  expect(decoded.flatMap(part => part.selection)).toEqual(ordinary.filter((_, n) => n !== 1 && n !== 998))
  expect(decoded.flatMap(part => part.groups ?? [])).toEqual(grouped)
  const oversized = signInvoiceFileIntent({ ...context, intentId: id(0), scope:{ ...scope, selection: ordinary } })
  expect(() => readSignedInvoiceFileIntent(oversized)).toThrow()
})

it('nekar dubbletter även över delgränsen och mellan vanliga fakturor och grupper', () => {
  const group = { ...grouped[0], invoiceId: grouped[0].invoiceId.toUpperCase() }
  expect(() => invoiceFileParts({ ...scope, selection: [], groups: [...grouped, group] })).toThrow()
  expect(() => invoiceFileParts({ ...scope, selection: ordinary, groups: [{ ...group, invoiceId: id(0) }] })).toThrow()
})

it('båda SQL-förhandsvisningarna läser hela månaden och bara valt bolag', async () => {
  const db = new PGlite()
  try {
    const schema = readFileSync('supabase/schema.sql', 'utf8')
    const migration = '20270120680320_invoice_file_preview_parts.sql'
    await db.exec(`
      create schema auth; create schema gridex_billing_source; create schema gridex_invoice_groups; create schema gridex_invoice_file_archive;
      create function auth.role() returns text language sql as $$select 'service_role'::text$$;
      create function public.gridex_actor_has_company_permission(uuid,uuid,text) returns boolean language sql as $$select $1 is not null$$;
      create function gridex_billing_source.open_correction_reason_v1(uuid,uuid) returns text language sql as $$select null::text$$;
      create function gridex_billing_source.invoice_group_corrected_v1(uuid,uuid) returns boolean language sql as $$select false$$;
      create table invoice_export_runs(id uuid,company_id uuid,billing_month text,provider text,environment text);
      create table invoice_export_items(id uuid,company_id uuid,export_run_id uuid,status text,export_file_id uuid,metadata jsonb,provider text,environment text,billing_underlay_id uuid);
      create table customer_invoices(id uuid,company_id uuid,invoice_export_item_id uuid,amount_to_pay int,status text);
      create table gridex_invoice_groups.drafts(company_id uuid,invoice_id uuid,billing_month text,environment text,provider text);
      create table gridex_invoice_groups.issue_outcomes(company_id uuid,invoice_id uuid,outcome text,review_hash text);
      create table gridex_invoice_groups.customer_documents(company_id uuid,invoice_id uuid);
      create table gridex_invoice_file_archive.mixed_members(company_id uuid,group_invoice_id uuid);
      insert into invoice_export_runs values(gen_random_uuid(),'${context.companyId}','2026-12','file_export','test');
      insert into invoice_export_items select gen_random_uuid(),company_id,id,'pending',null,'{"approval":{"status":"approved"}}',provider,environment,null from invoice_export_runs cross join generate_series(1,2001);
      insert into customer_invoices select gen_random_uuid(),company_id,id,1,'issued' from invoice_export_items;
      insert into gridex_invoice_groups.drafts select company_id,id,'2026-12','test','file_export' from customer_invoices;
      insert into gridex_invoice_groups.issue_outcomes select company_id,id,'issued','${reviewHash}' from customer_invoices;
      insert into gridex_invoice_groups.customer_documents select company_id,id from customer_invoices;
    `)
    for (const name of ['gridex_preview_invoice_file_selection_v2','gridex_preview_mixed_invoice_group_selection_v1']) {
      const start = schema.indexOf('CREATE FUNCTION public.' + name + '(')
      expect(start).toBeGreaterThan(0)
      await db.exec(schema.slice(start, schema.indexOf('$$;', start) + 3))
    }
    const queries = ["gridex_preview_invoice_file_selection_v2($1,'2026-12','file_export','test')",
      "gridex_preview_mixed_invoice_group_selection_v1($1,'2026-12','test',$1)"]
    const count = async (q: string, company = context.companyId) => (await db.query<{ n: number }>('select jsonb_array_length('+q+') n',[company])).rows[0].n
    if (!isCaptured(migration)) for (const query of queries) await expect(count(query)).rejects.toThrow('invoice_file_selection_too_large')
    await applyForwardMigration(db,migration)
    for (const query of queries) {
      expect(await count(query)).toBe(2001)
      expect(await count(query,id(9101))).toBe(0)
    }
    await expect(count(queries[1].replace('test\',$1', "test',null"))).rejects.toThrow('invoice_file_prepare_forbidden')
  } finally { await db.close() }
}, 90_000)
