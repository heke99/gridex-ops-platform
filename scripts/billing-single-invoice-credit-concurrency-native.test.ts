// finding: BILLNEG01.04
// masterplan: none (billing scenario native proofs)
// BILLNEG01.04 concurrency proof: two REAL database connections (two psql sessions against the owned local stack)
// credit the same single invoice at the same time. The issuer locks the original invoice (FOR UPDATE), so the second
// transaction waits for the first one's COMMIT and then sees the remaining amount. The first transaction holds its
// lock with pg_sleep before COMMIT; a third connection polls pg_stat_activity and requires A to be in pg_sleep and then B
// to be waiting on a Lock before anything is released, so the overlap is proven rather than timing luck.
// Expected: when the sum of the two partial credits exceeds the invoice exactly one succeeds (the other is refused with
// single_invoice_credit_exceeds_remaining); when the sum fits, both succeed with distinct credit numbers. The total
// credited amount never exceeds the invoice amount. Partial credits leave the original's status unchanged; when the
// two racing credits together cover every line, the later committer marks the original 'credited' through the real
// customer_invoices triggers while its amounts stay unchanged.
// Owned offline native stack only (nativeSql refuses anything but the local stack). The PGlite suite
// __tests__/billneg0104-single-invoice-credit-sql.test.ts proves the same SQL single-threaded.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { seedNormalSwitchNativeFixture, nativeSql as sql, literal } from '@/scripts/helpers/billing-normal-switch-native-fixture'
import { createCustomerRecordRetentionNativeUser as nativeUser } from '@/scripts/helpers/ediel-customer-record-retention-native-fixture'

const DB_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const PERMISSION = 'billing_adjustment.full_credit_decide'

type Outcome = { code: number | null; stdout: string; stderr: string }

