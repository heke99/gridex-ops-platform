// r4456: KQ7, NY.44
import { beforeEach, expect, it, vi } from 'vitest'
import { reviewHeldEndingAction } from '@/app/admin/ediel/rule-reviews/actions'

const port = vi.hoisted(() => ({ rpc: vi.fn(), access: vi.fn(), company: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: port.access }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: port.company }))

const id = (n: number) => `87654321-0000-4000-8000-${String(n).padStart(12, '0')}`
const actor = id(1), company = id(2), review = id(3), effect = id(4), other = id(5)

beforeEach(() => {
  vi.resetAllMocks()
  port.access.mockResolvedValue({ companyId: company, userId: actor })
  port.company.mockResolvedValue(company)
})

function submit() {
  const form = new FormData()
  for (const [key, value] of Object.entries({ review_id: review, note: ' Kontrollerat ', p_company_id: other,
    actor_user_id: other, effect_id: other, message_code: 'Z05' })) form.set(key, value)
  return reviewHeldEndingAction(form)
}

it('kräver samma valda bolag genom hela åtgärden', async () => {
  port.company.mockResolvedValue(other)
  await expect(submit()).rejects.toThrow('Välj rätt bolag')
  expect(port.rpc).not.toHaveBeenCalled()
})

it('godtar bara prövningens id och skälet från formuläret och visar att avslutet ännu hålls', async () => {
  port.rpc.mockResolvedValue({ data: { result: 'held' } })
  await expect(submit()).rejects.toThrow('error=ediel_rule_review_ending_held')
  expect(port.access).toHaveBeenCalledWith({ allOf: ['metering.write'] })
  expect(port.rpc.mock.calls).toEqual([['gridex_ediel_review_held_ending_v1',
    { p_company_id: company, p_actor_user_id: actor, p_review_id: review, p_note: 'Kontrollerat' }]])
})

it.each(['Z05', 'Z15'])('följer upp bara sparade leveransslut, ingen sändning för %s', async messageCode => {
  port.rpc.mockResolvedValueOnce({ data: { result: 'applied', messageCode, effectId: effect } })
    .mockResolvedValueOnce({ data: { status: 'not_applicable', effectReceiptId: effect, sourceMessageId: id(6) } })
  await expect(submit()).rejects.toThrow('ok=1')
  expect(port.rpc.mock.calls.slice(1)).toEqual(messageCode === 'Z05'
    ? [['ediel_project_supply_end_followup_v1', { p_company_id: company, p_actor_user_id: actor, p_effect_receipt_id: effect }]]
    : [])
})

it('visar inte framgång när kvittot saknas', async () => {
  port.rpc.mockResolvedValue({ data: { result: 'applied', messageCode: 'Z05' } })
  await expect(submit()).rejects.toThrow('error=ediel_rule_review_failed')
  expect(port.rpc).toHaveBeenCalledTimes(1)
})
