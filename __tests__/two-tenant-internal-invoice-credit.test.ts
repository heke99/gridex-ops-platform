// Two-tenant matrix INV-11: POST /api/internal/invoices/[id]/credit?mode=single_invoice_credit.
// The real route runs against the real gridex_issue_single_invoice_credit_v1
// (migration 20261207900000, installed unchanged in PGlite over the captured
// invoice tables). The company is the admin's operational company, never a
// request value. An admin of company B who credits a company A invoice gets
// 404 and no credit note; company A's invoice is untouched. A forged selected
// company A on B's guard is refused by the operational-company check.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  db: null as unknown as import('@electric-sql/pglite').PGlite,
  guard: null as null | { userId: string; companyId: string; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  memberships: {} as Record<string, string>,
  rpc: [] as Row[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard }),
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  // Membership boundary: an admin operates only the company it is an active member of.
  assertUserCanOperateCompany: async (userId: string, companyId: string | null) => {
    if (!companyId || io.memberships[userId] !== companyId) throw new Error('Du saknar en aktiv bolagskoppling för valt elhandelsbolag.')
    return companyId
  },
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    // QB8-3: the route reads the invoice's stored amount to pay, filtered to the operational company.
    from: (tableName: string) => ({
      select: (columns: string) => {
        const filters: Array<[string, string]> = []
        const chain = {
          eq: (column: string, value: string) => { filters.push([column, value]); return chain },
          maybeSingle: async () => {
            if (tableName !== 'customer_invoices' || filters.map(([column]) => column).join() !== 'company_id,id') {
              throw new Error(`Unexpected synthetic read ${tableName}`)
            }
            const result = await io.db.query<{ row: Row }>(
              'select to_jsonb(i) as row from public.customer_invoices i where company_id = $1 and id = $2',
              filters.map(([, value]) => value))
            const row = result.rows[0]?.row
            return { data: row ? Object.fromEntries(columns.split(',').map(column => [column, row[column] ?? null])) : null, error: null }
          },
        }
        return chain
      },
    }),
    rpc: async (name: string, args: Row) => {
      if (name !== 'gridex_issue_single_invoice_credit_v1') throw new Error(`Unexpected synthetic RPC ${name}`)
      io.rpc.push(args)
      try {
        const result = await io.db.query<{ receipt: unknown }>(
          'select public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,$5,$6) as receipt',
          [args.p_company_id, args.p_original_invoice_id, args.p_actor_user_id, args.p_idempotency_key, args.p_reason,
            JSON.stringify(args.p_lines)])
        return { data: result.rows[0].receipt, error: null }
      } catch (error) {
        const { code, message } = error as { code?: string; message: string }
        return { data: null, error: { code, message } }
      }
    },
  },
}))

const schema = readFileSync('supabase/schema.sql', 'utf8')
function table(qualified: string) {
  const found = schema.match(new RegExp(`CREATE TABLE ${qualified.replace('.', '\\.')} \\([\\s\\S]*?\\n\\);`))?.[0]
  if (!found) throw new Error('Missing captured table: ' + qualified)
  return found
}

const id = (value: number) => `11110000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1)
const invoiceA = id(0xa2), customerA = id(0xa3), lineA = id(0xa4)

let POST: typeof import('@/app/api/internal/invoices/[id]/credit/route').POST
beforeAll(async () => {
  ({ POST } = await import('@/app/api/internal/invoices/[id]/credit/route'))
  io.db = new PGlite()
  await io.db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_invoice_groups; create schema private;
    create function auth.role() returns text language sql stable as $$ select 'service_role'::text $$;
    create table public.companies(id uuid primary key, status text not null default 'active',
      is_active boolean not null default true, is_paused boolean not null default false);
    create table public.customers(id uuid primary key, company_id uuid not null, metadata jsonb not null default '{}');
    create table public.fixture_permissions(actor uuid, company uuid, permission text);
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
      returns boolean language sql stable as $$
        select exists(select from public.fixture_permissions f where (f.actor,f.company,f.permission)=(p_actor_user_id,p_company_id,p_permission)) $$;
  `)
  await io.db.exec(table('public.customer_invoices'))
  await io.db.exec('create unique index customer_invoices_company_id_id_uidx on public.customer_invoices (company_id, id)')
  await io.db.exec(table('public.customer_invoice_lines'))
  await io.db.exec('alter table public.customer_invoice_lines add primary key (id)')
  await io.db.exec(readFileSync('supabase/migrations/20261207900000_single_invoice_credit_notes.sql', 'utf8'))
}, 120_000)