/** One psql session = one connection. Holds the transaction open for holdSeconds after the issuer call. */
function session(script: string): Promise<Outcome> {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw new Error('owned_local_only')
  return new Promise((resolve, reject) => {
    const child = spawn('psql', [DB_URL, '-XAtq', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', stderr = ''
    child.stdout.on('data', d => { stdout += d })
    child.stderr.on('data', d => { stderr += d })
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
    child.stdin.end(script)
  })
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function issueScript(c: { companyId: string; invoiceId: string; actor: string; key: string; lineId: string; amount: string; holdSeconds: number; app: string }) {
  return `SET application_name = ${literal(c.app)};
BEGIN;
SET LOCAL request.jwt.claim.role='service_role';
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SELECT public.gridex_issue_single_invoice_credit_v1(${literal(c.companyId)},${literal(c.invoiceId)},${literal(c.actor)},${literal(c.key)},
  'Samtidighetsprov',${literal(JSON.stringify([{ line_id: c.lineId, amount_ex_vat: c.amount }]))}::jsonb)->>'creditNumber';
SELECT pg_sleep(${c.holdSeconds});
COMMIT;`
}

async function invoice(companyId: string, customerId: string) {
  const invoiceId = randomUUID(), lineId = randomUUID(), feeId = randomUUID()
  sql(`INSERT INTO public.customer_invoices(id,company_id,customer_id,source_system,status,currency,issued_at,invoice_number,invoice_reference,partner_invoice_reference,amount_ex_vat,vat_amount,amount_inc_vat)
    VALUES(${literal(invoiceId)},${literal(companyId)},${literal(customerId)},'manual','issued','SEK','2026-11-02T08:00:00Z',${literal('F-' + invoiceId.slice(0, 8))},${literal('ref-' + invoiceId)},${literal('partner-' + invoiceId)},300.00,75.00,375.00);
    INSERT INTO public.customer_invoice_lines(id,company_id,invoice_id,description,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate,sort_order)
    VALUES(${literal(lineId)},${literal(companyId)},${literal(invoiceId)},'El',200.00,50.00,250.00,0.25,1),
          (${literal(feeId)},${literal(companyId)},${literal(invoiceId)},'Fast avgift',100.00,25.00,125.00,0.25,2);
    SELECT to_jsonb(true)`)
  return { invoiceId, lineId, feeId }
}

const creditedInc = (invoiceId: string) => sql<string>(`SELECT to_jsonb(coalesce(sum(amount_inc_vat),0)::text) FROM gridex_invoice_groups.single_credit_notes WHERE original_invoice_id=${literal(invoiceId)}`)
const original = (invoiceId: string) => sql<{ status: string; amount_inc_vat: string }>(`SELECT jsonb_build_object('status',status,'amount_inc_vat',amount_inc_vat::text) FROM public.customer_invoices WHERE id=${literal(invoiceId)}`)
const noteCount = (invoiceId: string) => sql<number>(`SELECT to_jsonb(count(*)) FROM gridex_invoice_groups.single_credit_notes WHERE original_invoice_id=${literal(invoiceId)}`)

/** Third connection: waits until a backend with this application_name matches the condition (wait event), or fails. */
async function waitForBackend(app: string, condition: string, what: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const found = sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM pg_stat_activity WHERE application_name=${literal(app)} AND ${condition}))`)
    if (found) return
    await pause(100)
  }
  throw new Error(`overlap_not_proven: ${what}`)
}

async function race(first: string, second: string, secondLine: 'energy' | 'fee' = 'energy') {
  const f = await seedNormalSwitchNativeFixture()
  const actor = await nativeUser(f.companyId, [PERMISSION])
  const { invoiceId, lineId, feeId } = await invoice(f.companyId, f.customerId)
  const base = { companyId: f.companyId, invoiceId, actor: actor.id, lineId }
  const appA = 'credit-race-a-' + randomUUID(), appB = 'credit-race-b-' + randomUUID()
  const a = session(issueScript({ ...base, key: 'race-' + randomUUID(), amount: first, holdSeconds: 3, app: appA }))
  // A has issued its credit (holds the invoice row lock) and sits uncommitted in pg_sleep.
  await waitForBackend(appA, `wait_event = 'PgSleep'`, 'A never reached its uncommitted hold')
  const b = session(issueScript({ ...base, lineId: secondLine === 'fee' ? feeId : lineId, key: 'race-' + randomUUID(),
    amount: second, holdSeconds: 0, app: appB }))
  // B must really be blocked on A's lock; otherwise the sessions did not overlap and the test proves nothing.
  await waitForBackend(appB, `wait_event_type = 'Lock'`, 'B never waited for the invoice lock held by A')
  return { results: await Promise.all([a, b]), invoiceId }
}

describe('BILLNEG01.04 samtidiga krediter av samma faktura (två riktiga anslutningar)', () => {
  it('två delkrediter vars summa överstiger fakturan: exakt en lyckas och totalen överstiger aldrig fakturan', async () => {
    // Line "El" has 200.00 ex VAT left to credit; 150 + 150 = 300 > 200.
    const { results, invoiceId } = await race('150', '150')
    const ok = results.filter(r => r.code === 0)
    const refused = results.filter(r => r.code !== 0)
    expect(ok, JSON.stringify(results)).toHaveLength(1)
    expect(refused).toHaveLength(1)
    expect(refused[0].stderr).toContain('single_invoice_credit_exceeds_remaining')
    expect(ok[0].stdout).toMatch(/KR-\d{6,}/)
    expect(noteCount(invoiceId)).toBe(1)
    expect(Number(creditedInc(invoiceId))).toBe(-187.5)
    expect(original(invoiceId)).toEqual({ status: 'issued', amount_inc_vat: '375.00' })
  }, 60000)

  it('två delkrediter som ryms: båda lyckas med olika kreditnummer och totalen är summan', async () => {
    const { results, invoiceId } = await race('50', '60')
    expect(results.map(r => r.code), JSON.stringify(results)).toEqual([0, 0])
    const numbers = results.map(r => r.stdout.match(/KR-\d{6,}/)?.[0])
    expect(numbers[0]).toBeTruthy()
    expect(numbers[1]).toBeTruthy()
    expect(new Set(numbers).size).toBe(2)
    expect(noteCount(invoiceId)).toBe(2)
    expect(Number(creditedInc(invoiceId))).toBe(-137.5)
    expect(original(invoiceId)).toEqual({ status: 'issued', amount_inc_vat: '375.00' })
  }, 60000)

  it('två delkrediter som tillsammans täcker hela fakturan: originalet blir krediterat med oförändrat belopp', async () => {
    // A credits all of "El" (200 ex VAT), B all of "Fast avgift" (100 ex VAT); B commits after A and sees A's lines.
    const { results, invoiceId } = await race('200', '100', 'fee')
    expect(results.map(r => r.code), JSON.stringify(results)).toEqual([0, 0])
    expect(noteCount(invoiceId)).toBe(2)
    expect(Number(creditedInc(invoiceId))).toBe(-375)
    expect(original(invoiceId)).toEqual({ status: 'credited', amount_inc_vat: '375.00' })
  }, 60000)
})
