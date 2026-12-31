// finding: provider-mirror-preserves-credited
// The Capway/provider event processor mirrors the provider invoice state to public.customer_invoices through
// public.gridex_mirror_invoice_provider_portal_status. Its ON CONFLICT DO UPDATE overwrote status without regard
// to the stored Gridex status, so an invoice Gridex had fully credited (or cancelled) was reopened as
// 'overdue'/'paid'/'sent' by a later provider event. The forward migration 20261207950000 leaves a credited or
// cancelled portal invoice untouched and reports the call as 'superseded'. Runs the real function body from
// supabase/schema.sql and the real migration file in PGlite.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261207950000_provider_mirror_preserves_credited.sql', 'utf8')

const OLD_TAIL = `    updated_at=excluded.updated_at;

  return 'applied';`
const NEW_TAIL = `    updated_at=excluded.updated_at
  -- A credited or cancelled invoice is terminal on the Gridex side: a later
  -- provider status never reopens it (status, paid_at and mirror fields stay).
  where invoice.status not in ('credited','cancelled');

  if not found then
    return 'superseded';
  end if;
  return 'applied';`
const PRE_SHA = '1b1429c805f7743ac77a09745da698d4c6d7278bfc52940e0ad96eaba5b0e0d0'
const sha = (value: string) => createHash('sha256').update(value).digest('hex')

function schemaFunction(name: string) {
  const start = schema.indexOf(`CREATE FUNCTION ${name}(`)
  const end = schema.indexOf('\n$$;', start)
  if (start < 0 || end < 0) throw new Error(`Missing function definition for ${name}`)
  return schema.slice(start, end + 4)
}
// 20270120679406 ändrade paid_at i samma funktion efter den här migreringen. Den har ett eget prov.
const LATER_PAID_AT = `    -- A reopened invoice is unpaid again. Otherwise a missing paid_at never clears a stored payment time.
    paid_at=case when excluded.status in ('sent','overdue') then excluded.paid_at
      else coalesce(excluded.paid_at, invoice.paid_at) end,`
const EARLIER_PAID_AT = '    -- As before: a missing paid_at never clears a stored payment time.\n    paid_at=coalesce(excluded.paid_at, invoice.paid_at),'
// Current main body, or the main body rebuilt from a later capture that already holds the forward.
const mirrorPre = schemaFunction('public.gridex_mirror_invoice_provider_portal_status').replace(NEW_TAIL, OLD_TAIL).replace(LATER_PAID_AT, EARLIER_PAID_AT)
const POST_SHA = sha(
  mirrorPre.slice(mirrorPre.indexOf('AS $$') + 5, mirrorPre.lastIndexOf('$$;')).replace(OLD_TAIL, NEW_TAIL),
)
const FN = 'public.gridex_mirror_invoice_provider_portal_status(uuid,uuid,text,jsonb)'

