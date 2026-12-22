// masterplan-free: ellagen 9 kap. 29 § / elmarknadslagen 12 kap. 30 § (several payment methods). The
// company's list, its derived contract text, the two-method rule, RLS and the audit trail, in PGlite.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PAYMENT_METHODS, paymentMethodsContractText, type PaymentMethod } from '@/lib/billing/paymentMethods/catalog'
import { createPaymentMethodsDb, failure, IDS } from './helpers/paymentMethodsDb'

const { A, B, NEW, OWNER_A, SUPPORT_A, OWNER_B } = IDS
let db: PGlite
const q = async (sql: string, params: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, params)).rows
const save = async (methods: (string | null)[], version = 0, actor = OWNER_A, company = A) =>
  (await q('select gridex_save_company_payment_methods_v1($1, $2, $3::text[], $4) as r', [company, actor, methods, version]))[0].r as Record<string, unknown>
const text = async (company = A) => (await q('select contract_payment_method as t from companies where id = $1', [company]))[0].t

beforeAll(async () => { db = await createPaymentMethodsDb() }, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`delete from company_payment_method_settings; delete from audit_logs; update companies set contract_payment_method = null;`)
})

describe('the company’s payment methods', () => {
  it('saves an ordered list, derives the contract text and writes one audit row', async () => {
    expect(await save(['bankgiro_ocr', 'direct_debit', 'swish'])).toMatchObject({ version: 1, unchanged: false,
      contract_text: 'Faktura via bankgiro med OCR-nummer, autogiro (efter kundens medgivande) eller Swish' })
    expect(await text()).toBe('Faktura via bankgiro med OCR-nummer, autogiro (efter kundens medgivande) eller Swish')
    expect(await text(B)).toBeNull()
    expect(await save(['bankgiro_ocr', 'direct_debit', 'swish'], 1)).toMatchObject({ version: 1, unchanged: true })
    const audits = await q(`select * from audit_logs`)
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({ company_id: A, actor_user_id: OWNER_A, action: 'company.payment_methods_updated',
      old_values: { methods: [], version: 0 }, new_values: { methods: ['bankgiro_ocr', 'direct_debit', 'swish'], version: 1 } })
  })

  it('derives the same text in the database and in TypeScript, within the column limit', async () => {
    const lists: PaymentMethod[][] = [[], ['card'], ['swish', 'card'], [...PAYMENT_METHODS], [...PAYMENT_METHODS].reverse()]
    for (const list of lists) {
      const [{ t }] = await q('select gridex_payment_methods_contract_text_v1($1::text[]) as t', [list])
      expect(t).toBe(paymentMethodsContractText(list))
      expect(String(t ?? '').length).toBeLessThanOrEqual(120)
    }
    expect(await save([...PAYMENT_METHODS])).toMatchObject({ version: 1 })
  })

  it('refuses fewer than two for an active company, unknown and repeated methods, and stale versions', async () => {
    expect(await failure(save(['swish']))).toBe('company_payment_methods_two_required')
    expect(await failure(save(['swish', 'swish']))).toBe('company_payment_methods_invalid')
    expect(await failure(save(['swish', 'bitcoin']))).toBe('company_payment_methods_invalid')
    expect(await failure(save(['swish', null]))).toBe('company_payment_methods_invalid')
    await save(['swish', 'card'])
    expect(await failure(save(['bankgiro_ocr', 'card'], 0))).toBe('company_payment_methods_version_conflict')
  })

  it('needs the company settings right in that company, and service_role', async () => {
    expect(await failure(save(['swish', 'card'], 0, SUPPORT_A))).toBe('company_payment_methods_not_authorized')
    expect(await failure(save(['swish', 'card'], 0, OWNER_B))).toBe('company_payment_methods_not_authorized')
    await db.exec(`select set_config('test.role', 'authenticated', false)`)
    try { expect(await failure(save(['swish', 'card']))).toBe('company_payment_methods_service_role_required') }
    finally { await db.exec(`select set_config('test.role', 'service_role', false)`) }
  })

  it('stops a company from going live with fewer than two, and names the law', async () => {
    const activate = () => db.query(`update companies set status = 'active' where id = $1`, [NEW])
    expect(await failure(activate())).toMatch(/minst två betalsätt.*Ellagen 9 kap\. 29 §/)
    await save(['swish'], 0, OWNER_A, NEW)
    expect(await failure(activate())).toMatch(/minst två betalsätt/)
    await save(['swish', 'bankgiro_ocr'], 1, OWNER_A, NEW)
    await activate()
    // An already active company is not stopped by the rule when it pauses and resumes.
    await db.query(`update companies set status = 'paused' where id = $1`, [B])
    await db.query(`update companies set status = 'active' where id = $1`, [B])
  })

  it('lets members read their own company only and nobody write from a client', async () => {
    await save(['swish', 'card'])
    await save(['bankgiro_ocr', 'card'], 0, OWNER_B, B)
    await db.exec(`grant usage on schema public, auth to authenticated, anon; select set_config('test.uid', '${SUPPORT_A}', false); set role authenticated`)
    try {
      expect(await q('select company_id from company_payment_method_settings')).toEqual([{ company_id: A }])
      expect(await failure(db.exec(`update company_payment_method_settings set methods = '{}'`))).toMatch(/permission denied/)
      await db.exec('set role anon')
      expect(await failure(q('select * from company_payment_method_settings'))).toMatch(/permission denied/)
      await db.exec('set role service_role')
      expect(await failure(db.exec(`update company_payment_method_settings set methods = '{}'`))).toMatch(/permission denied/)
    } finally { await db.exec('reset role') }
  })

  it('no longer lets the contract settings writer change the payment text', async () => {
    await save(['swish', 'card'])
    const [{ r }] = await q('select gridex_update_company_contract_document_settings_v1($1, $2, null, $3, $4) as r', [A, OWNER_A, 'Malmö tingsrätt', 'Bara kontant'])
    expect(r).toMatchObject({ contract_payment_method: 'Swish eller kort', changed_fields: ['contract_district_court'] })
    expect(await text()).toBe('Swish eller kort')
  })
})
