// AVT-015: uppsägningstid i dagar eller månader. Signerade avtal och deras kontrollsumma ändras inte.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { LIMIT, bootUnderlayDatabase, closeUnderlayDatabase, db, one, own, seed } from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { contractCommitment } from '@/lib/customer-contracts/commitment'
import { deriveContractEndsAt, getContractLifecycleSummary } from '@/lib/customer-contracts/lifecycle'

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
  await db.query(`update public.customer_contracts set ends_at = null, binding_months = null, termination_notice_date = '2026-09-30T22:00:00Z' where id = $1`, [own.contract])
  expect(await one(`select (ends_at at time zone 'Europe/Stockholm')::text at from public.customer_contracts where id = $1`, [own.contract])).toEqual({ at: '2026-10-31 00:00:00' })
}, LIMIT)

it('slutdatum och bindning räknas med dagar i koden också', () => {
  expect(deriveContractEndsAt({ startsAt: '2026-01-01', terminationNoticeDate: '2026-10-01', noticeDays: 30 })).toBe('2026-10-31')
  expect(deriveContractEndsAt({ startsAt: '2026-01-01', terminationNoticeDate: '2026-10-01', noticeMonths: 1 })).toBe('2026-11-01')
  expect(getContractLifecycleSummary({ startsAt: '2026-01-01', terminationNoticeDate: '2026-02-20', noticeDays: 14 }).noticeEffectiveEndDate).toBe('2026-03-06')
  expect(contractCommitment({ id: 'a', status: 'active', contract_type: 'variable', notice_days: 14 })).toMatchObject({ noticeMonths: null, noticeDays: 14, requiresTakeover: true })
  expect(contractCommitment({ id: 'a', status: 'active', contract_type: 'variable' })).toMatchObject({ requiresTakeover: false })
})