const uuid = (n: number) => `95000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const A = uuid(1), B = uuid(2)
const ITEM_A = uuid(0x10), ITEM_B = uuid(0x20), ITEM_NEW = uuid(0x30)
const CUSTOMER_A = uuid(0x11), CONTRACT_A = uuid(0x12), CUSTOMER_B = uuid(0x21), CONTRACT_B = uuid(0x22)
const PAID_AT = '2026-11-20T10:00:00.000Z'

async function newDb(withMigration: boolean): Promise<PGlite> {
  const db = new PGlite()
  await db.exec(`
    create role service_role; create role anon; create role authenticated;
    create table public.customer_invoices(
      id uuid default gen_random_uuid() primary key, company_id uuid not null, customer_id uuid, customer_contract_id uuid,
      contract_id uuid, billing_underlay_id uuid, partner_export_id uuid, invoice_export_item_id uuid, canonical_export_item_id uuid,
      partner_invoice_reference text, invoice_number text, period_start date, period_end date, total_kwh numeric,
      amount_ex_vat numeric, vat_amount numeric, amount_inc_vat numeric, status text not null default 'draft',
      paid_at timestamptz, source_system text not null default 'manual', raw_payload jsonb not null default '{}',
      updated_at timestamptz not null default now(),
      constraint customer_invoices_status_check check (status = any (array['draft','issued','sent','paid','overdue','cancelled','credited','failed'])));
    create unique index customer_invoices_company_export_item_key on public.customer_invoices(company_id, invoice_export_item_id);
    create table public.invoice_export_items(id uuid primary key, company_id uuid not null, status_payload jsonb);
    grant all on all tables in schema public to service_role;
  `)
  await db.exec(mirrorPre)
  await db.exec(`
    REVOKE ALL ON FUNCTION ${FN} FROM PUBLIC;
    REVOKE ALL ON FUNCTION ${FN} FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION ${FN} TO service_role;
  `)
  expect(await bodySha(db)).toBe(PRE_SHA)
  for (const [company, item] of [[A, ITEM_A], [B, ITEM_B], [A, ITEM_NEW]] as const)
    await db.query('insert into public.invoice_export_items values($1,$2,$3)', [item, company, { last_provider_event_id: 'evt-0' }])
  if (withMigration) await db.exec(migration)
  return db
}

async function bodySha(db: PGlite): Promise<string> {
  const { rows } = await db.query<{ src: string }>(`select prosrc src from pg_proc where oid='${FN}'::regprocedure`)
  return sha(rows[0].src)
}

async function seedInvoice(db: PGlite, company: string, item: string, status: string, paidAt: string | null = null) {
  const [customer, contract] = company === A ? [CUSTOMER_A, CONTRACT_A] : [CUSTOMER_B, CONTRACT_B]
  await db.query(
    `insert into public.customer_invoices(company_id, customer_id, customer_contract_id, contract_id, partner_export_id,
       invoice_export_item_id, canonical_export_item_id, partner_invoice_reference, invoice_number, amount_ex_vat, vat_amount,
       amount_inc_vat, status, paid_at, source_system, raw_payload, updated_at)
     values($1,$2,$3,$3,$4,$4,$4,'guid-orig','INV-1',100,25,125,$5,$6,'canonical_invoice_export','{"origin":"gridex"}','2026-11-01T00:00:00Z')`,
    [company, customer, contract, item, status, paidAt],
  )
}

async function mirror(db: PGlite, company: string, item: string, status: string, opts: { event?: string; paidAt?: string | null; amount?: number } = {}) {
  const event = opts.event ?? 'evt-1'
  await db.query('update public.invoice_export_items set status_payload=$3 where company_id=$1 and id=$2',
    [company, item, { last_provider_event_id: event }])
  const [customer, contract] = company === A ? [CUSTOMER_A, CONTRACT_A] : [CUSTOMER_B, CONTRACT_B]
  const row = {
    company_id: company, customer_id: customer, customer_contract_id: contract, contract_id: contract,
    partner_invoice_reference: 'guid-provider', invoice_number: 'CAP-9', amount_ex_vat: 100, vat_amount: 25,
    amount_inc_vat: opts.amount ?? 125, status, paid_at: opts.paidAt ?? null, source_system: 'canonical_invoice_export',
    raw_payload: { provider_state: status },
  }
  const { rows } = await db.query<{ r: string }>(
    `select public.gridex_mirror_invoice_provider_portal_status($1,$2,$3,$4) r`, [company, item, event, row])
  return rows[0].r
}

async function invoice(db: PGlite, company: string, item: string) {
  const { rows } = await db.query<Record<string, unknown>>(
    `select status, paid_at, invoice_number, partner_invoice_reference, amount_inc_vat::text amount, raw_payload, updated_at
       from public.customer_invoices where company_id=$1 and invoice_export_item_id=$2`, [company, item])
  return rows[0] ?? null
}

describe('gridex_mirror_invoice_provider_portal_status keeps Gridex-terminal invoices (forward 20261207950000)', () => {
  let db: PGlite
  beforeEach(async () => { db = await newDb(true) })

  it('pre-migration body (main) reopens a credited invoice — the confirmed defect', async () => {
    const pre = await newDb(false)
    await seedInvoice(pre, A, ITEM_A, 'credited')
    expect(await mirror(pre, A, ITEM_A, 'overdue')).toBe('applied')
    expect((await invoice(pre, A, ITEM_A))?.status).toBe('overdue')
  })

  it.each(['overdue', 'paid', 'sent', 'cancelled', 'credited'])('a credited invoice stays credited and untouched on provider %s', async status => {
    await seedInvoice(db, A, ITEM_A, 'credited')
    const before = await invoice(db, A, ITEM_A)
    expect(await mirror(db, A, ITEM_A, status, { paidAt: status === 'paid' ? PAID_AT : null })).toBe('superseded')
    expect(await invoice(db, A, ITEM_A)).toEqual(before)
    expect(before?.status).toBe('credited')
    expect(before?.paid_at).toBeNull()
  })

  it.each(['overdue', 'paid', 'sent', 'credited'])('a cancelled invoice stays cancelled on provider %s', async status => {
    await seedInvoice(db, A, ITEM_A, 'cancelled')
    const before = await invoice(db, A, ITEM_A)
    expect(await mirror(db, A, ITEM_A, status, { paidAt: status === 'paid' ? PAID_AT : null })).toBe('superseded')
    expect(await invoice(db, A, ITEM_A)).toEqual(before)
  })

  // Every non-terminal stored status and every provider status the processor can send behaves exactly as main.
  const stored = ['draft', 'issued', 'sent', 'paid', 'overdue', 'failed']
  const incoming = ['sent', 'overdue', 'paid', 'credited', 'cancelled']
  it.each(stored.flatMap(s => incoming.map(i => [s, i] as const)))('unchanged transition %s -> %s', async (from, to) => {
    const pre = await newDb(false)
    for (const target of [pre, db]) await seedInvoice(target, A, ITEM_A, from, from === 'paid' ? PAID_AT : null)
    const opts = { paidAt: to === 'paid' ? '2026-11-25T08:00:00.000Z' : null, amount: 126 }
    expect(await mirror(db, A, ITEM_A, to, opts)).toBe(await mirror(pre, A, ITEM_A, to, opts))
    const [after, main] = [await invoice(db, A, ITEM_A), await invoice(pre, A, ITEM_A)]
    expect({ ...after, updated_at: null }).toEqual({ ...main, updated_at: null })
    expect(after?.status).toBe(to)
    expect(after?.amount).toBe('126')
  })

  it('insert, stale event, missing item and invalid arguments are unchanged', async () => {
    expect(await mirror(db, A, ITEM_NEW, 'sent')).toBe('applied')
    expect((await invoice(db, A, ITEM_NEW))?.status).toBe('sent')
    await db.query(`update public.invoice_export_items set status_payload='{"last_provider_event_id":"evt-9"}' where id=$1`, [ITEM_NEW])
    const { rows } = await db.query<{ r: string }>(
      `select public.gridex_mirror_invoice_provider_portal_status($1,$2,'evt-old','{"status":"paid"}') r`, [A, ITEM_NEW])
    expect(rows[0].r).toBe('superseded')
    expect((await invoice(db, A, ITEM_NEW))?.status).toBe('sent')
    await expect(db.query(`select public.gridex_mirror_invoice_provider_portal_status($1,$2,'evt-1','{}')`, [B, ITEM_A]))
      .rejects.toMatchObject({ code: 'P0002' })
    await expect(db.query(`select public.gridex_mirror_invoice_provider_portal_status($1,$2,' ','{}')`, [A, ITEM_A]))
      .rejects.toMatchObject({ code: '22023' })
  })

  it('tenant isolation: a credited invoice of company A neither blocks nor is touched by company B', async () => {
    await seedInvoice(db, A, ITEM_A, 'credited')
    await seedInvoice(db, B, ITEM_B, 'sent')
    const aBefore = await invoice(db, A, ITEM_A)
    expect(await mirror(db, B, ITEM_B, 'overdue')).toBe('applied')
    expect((await invoice(db, B, ITEM_B))?.status).toBe('overdue')
    expect(await invoice(db, A, ITEM_A)).toEqual(aBefore)
    // Company B can never address company A's export item.
    await expect(mirror(db, B, ITEM_A, 'paid')).rejects.toMatchObject({ code: 'P0002' })
    expect(await invoice(db, A, ITEM_A)).toEqual(aBefore)
  })

  it('keeps security mode, search_path, owner and ACL, and is idempotent', async () => {
    const pre = await newDb(false)
    const meta = async (target: PGlite) => (await target.query(
      `select prosecdef, proconfig, proowner::regrole::text owner, proacl::text acl, provolatile from pg_proc where oid='${FN}'::regprocedure`)).rows[0]
    expect(await meta(db)).toEqual(await meta(pre))
    expect(await bodySha(db)).toBe(POST_SHA)
    await db.exec(migration)
    expect(await bodySha(db)).toBe(POST_SHA)
    expect(await meta(db)).toEqual(await meta(pre))
  })

  it('fails closed with 55000 on an unexpected body and leaves it unchanged', async () => {
    const pre = await newDb(false)
    await pre.exec(mirrorPre.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION').replace("return 'applied';", "return 'applied' ;"))
    const drifted = await bodySha(pre)
    await expect(pre.exec(migration)).rejects.toMatchObject({ code: '55000' })
    expect(await bodySha(pre)).toBe(drifted)
  })
})
