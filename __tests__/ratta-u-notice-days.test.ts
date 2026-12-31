// AVT-015: uppsägningstid i dagar eller månader. Signerade avtal och deras kontrollsumma ändras inte.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { LIMIT, bootUnderlayDatabase, closeUnderlayDatabase, db, one, own, seed } from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { contractCommitment } from '@/lib/customer-contracts/commitment'
import { deriveContractEndsAt, getContractLifecycleSummary } from '@/lib/customer-contracts/lifecycle'
import { noticePeriodText, parseNoticePeriod } from '@/lib/customer-contracts/noticePeriod'
import { pricingFacts } from '@/lib/customer-contracts/frozenPriceDisplay'
import { buildAgreementPdfBuffer } from '@/lib/customer-contracts/agreementPdf'
import { prepareUnsignedContractEdit } from '@/lib/customer-contracts/revision'
import { publicPortalContract } from '@/lib/customer-portal/publicDto'
import { buildInvoiceApprovalSnapshot } from '@/lib/billing/invoiceApprovalSnapshot'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const fingerprint = async () => (await one<{ h: string }>('select gridex_ediel_readiness.contract_fingerprint_v1(c) h from public.customer_contracts c where id = $1', [own.contract])).h
let before = ''
beforeAll(async () => {
  await bootUnderlayDatabase()
  await seed(`update public.customer_contracts set status = 'signed', signed_at = '2026-01-01', notice_months = 1 where id = $1`, [own.contract])
  before = await fingerprint()
  await applyForwardMigration(db, '20270120680001_contract_notice_days')
}, 180_000)
afterAll(closeUnderlayDatabase)

it('ett signerat avtal har samma kontrollsumma och kan inte få dagar i efterhand', async () => {
  expect(before).toMatch(/^[0-9a-f]{64}$/)
  expect(await fingerprint()).toBe(before)
  await expect(db.query('update public.customer_contracts set notice_months = null, notice_days = 14 where id = $1', [own.contract])).rejects.toThrow('signed_customer_contract_immutable')
  await expect(db.query('update public.customer_contracts set notice_days = 14 where id = $1', [own.contract])).rejects.toThrow('signed_customer_contract_immutable')
}, LIMIT)

it('dagar och månader anges inte samtidigt, dagarna ingår i kontrollsumman och ger rätt slutdatum', async () => {
  const set = (days: number | null, months: number | null) => seed(`update public.customer_contracts set status = 'draft', signed_at = null, locked_at = null, notice_days = $2, notice_months = $3 where id = $1`, [own.contract, days, months])
  for (const [days, months] of [[14, 1], [0, null], [366, null]]) await expect(set(days, months)).rejects.toThrow('customer_contracts_notice_days_check')
  await set(null, null); const none = await fingerprint()
  await set(14, null); const two = await fingerprint()
  await set(30, null)
  expect(new Set([none, two, await fingerprint(), before]).size).toBe(4)
  // Över bytet till vintertid: 30 dagar från den 1 oktober är den 31 oktober, svensk tid.
  // Bara avtalets egen datumtrigger körs. Övriga triggrar kräver uppgifter som inte hör till provet.
  const [{ name }] = (await db.query<{ name: string }>(`select tgname as name from pg_trigger where tgrelid = 'public.customer_contracts'::regclass and tgfoid = 'public.gridex_customer_contracts_auto_renew_guard()'::regprocedure`)).rows
  await db.exec(`alter table public.customer_contracts disable trigger user; alter table public.customer_contracts enable trigger "${name}"`)
  await db.query(`update public.customer_contracts set ends_at = null, binding_months = null, termination_notice_date = '2026-10-01' where id = $1`, [own.contract])
  expect(await one(`select ends_at::date::text at from public.customer_contracts where id = $1`, [own.contract])).toEqual({ at: '2026-10-31' })
}, LIMIT)

it('slutdatum och bindning räknas med dagar i koden också', () => {
  expect(deriveContractEndsAt({ startsAt: '2026-01-01', terminationNoticeDate: '2026-10-01', noticeDays: 30 })).toBe('2026-10-31')
  expect(deriveContractEndsAt({ startsAt: '2026-01-01', terminationNoticeDate: '2026-10-01', noticeMonths: 1 })).toBe('2026-11-01')
  expect(getContractLifecycleSummary({ startsAt: '2026-01-01', terminationNoticeDate: '2026-02-20', noticeDays: 14 }).noticeEffectiveEndDate).toBe('2026-03-06')
  expect(contractCommitment({ id: 'a', status: 'active', contract_type: 'variable', notice_days: 14 })).toMatchObject({ noticeMonths: null, noticeDays: 14, requiresTakeover: true })
  expect(contractCommitment({ id: 'a', status: 'active', contract_type: 'variable' })).toMatchObject({ requiresTakeover: false })
})