afterAll(async () => { await io.db?.close() })

beforeEach(async () => {
  io.rpc = []
  io.memberships = { [adminA]: companyA, [adminB]: companyB }
  await io.db.exec(`
    set session_replication_role = replica;
    truncate gridex_invoice_groups.single_credit_note_lines, gridex_invoice_groups.single_credit_notes,
      gridex_invoice_groups.single_credit_events, public.customer_invoice_lines, public.customer_invoices,
      public.customers, public.companies, public.fixture_permissions cascade;
    insert into public.companies(id) values ('${companyA}'),('${companyB}');
    insert into public.customers(id,company_id) values ('${customerA}','${companyA}');
    insert into public.fixture_permissions values ('${adminA}','${companyA}','billing_adjustment.full_credit_decide'),
      ('${adminB}','${companyB}','billing_adjustment.full_credit_decide');
    insert into public.customer_invoices(id,company_id,customer_id,source_system,status,currency,issued_at,invoice_number,invoice_reference,
      amount_ex_vat,vat_amount,amount_inc_vat,due_date,updated_at,partner_invoice_reference)
    values ('${invoiceA}','${companyA}','${customerA}','manual','issued','SEK','2026-11-02T08:00:00Z','F-100','ref-a',100.00,25.00,125.00,
      '2026-11-30','2026-12-01T08:00:00Z','ref-a');
    insert into public.customer_invoice_lines(id,company_id,invoice_id,description,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate,sort_order)
    values ('${lineA}','${companyA}','${invoiceA}','El',100.00,25.00,125.00,0.25,1);
    set session_replication_role = origin;
  `)
})

function actAs(userId: string, companyId: string) {
  io.guard = { userId, companyId, roles: ['admin'], permissions: ['billing_underlay.export'], isPlatformAdmin: false }
}

function credit(key: string) {
  // A hostile request also names company A; the route has no request-level company input.
  return POST(new NextRequest(`https://ops.example.test/api/internal/invoices/${invoiceA}/credit?mode=single_invoice_credit&company=${companyA}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idempotency_key: key, reason: 'Fel pris' }),
  }), { params: Promise.resolve({ id: invoiceA }) })
}

const creditNotes = async () =>
  (await io.db.query<{ n: number }>('select count(*)::int n from gridex_invoice_groups.single_credit_notes')).rows[0].n
const invoiceAStatus = async () =>
  (await io.db.query<{ status: string }>('select status from public.customer_invoices where id=$1', [invoiceA])).rows[0].status

describe('INV-11 internal single invoice credit', () => {
  it('returns 404 to an admin of company B for a company A invoice and issues no credit', async () => {
    actAs(adminB, companyB)
    const response = await credit('two-tenant-b-0001')
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ code: 'single_credit_original_missing' })
    expect(io.rpc).toEqual([expect.objectContaining({ p_company_id: companyB, p_original_invoice_id: invoiceA })])
    expect(await creditNotes()).toBe(0)
    expect(await invoiceAStatus()).toBe('issued')
  })

  it('refuses a company B admin whose guard selects company A before the credit command runs', async () => {
    actAs(adminB, companyA)
    const response = await credit('two-tenant-b-0002')
    expect(response.status).toBe(500)
    expect(io.rpc).toEqual([])
    expect(await creditNotes()).toBe(0)
    expect(await invoiceAStatus()).toBe('issued')
  })

  it('credits the invoice for an admin of company A (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await credit('two-tenant-a-0001')
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ original_invoice_id: invoiceA, amount_inc_vat: '-125.00', original_status: 'credited' })
    expect(await creditNotes()).toBe(1)
  })
})
