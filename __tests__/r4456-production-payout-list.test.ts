// r4456: PF.16, PB.07
// Betalningslistan ska innehålla varje godkänd utbetalning, även när de är fler än 1000. Databasen är riktig.
import { beforeEach, expect, it, vi } from 'vitest'
import { db, id, setupSelfBillingDocuments, value } from './helpers/selfBillingDocuments'
import { openInvoiceGates } from './helpers/productionInvoice'

const io = vi.hoisted(() => ({ company: '', actor: '', between: null as null | ((call: number) => Promise<unknown>), calls: 0 }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Record<string, unknown>) => {
  const keys = Object.keys(args)
  const data = (await db.query<{ v: unknown }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) v`, keys.map(key => args[key]))).rows[0].v
  io.calls += 1; await io.between?.(io.calls)
  return { data, error: null }
} } }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: async () => ({ userId: io.actor }) }))
vi.mock('@/lib/customers/protectedCustomerMask', () => ({ withProtectedCustomerMask: (run: unknown) => run }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: io.company }) }))
import { GET } from '@/app/admin/billing/production/utbetalningar/route'
import { readApprovedPayouts, readPayoutOverview } from '@/lib/production/payouts'
import { oreFromKronor } from '@/lib/production/oreText'

setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120660001_production_settings_balance_payouts'], ['billing_underlay.export', 'billing_underlay.read', 'customers.read'])
const raw = async (sql: string, params: unknown[] = []) => { await db.exec('set session_replication_role=replica'); try { return await db.query(sql, params) } finally { await db.exec('set session_replication_role=origin').catch(() => undefined) } }
/** Kunder med en bokning och en utbetalning var. Beloppen är olika och ojämna i ören. */
async function payouts(count: number, status: 'approved' | 'proposed' | 'confirmed', n = 1, from = 0) {
  const key = `('00000000-0000-4000-9000-'||lpad((${n * 1_000_000 + from}+g)::text,12,'0'))`
  await raw(`insert into public.customers(id,company_id,customer_number,full_name) select ${key}::uuid,$1,'P'||(${from}+g),'Kund '||(${from}+g) from generate_series(1,$2::int) g`, [id(n), count])
  await raw(`insert into gridex_production_settings.production_payouts(company_id,customer_id,amount_ore,reason,status,proposed_by,proposed_at,approved_by,approved_at,account_last_digits,completed_by,completed_at)
    select $1,${key}::uuid,10001+g*37,'final',$3,$4,now()-g*interval '1 minute',case when $3<>'proposed' then $4::uuid end,case when $3<>'proposed' then now() end,case when $3<>'proposed' then '1234' end,
     case when $3='confirmed' then $4::uuid end,case when $3='confirmed' then now() end from generate_series(1,$2::int) g`, [id(n), count, status, id(n + 10)])
  await raw(`insert into gridex_production_settings.credit_ledger(company_id,customer_id,kind,amount_ore,reason,created_by) select $1,${key}::uuid,'opening',50000,'Prov',$3 from generate_series(1,$2::int) g`, [id(n), count, id(n + 10)])
}
const inDatabase = (n = 1) => value<{ count: number; ore: string }>(`select jsonb_build_object('count',count(*),'ore',sum(amount_ore)::text) from gridex_production_settings.production_payouts where company_id=$1 and status='approved'`, [id(n)])
const file = async () => {
  const answer = await GET(), text = await answer.text(), lines = text.replace('\ufeff', '').split('\r\n').slice(1)
  return { status: answer.status, text, lines, ore: String(lines.reduce((sum, line) => sum + BigInt(oreFromKronor(line.split(';')[2]) ?? 0), BigInt(0))) }
}
beforeEach(async () => { await openInvoiceGates(); Object.assign(io, { company: id(1), actor: id(11), between: null, calls: 0 }) })

it.each([501, 1000, 1203])('%i godkända: alla finns i filen och summan är databasens', async count => {
  await payouts(count, 'approved'); await payouts(3, 'approved', 2); await payouts(4, 'proposed', 1, 5000)
  const expected = await inDatabase(), csv = await file()
  expect(expected.count).toBe(count); expect(csv.lines).toHaveLength(count); expect(csv.ore).toBe(expected.ore); expect(new Set(csv.lines.map(line => line.split(';')[0])).size).toBe(count)
  // Det andra bolaget får bara sina.
  Object.assign(io, { company: id(2), actor: id(12) }); expect((await file()).ore).toBe((await inDatabase(2)).ore); expect((await file()).lines).toHaveLength(3)
  await expect(readApprovedPayouts(id(1), id(12))).rejects.toThrow('production_balance_forbidden')
}, 120_000)
it('listan på sidan har alla som inte är klara, och bara de avslutade begränsas', async () => {
  await payouts(700, 'approved'); await payouts(650, 'proposed', 1, 2000); await payouts(520, 'confirmed', 1, 4000)
  const overview = await readPayoutOverview(id(1), id(11)), number = (status: string) => overview.payouts.filter(row => row.status === status).length
  expect([number('approved'), number('proposed'), number('confirmed'), overview.finishedPayouts]).toEqual([700, 650, 500, 520]); expect(overview.payouts[0].name).toMatch(/^Kund /)
}, 120_000)
it('läser om när något ändras medan sidorna läses, och lämnar ingen fil när det aldrig blir lugnt', async () => {
  await payouts(600, 'approved')
  const pay = () => raw(`update gridex_production_settings.production_payouts set status='confirmed',completed_by=$1,completed_at=now() where id=(select min(id::text)::uuid from gridex_production_settings.production_payouts where status='approved')`, [id(11)])
  io.between = async call => { if (call === 1) await pay() }
  const once = await file(); expect(once.lines).toHaveLength(599); expect(once.ore).toBe((await inDatabase()).ore)
  io.between = pay; const never = await file(); expect(never.status).toBe(409); expect(never.text).toContain('Ingen fil har skapats')
}, 120_000)
it('märker att en betald utbetalning har bytts mot en ny på samma belopp', async () => {
  await payouts(600, 'approved'); const before = await inDatabase()
  const lowest = await value<string>(`select min(id::text) from gridex_production_settings.production_payouts where status='approved'`)
  io.between = async call => { if (call !== 1) return
    await raw(`insert into gridex_production_settings.production_payouts(id,company_id,customer_id,amount_ore,reason,status,proposed_by,approved_by,approved_at,account_last_digits) select 'ffffffff-ffff-4fff-8fff-ffffffffffff',company_id,customer_id,amount_ore,reason,status,proposed_by,approved_by,approved_at,'9999' from gridex_production_settings.production_payouts where id=$1`, [lowest])
    await raw(`update gridex_production_settings.production_payouts set status='confirmed',completed_by=$1,completed_at=now() where id=$2`, [id(11), lowest]) }
  const list = await readApprovedPayouts(id(1), id(11)); expect(await inDatabase()).toEqual(before); expect(list).toMatchObject({ count: before.count, ore: before.ore }); expect(io.calls).toBeGreaterThan(2)
  expect(list.payouts.map(row => row.id)).not.toContain(lowest); expect(list.payouts.map(row => row.accountLastDigits)).toContain('9999')
}, 120_000)
it('säger till när skyddade kunder saknas i filen', async () => {
  await payouts(5, 'approved')
  await db.exec(`create or replace function public.gridex_protected_customer_access_v1(p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid,p_subject text default 'card') returns text language sql as $f$ select case when right(p_customer_id::text,1)='2' then 'denied' else 'none' end $f$`)
  const list = await readApprovedPayouts(id(1), id(11)); expect(list).toMatchObject({ count: 5, hiddenCount: 1, ore: (await inDatabase()).ore }); expect(list.payouts).toHaveLength(4)
  const csv = await file(); expect(csv.text).toContain('OBS: 1 godkända utbetalningar till skyddade kunder saknas'); expect(csv.text).not.toContain('Kund 2;')
})
