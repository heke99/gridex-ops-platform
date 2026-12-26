// r4456: PB.07, PM.07, NY.11, PF.16
// Hela vägen: fakturan godkänns, slutfakturan blir klar, förslaget kommer av sig självt, en person godkänner och bolaget betalar.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { agreement, db, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { approveInvoice, balance, invoiceDraft, ledger, openInvoiceGates, plan, refused } from './helpers/productionInvoice'

const io = vi.hoisted(() => ({ companies: [] as string[], broken: '' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: () => { const q = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: io.companies.map(id => ({ id })), error: null }) }; return q },
  rpc: async (name: string, args: { p_company_id: string }) => {
    if (args.p_company_id === io.broken) return { data: null, error: { code: 'XX000' } }
    return { data: (await db.query<{ v: unknown }>(`select public.${name}($1) v`, [args.p_company_id])).rows[0].v, error: null }
  },
} }))
import { runProductionFinalPayouts } from '@/lib/production/finalPayouts'

setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120660001_production_settings_balance_payouts'], ['billing_underlay.export', 'billing.settings.manage'])
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date())
const shift = (days: number) => new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10)
const raw = async (sql: string, params: unknown[] = []) => { await db.exec('set session_replication_role=replica'); try { await db.query(sql, params) } finally { await db.exec('set session_replication_role=origin') } }
const leave = (day: string | null, n = 1) => raw('update public.customer_supply_periods set end_date=$2,actual_end_date=null where company_id=$1', [id(n), day])
const finalTask = (day: string, n = 1) => db.query(`insert into public.customer_operation_tasks(company_id,customer_id,task_type,title,metadata) values ($1,$2,'final_invoice_pending','Slutfaktura',jsonb_build_object('supply_end_date',$3::text))`, [id(n), id(n + 20), day])
const finalInvoiceDone = (n = 1) => db.query(`update public.customer_operation_tasks set status='completed' where company_id=$1 and task_type='final_invoice_pending'`, [id(n)])
const run = (n = 1) => value<{ created: number; waiting: number }>('select public.ediel_run_production_final_payouts_v1($1)', [id(n)])
const book = (amount: number, n = 1, request = 700 + n, kind = 'opening') => value('select public.ediel_book_production_balance_v1($1,$2,$3,$4,$5,$6,$7)', [id(n), id(n + 10), id(n + 20), id(request), kind, amount, 'Prov'])
const payouts = async (n = 1) => (await db.query<{ id: string; amount_ore: number; reason: string; status: string; proposed_by: string | null }>('select id,amount_ore::int,reason,status,proposed_by from gridex_production_settings.production_payouts where company_id=$1 order by proposed_at', [id(n)])).rows
const cases = async (n = 1) => (await db.query<{ status: string; description: string; reasons: string[] }>(`select status,description,metadata->'reasons' reasons from public.customer_operation_tasks where company_id=$1 and task_type='production_final_payout' order by created_at`, [id(n)])).rows
const approve = (payout: string) => value('select public.ediel_approve_production_payout_v1($1,$2,$3,$4)', [id(1), id(11), payout, '1234'])
const complete = (payout: string, outcome: string) => value('select public.ediel_complete_production_payout_v1($1,$2,$3,$4,$5)', [id(1), id(11), payout, outcome, 'Verifikat A1'])
beforeEach(async () => { await openInvoiceGates(); Object.assign(io, { companies: [id(1), id(2)], broken: '' }); for (const n of [1, 2, 3]) await db.query('update public.user_profiles set full_name=$2 where id=$1', [id(n + 10), `Handläggare ${n}`]) })

