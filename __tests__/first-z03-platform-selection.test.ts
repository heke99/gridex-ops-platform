import { expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  scope: vi.fn(), platform: vi.fn(), approve: vi.fn(), change: vi.fn(), refresh: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: io.refresh }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('@/lib/admin/guards', () => ({
  requireCompanyScopedActionAccess: io.scope, requirePlatformAdminActionAccess: io.platform,
}))
vi.mock('@/lib/ediel/production/firstZ03Consent', () => ({
  confirmFirstZ03: io.approve, changeZ03Automation: io.change,
}))

import { approveFirstZ03Action, changeZ03AutomationAction } from '@/app/admin/platform/go-live/first-z03-actions'

const id = (n: number) => '11370000-0000-4000-8000-00000000000' + n
const company = id(1), binding = id(2), version = id(3)

for (const choice of ['approve', 'on', 'off']) {
  it.each([null, id(4)])('nekar ' + choice + ' från äldre plattformsflik vid aktuellt bolag %s', async selected => {
    vi.clearAllMocks()
    io.scope.mockResolvedValueOnce({ companyId: selected, isPlatformAdmin: true })
    const form = new FormData()
    if (choice === 'approve') {
      form.set('customer_id', id(5))
      form.set('contract_id', id(6))
      form.set('first_z03', 'approve')
    } else {
      form.set('automation', choice)
    }
    const result = choice === 'approve' ? approveFirstZ03Action(company, binding, form)
      : changeZ03AutomationAction(company, binding, version, choice === 'on', form)
    await expect(result).rejects.toThrow('first_z03_access_denied')
    expect(io.scope).toHaveBeenCalledExactlyOnceWith(company, { allOf: ['switching.read','switching.write'] })
    expect(io.approve).not.toHaveBeenCalled()
    expect(io.change).not.toHaveBeenCalled()
    expect(io.refresh).not.toHaveBeenCalled()
  })
}
