import { beforeEach, expect, it, vi } from 'vitest'
import { prepareRecipientStepsAction as prepare, runRecipientStepAction as step, readRecipientReceiptAction as receipt }
  from '@/app/admin/ediel/certificate-trust/platform/recipient-actions'

import { ADMIN_PATH_ACCESS } from '@/lib/admin/adminPathAccess'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { EDIEL_DETAIL_PATH_ACCESS, ROLE_KEYS, isPlatformAdminRole } from './role-contract/contract'

const { guard, plan, run, read } = vi.hoisted(() => ({ guard: vi.fn(), plan: vi.fn(), run: vi.fn(), read: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: guard }))
vi.mock('@/lib/ediel/security/publishedRecipientSteps', () => ({
  prepareRecipientSteps: plan, runRecipientStep: run, readRecipientReceipt: read,
}))

const flags = { approved: false, sendAuthorized: false } as const
const stop = { ...flags, status: 'review_required' }
const denied = { ...flags, status: 'unavailable' }
const who = {
  userId: '00000000-0000-4000-8000-000000000001',
  companyId: '00000000-0000-4000-8000-000000000002',
  isAdmin: true, isPlatformAdmin: true, roles: [],
}
const first = { id: '70101', key: 'a'.repeat(64) }
const second = { id: '70102', key: 'b'.repeat(64) }
const scope = { companyId: who.companyId, adminId: who.userId }
const planId = '00000000-0000-4000-8000-000000000003'
const prepared = { ...flags, status: 'prepared', companyName: 'Provbolaget', ...scope, planId, items: [first, second] }
const checked = { ...flags, status: 'checked', id: first.id }

beforeEach(() => {
  vi.resetAllMocks()
  guard.mockResolvedValue(who)
  plan.mockResolvedValue(prepared)
  run.mockResolvedValue(checked)
})

it('only prepares the current selection on the first action', async () => {
  expect(await prepare()).toStrictEqual(prepared)
  expect(plan.mock.calls).toEqual([[]])
  expect(run).not.toHaveBeenCalled()
})

it.each(['checked', 'held', 'receipt_unknown', 'recorded_unconfirmed', 'not_recorded'])('returns one sanitized %s and never retries', async status => {
  run.mockResolvedValue({ ...checked, status })
  expect(await step(first)).toStrictEqual({ ...checked, status })
  expect(run.mock.calls).toEqual([[first]])
})

it.each([{ isAdmin: false }, { isPlatformAdmin: false, roles: ['super_admin'] },
  { userId: '' }, { companyId: null }, { companyId: 'all' }])('requires a valid selected company and a platform session %j', async patch => {
  guard.mockResolvedValue({ ...who, ...patch })
  expect(await prepare()).toStrictEqual(denied)
  expect(await step(first)).toStrictEqual({ ...flags, status: 'not_recorded', id: first.id })
  expect(await receipt(first.id)).toStrictEqual(denied)
  expect(read).not.toHaveBeenCalled()
  expect(plan).not.toHaveBeenCalled()
  expect(run).not.toHaveBeenCalled()
})

it.each([null, first.key, { id: first.id }, { ...first, id: '7010' }, { ...first, companyId: who.companyId }, [first.key], { ...first, key: 'a'.repeat(65) }, { ...first, key: first.key.toUpperCase() }, ''])(
  'refuses a caller supplied route or malformed selector %j', async value => {
    expect(await step(value)).toStrictEqual(stop)
    expect(run).not.toHaveBeenCalled()
  })

it.each([{ items: [] }, { items: [first, { ...second, key: first.key }] },
  { items: [first, { ...second, id: first.id }] }, { items: [{ ...first, wire: first.key }] },
  { companyName: '  ' }, { companyId: who.userId }, { adminId: who.companyId }, { planId: undefined }, { approved: true }, { sendAuthorized: true }, { actor: who.userId }])(
  'does not forward unexpected or incomplete plans %j', async patch => {
    plan.mockResolvedValue({ ...prepared, ...patch })
    expect(await prepare()).toStrictEqual(denied)
  })

it.each([{ approved: true }, { sendAuthorized: true }, { status: 'success' }, { id: 'other' }, { id: second.id },
  { proof: first.key }])('never presents a changed receipt as checked %j', async patch => {
    run.mockResolvedValue({ ...checked, ...patch })
    expect(await step(first)).toStrictEqual(stop)
    expect(run).toHaveBeenCalledOnce()
  })

it.each([{ companyId: who.userId }, { userId: who.companyId }, { isPlatformAdmin: false }])(
  'withholds both responses on a context switch %j', async patch => {
    guard.mockResolvedValueOnce(who).mockResolvedValueOnce({ ...who, ...patch })
    expect(await prepare()).toStrictEqual(denied)
    guard.mockResolvedValueOnce(who).mockResolvedValueOnce({ ...who, ...patch })
    expect(await step(first)).toStrictEqual(stop)
    expect(run).toHaveBeenCalledOnce()
  })

it('does not expose internal errors or retry an uncertain write', async () => {
  run.mockRejectedValue(Error('internal'))
  expect(await step(first)).toStrictEqual(stop)
  expect(run).toHaveBeenCalledOnce()
})

it('returns a separate empty result only without selectors and with a stable session', async () => {
  const empty = { ...flags, status: 'empty', companyName: 'Provbolaget', ...scope }
  plan.mockResolvedValueOnce(empty).mockResolvedValueOnce({ ...empty, items: [first] }).mockResolvedValueOnce(empty)
  expect(await prepare()).toStrictEqual(empty)
  expect(await prepare()).toStrictEqual(denied)
  guard.mockResolvedValueOnce(who).mockResolvedValueOnce({ ...who, companyId: who.userId })
  expect(await prepare()).toStrictEqual(denied)
  expect(run).not.toHaveBeenCalled()
})

it.each(['/admin/ediel/actors/review', '/admin/ediel/certificate-trust/platform/recipients'])(
  'keeps %s restricted to the platform across all staff profiles', path => {
    expect(ADMIN_PATH_ACCESS[path]).toStrictEqual({ kind: 'platform' })
    for (const role of ROLE_KEYS) {
      const expected = EDIEL_DETAIL_PATH_ACCESS[path][role]
      expect(expected).toBe(role === 'super_admin')
      const context = { permissions: getRoleProfilePermissions(role), isPlatformAdmin: isPlatformAdminRole(role) }
      expect(canOpenAdminHref(context, path), role).toBe(expected)
      expect(canOpenAdminHref({ ...context, isPlatformAdmin: false }, path), role).toBe(false)
    }
  })

it('returns a receipt only for the asked recipient and a stable session', async () => {
  const found = { ...flags, status: 'read', id: first.id, ...scope, planId, ageMs: null }
  read.mockResolvedValue(found)
  expect(await receipt(first.id)).toStrictEqual(found)
  expect(read.mock.calls).toEqual([[first.id]])
  for (const patch of [{ id: second.id }, { companyId: who.userId }, { adminId: who.companyId }, { ageMs: '1' }, { proof: 1 }]) {
    read.mockResolvedValue({ ...found, ...patch })
    expect(await receipt(first.id)).toStrictEqual(denied)
  }
  read.mockResolvedValue(found)
  guard.mockResolvedValueOnce(who).mockResolvedValueOnce({ ...who, companyId: who.userId })
  expect(await receipt(first.id)).toStrictEqual(denied)
  expect(await receipt('7010')).toStrictEqual(denied)
  expect(run).not.toHaveBeenCalled()
})
