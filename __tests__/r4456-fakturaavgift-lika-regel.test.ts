// r4456: 25.18, 12 kap. 28 § elmarknadslagen. Samma regel finns i koden och i databasen.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { isInvoiceFeeComponent } from '@/lib/customer-contracts/invoiceFeeRule'
it('koden och databasen ger samma svar för 20 000 slumpade rader, även när villkoren är null i JSON', async () => {
  const sql = readFileSync('supabase/migrations/20270120676101_fee_billed_on_invoice.sql', 'utf8')
  const fn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.gridex_is_invoice_fee_component_v1'), sql.indexOf('REVOKE ALL ON FUNCTION public.gridex_is_invoice_fee_component_v1'))
  const db = new PGlite(); await db.exec(fn)
  let s = 7; const r = (n: number) => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n }
  const pick = <T,>(a: T[]) => a[r(a.length)]
  const codes = [undefined, null, '', 'monthly_fee', ' Invoice_Fee ', 'invoice_administration_fee', 'fixed_monthly_fee', 'admin_fee', 'addon', 'custom_addon', 'discount', 'monthly_discount', 'reminder_fee', 'paper_invoice', 'late_fee', 'start_fee', 'extra_1']
  const names = [undefined, null, '', 'Månadsavgift', 'MÅNADSAVGIFT inkl. fakturaavgift', 'Manadsavgift faktura', 'Månadsavgift för e-faktura', 'Månadsavgift för faktura', 'MÅNADSAVGIFT för varje pappersfaktura', 'Månadsavgift för e-faktura ingår', 'Månadsavgift, faktureras månadsvis', 'Avgift för e-faktura', 'Startavgift för ny kund faktureras en gång', 'Avgift för tilläggstjänst faktureras månadsvis', 'Brytavgift för avtal på SLUTFAKTURAN', 'Avgift för faktura på slutfakturan', 'Faktura', 'Avgift', 'Rad på fakturan', 'Pappersfaktura ingår', 'Utskick', 'Pappersfaktura', 'FAKTURERINGSAVGIFT', 'Avgift för Öl och faktura', 'AVGIFT FÖR din FAKTURA', 'Aviavgift', 'Påminnelseavgift', 'PÅMINNELSE faktura avgift', 'Kravavgift', 'Inkassoavgift', 'Dröjsmålsränta', 'Rabatt på pappersfaktura', 'Produktionsersättning', 'fakturaavgift\n', 'Faktura-avgift', 'Administrationsavgift']
  const conds = [undefined, null, {}, { invoice_delivery_methods: ['paper'] }, { invoice_delivery_methods: ['paper', 'email'] }, { invoice_delivery_methods: [] }, { invoice_delivery_methods: 'paper' }, [], 'x']
  const rows = Array.from({ length: 20000 }, () => { const o: Record<string, unknown> = {}; const set = (t: Record<string, unknown>, k: string, v: unknown) => { if (v !== undefined) t[k] = v }
    for (const k of ['component_code', 'componentType', 'component_type']) if (r(2)) set(o, k, pick(codes)); for (const k of ['name', 'customer_name', 'label', 'invoice_line_name']) if (!r(3)) set(o, k, pick(names))
    if (!r(4)) set(o, 'calculation_type', pick([null, 'discount_fixed', 'fixed_once'])); if (!r(4)) set(o, 'calculationType', pick(['discount_x', 'per_month'])); if (!r(3)) set(o, 'conditions', pick(conds))
    if (r(2)) { const m: Record<string, unknown> = {}; if (r(2)) set(m, 'component_key', pick(codes)); if (!r(3)) set(m, 'conditions', pick(conds)); if (!r(3)) set(m, 'customer_name', pick(names)); o.metadata = m }
    return o })
  const { rows: out } = await db.query<{ v: boolean }>('select public.gridex_is_invoice_fee_component_v1(value) v from jsonb_array_elements($1::jsonb) with ordinality order by ordinality', [JSON.stringify(rows)])
  const different = rows.filter((row, i) => out[i].v !== isInvoiceFeeComponent(row))
  expect(out).toHaveLength(rows.length)
  expect(out.filter(row => row.v).length).toBeGreaterThan(1000)
  expect(different.slice(0, 5)).toEqual([])
  await db.close()
}, 60_000)