describe('det som är kvar när kunden slutar', () => {
  it('blir ett förslag när slutfakturan är klar, och betalas efter godkännande', async () => {
    await db.query(`update public.customers set customer_type='private' where id=$1`, [id(21)])
    await vat(1); await agreement(1); await statement(); await invoiceDraft({ amount: 40 }); await plan(); await approveInvoice()
    await leave(shift(-10)); await finalTask(shift(-10)); expect(await balance()).toBe(2000)
    // Slutfakturan är inte klar: inget förslag, och ingen extra uppgift inom sex veckor.
    expect(await runProductionFinalPayouts()).toEqual({ companies: 2, created: 0, waiting: 0, failed: 0 }); expect(await payouts()).toEqual([]); expect(await cases()).toEqual([])
    await finalInvoiceDone()
    expect(await runProductionFinalPayouts()).toMatchObject({ created: 1 }); expect(await runProductionFinalPayouts()).toMatchObject({ created: 0 })
    const [payout, ...more] = await payouts(); expect(more).toEqual([])
    expect(payout).toMatchObject({ amount_ore: 2000, reason: 'final', status: 'proposed', proposed_by: null })
    // Förslaget bokar inget. Först en person godkänner, sedan betalar bolaget.
    expect(await balance()).toBe(2000)
    await approve(payout.id); expect(await balance()).toBe(0); await complete(payout.id, 'confirmed')
    expect((await ledger()).map(([kind]) => kind)).toEqual(['credited', 'applied', 'payout_approved', 'payout_confirmed'])
    expect(await run()).toMatchObject({ created: 0, waiting: 0 }); expect(await payouts()).toHaveLength(1)
    expect(await value(`select count(*)::int from public.audit_logs where company_id=$1 and action='production_payout.proposed' and actor_user_id is null`, [id(1)])).toBe(1)
  })
  it('blir en uppgift när det blir stående över sex veckor, och uppgiften stängs när pengarna är betalda', async () => {
    await book(500); await finalTask(shift(-42)); await leave(shift(-42)); expect(await run()).toMatchObject({ created: 0, waiting: 0 })
    await leave(shift(-43)); expect(await run()).toMatchObject({ created: 0, waiting: 1 }); await run()
    expect(await cases()).toMatchObject([{ status: 'open', reasons: ['final_invoice_pending'], description: 'Kundens leverans eller produktion har slutat och pengar är kvar. Uppgiften om slutfaktura är inte klar.' }])
    // Förslaget finns men ingen godkänner: samma uppgift, nytt skäl.
    await finalInvoiceDone(); expect(await run()).toMatchObject({ created: 1, waiting: 1 })
    expect(await cases()).toMatchObject([{ status: 'open', reasons: ['payout_proposed'] }])
    const [payout] = await payouts(); await approve(payout.id); await run(); expect(await cases()).toMatchObject([{ reasons: ['payout_approved'], description: expect.stringContaining('inte markerad som betald') }])
    await complete(payout.id, 'confirmed'); await run(); expect(await cases()).toMatchObject([{ status: 'completed' }])
  })
  it('väntar på bolagets utbetalningsdag innan ett godkänt belopp räknas som stående', async () => {
    await book(500); await leave(shift(-60)); await run()
    await raw('update gridex_production_settings.production_payouts set due_on=$1', [today]); await run(); expect((await cases()).map(c => c.status)).toEqual(['completed'])
    await raw('update gridex_production_settings.production_payouts set due_on=$1', [shift(-1)]); expect(await run()).toMatchObject({ waiting: 1 })
  })
  it('visar genast det som kräver en person: dödsbo, uppdraget och ett tillbakadraget förslag', async () => {
    await leave(shift(-1)); await book(500); await run()
    const [first] = await payouts(); await complete(first.id, 'cancelled')
    expect(await run()).toMatchObject({ created: 0, waiting: 1 }); expect((await cases())[0].reasons).toEqual(['withdrawn'])
    await book(100, 1, 710, 'correction'); expect(await run()).toMatchObject({ created: 1, waiting: 0 }); expect((await payouts())[1].amount_ore).toBe(600)
    await leave(shift(-1), 2); await book(700, 2)
    await raw(`insert into public.customer_legal_records(company_id,customer_id,kind,occurred_on,legal_basis) values ($1,$2,'estate_case','2026-01-02','Prov')`, [id(2), id(22)])
    await raw(`update gridex_production_settings.term_versions set mandate=jsonb_set(mandate,'{payout}','{"included":false,"responsible":"Köparen"}') where company_id=$1 and mandate is not null`, [id(2)])
    expect(await run(2)).toMatchObject({ created: 0, waiting: 1 }); expect((await cases(2))[0].reasons).toEqual(['estate', 'mandate'])
  })
  it('slutar bara produktionen betalar ett bolag som alltid betalar ut även det som är under minsta beloppet', async () => {
    await statement(); await leave(shift(-1)); await book(500)
    await raw(`insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date) select $1,company_id,customer_id,$2,'2026-01-01' from public.customer_supply_periods where company_id=$3 limit 1`, [id(790), id(791), id(1)])
    await raw(`update gridex_production_settings.compensation_statements set holds='[{"code":"legacy_underlay_exists"}]' where company_id=$1`, [id(1)])
    // Bolaget drar av på elfakturan: pengarna används på nästa faktura.
    expect(await run()).toMatchObject({ created: 0 })
    await db.query(`insert into gridex_production_settings.settlement_settings(company_id,valid_from,mode,minimum_payout_ore,payout_day,account_verification,created_by) values ($1,'2026-01-01','pay_out',10000,25,'Kontroll',$2)`, [id(1), id(11)])
    expect(await run()).toMatchObject({ created: 1 }); expect(await payouts()).toMatchObject([{ amount_ore: 500, reason: 'final' }])
  })
  it('rör inte en kund som är kvar, och inte ett annat bolag', async () => {
    await leave(null); await book(500); await leave(shift(-1), 2); await book(700, 2)
    expect(await run()).toMatchObject({ created: 0, waiting: 0 }); expect(await payouts(2)).toEqual([])
    await run(2); expect(await payouts()).toEqual([]); expect(await payouts(2)).toHaveLength(1)
    await db.exec(`create or replace function auth.role() returns text language sql stable as $f$ select 'authenticated'::text $f$`); expect(await refused(() => run(2))).toBe('production_settings_forbidden')
  })
  it('ett fel hos ett bolag stoppar inte nästa, men syns', async () => {
    await leave(shift(-1), 2); await book(700, 2); io.broken = id(1)
    await expect(runProductionFinalPayouts()).rejects.toThrow('production_final_payouts_failed:1'); expect(await payouts(2)).toHaveLength(1)
  })
})