it('kunden signerar dagarna: de fryses i prisbilden, och ett avtal med månader får ingen ny uppgift', async () => {
  const { createNewBusinessDatabase, CLIENT_A, REGISTRAR, seed: plant } = await import('./helpers/newBusinessGateDatabase')
  const { prepareSigning, seedSignable } = await import('./helpers/signableContractFixture')
  const signing = await createNewBusinessDatabase()
  try {
    await prepareSigning(signing)
    await applyForwardMigration(signing, '20270120680001_contract_notice_days')
    await plant(signing, `insert into public.company_email_settings(company_id,sender_email,sender_name,domain,verification_status,sender_mode,is_active) values('${CLIENT_A}','info@example.invalid','Test','example.invalid','verified','verified_domain',true);
      insert into public.company_email_templates(company_id,template_key,name,subject,body_html,body_text) values('${CLIENT_A}','contract.confirmation_sent','Test','Test','<p>Test</p>','Test')`)
    const frozen = async (n: number, days: number | null, months: number | null) => {
      const t = await seedSignable(signing, n, CLIENT_A, { status: 'draft' })
      await plant(signing, `delete from customer_contract_signature_requests where id='${t.request}';
        update customer_contracts set contract_price_snapshot_id=null, notice_days=${days}, notice_months=${months} where id='${t.contract}';
        delete from contract_price_snapshots where id='${t.snapshot}'`)
      await signing.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',false); set role service_role`)
      try {
        await signing.query(`select gridex_prepare_customer_contract_signature_request_v1($1,$2,$3,encode(sha256($4::text::bytea),'hex'),'kunde@example.invalid',now()+interval '1 day',$5,'internal')`, [CLIENT_A, t.customer, t.contract, String(n), REGISTRAR])
      } finally { await signing.exec('reset role') }
      return (await signing.query<{ s: Record<string, unknown> }>(`select s.snapshot_json s from customer_contracts c join contract_price_snapshots s on s.id=c.contract_price_snapshot_id where c.id=$1`, [t.contract])).rows[0].s
    }
    const days = await frozen(4100, 14, null)
    expect(days).toMatchObject({ notice_days: 14 }); expect(days).not.toHaveProperty('notice_months')
    expect(pricingFacts(days)).toMatchObject({ noticeDays: 14, noticeMonths: null })
    const months = await frozen(4200, null, 1)
    expect(months).toMatchObject({ notice_months: 1 }); expect(months).not.toHaveProperty('notice_days')
  } finally { await signing.close() }
}, 180_000)

it('formuläret tar månader eller dagar, inte båda', () => {
  expect(parseNoticePeriod('', '14')).toEqual({ ok: true, noticeMonths: null, noticeDays: 14 })
  expect(parseNoticePeriod('0', '14')).toEqual({ ok: true, noticeMonths: null, noticeDays: 14 })
  expect(parseNoticePeriod('3', '')).toEqual({ ok: true, noticeMonths: 3, noticeDays: null })
  expect(parseNoticePeriod(null, null)).toEqual({ ok: true, noticeMonths: null, noticeDays: null })
  for (const [months, days] of [['1', '14'], ['', '0'], ['', '366'], ['', '-1'], ['', '1,5'], ['x', '']]) expect(parseNoticePeriod(months, days).ok).toBe(false)
  const row = { id: 'a', status: 'draft', contract_offer_id: 'o', contract_type: 'variable_monthly', vat_rate: 0.25, notice_months: 1, contract_name: 'A' }
  const form = new FormData()
  for (const [key, value] of Object.entries({ edit_request_id: 'b91a82ea-a790-4623-b759-3aa9be558cac', expected_updated_at: '2026-10-29T10:00:00Z', acknowledge_current_terms: 'on', override_reason: 'x', notice_months: '', notice_days: '14' })) form.set(key, value)
  const first = prepareUnsignedContractEdit(row as never, form)
  expect(first).toMatchObject({ ok: true, commercialChange: true, patch: { notice_months: null, notice_days: 14 } })
  expect(prepareUnsignedContractEdit({ ...row, notice_months: null, notice_days: 14 } as never, form)).toMatchObject({ patch: (first as { patch: object }).patch, commercialChange: false })
  form.set('notice_months', '1')
  expect(prepareUnsignedContractEdit(row as never, form)).toMatchObject({ ok: false, field: 'notice_days' })
})

it('avtals-PDF, kund-API och fakturans underlag visar dagarna', () => {
  expect([noticePeriodText({ notice_days: 14 }), noticePeriodText({ notice_days: 1 }), noticePeriodText({ notice_months: 1 }), noticePeriodText({ notice_months: 3 }), noticePeriodText({})]).toEqual(['14 dagar', '1 dag', '1 månad', '3 månader', null])
  const pdf = (extra: object) => buildAgreementPdfBuffer({ companyName: 'B', customerName: 'K', customerNumber: '1', contractNumber: '2', contractName: 'A', signedAt: '2027-01-01T00:00:00Z', legalVersions: [], ...extra } as never).toString('latin1').replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(parseInt(code, 8)))
  expect(pdf({ noticeDays: 14 })).toContain('Uppsägningstid: 14 dagar')
  expect(pdf({ noticeMonths: 3 })).toContain('Uppsägningstid: 3 månader')
  expect(publicPortalContract('c', { id: 'a', notice_days: 14 })).toMatchObject({ notice_days: 14, notice_months: null })
  expect(publicPortalContract('c', { id: 'a', notice_months: 1 })).not.toHaveProperty('notice_days')
  const context = (contract: object) => (buildInvoiceApprovalSnapshot({ customer: { id: 'k' }, site: null, meteringPoint: null, contract, distribution: null } as never) as { contract: object }).contract
  expect(context({ id: 'a', notice_days: 14 })).toMatchObject({ notice_days: 14 })
  expect(context({ id: 'a', notice_months: 1, notice_days: null })).toEqual({ id: 'a', notice_months: 1 })
})
