import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, it, expect, vi } from 'vitest'

const io = vi.hoisted(() => ({ session: vi.fn(), service: vi.fn(), scope: vi.fn(), authorize: vi.fn(), path: vi.fn(), maybe: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: io.path }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyScopedActionAccess: io.scope, requirePlatformAdminActionAccess: io.authorize }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.session }) }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { rpc: io.service, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: io.maybe }) }) }) },
}))
import { FirstZ03Consent } from '@/components/admin/go-live/FirstZ03Consent'
import { approveFirstZ03Action, changeZ03AutomationAction } from '@/app/admin/platform/go-live/first-z03-actions'
import { firstZ03Allowed, readFirstZ03Status, registerZ03Origin, requireZ03Automation, type FirstZ03Status } from '@/lib/ediel/production/firstZ03Consent'
import { getProductionSendApprovalBlocker } from '@/lib/ediel/productionSendApproval'

const id = (n: number) => 'c0000000-0000-4000-8000-00000000000' + n
const companyId = id(1), bindingId = id(2)
const view = { choice: null, companyId, bindingId, pending: false, allowed: false }
const state = { data: { state: 'live', first_live_send_approved_at: '2026-10-01' }, error: null }
const response = { data: true, error: null, status: 200 }
const message = { companyId, environment: 'production', messageFamily: 'PRODAT', messageCode: 'Z03', messageId: id(3) }
const render = (status: FirstZ03Status | null) => renderToStaticMarkup(createElement(FirstZ03Consent, { companyId, status }))
function form() {
  const values = new FormData()
  values.append('customer_id', id(4))
  values.append('contract_id', id(5))
  values.append('first_z03', 'approve')
  return values
}

beforeEach(() => {
  vi.clearAllMocks()
  io.scope.mockResolvedValue({ companyId, isPlatformAdmin: true })
  io.session.mockResolvedValue(response)
  io.service.mockResolvedValue(response)
  io.maybe.mockResolvedValue(state)
})

it('visar beslutet före kundstart utan att utföra någon åtgärd', () => {
  const html = render(view)
  expect(html).toContain('Första Z03 före kundstart')
  for (const field of ['customer_id', 'contract_id', 'first_z03']) expect(html).toContain('name="' + field + '"')
  expect(html).not.toContain('checked')
  expect(io.session).not.toHaveBeenCalled()
  expect(io.service).not.toHaveBeenCalled()
})
it.each([null, { ...view, companyId: id(9) }, { ...view, bindingId: null },
  { ...view, pending: true }, { ...view, allowed: true }])('inget formulär om ägarens val saknas eller är gjort %j', status => {
  expect(render(status)).not.toContain('<form')
})
it('avvisar fel bolag, ett tvetydigt tillstånd och trasigt svar', async () => {
  for (const bad of [{ ...view, companyId: id(9) }, { ...view, pending: true }, { ...view, allowed: true }, null]) {
    io.session.mockResolvedValueOnce({ ...response, data: bad })
    await expect(readFirstZ03Status(companyId)).rejects.toThrow('first_z03_status_unavailable')
  }
  io.session.mockResolvedValueOnce({ ...response, status: 500, data: view })
  await expect(readFirstZ03Status(companyId)).rejects.toThrow()
  io.session.mockResolvedValueOnce({ ...response, data: view })
  expect(await readFirstZ03Status(companyId)).toEqual(view)
})
it('kräver aktuellt uppdrag före åtgärden', async () => {
  io.authorize.mockRejectedValueOnce(Error('denied'))
  await expect(approveFirstZ03Action(companyId, bindingId, form())).rejects.toThrow('denied')
  expect(io.session).not.toHaveBeenCalled()
})
it('sessionen fattar beslutet om kombinationen, inga valfria aktörsuppgifter', async () => {
  await expect(approveFirstZ03Action(companyId, bindingId, form())).rejects.toThrow('status=ok')
  expect(io.session).toHaveBeenCalledExactlyOnceWith('gridex_confirm_first_z03_v1', {
    p_company_id: companyId, p_binding_id: bindingId, p_customer_id: id(4), p_contract_id: id(5), p_confirm: true,
  })
  expect(io.service).not.toHaveBeenCalled()
})
it.each(['customer_id', 'contract_id', 'first_z03'])('avvisar dubbelt eller saknat %s', async field => {
  const values = form()
  values.append(field, String(values.get(field)))
  await expect(approveFirstZ03Action(companyId, bindingId, values)).rejects.toThrow('status=blocked')
  values.delete(field)
  await expect(approveFirstZ03Action(companyId, bindingId, values)).rejects.toThrow('status=blocked')
  expect(io.session).not.toHaveBeenCalled()
})
it('kräver bolagets vanliga driftbeslut och läser också om just detta Z03', async () => {
  io.maybe.mockResolvedValueOnce({ ...state, data: { state: 'live', first_live_send_approved_at: null } })
  expect(await getProductionSendApprovalBlocker(message)).toBe('first_live_send_approval_required')
  expect(io.service).not.toHaveBeenCalled()
  for (const bad of [{ ...response, data: null }, { ...response, status: 500 }, { ...response, data: false }, { ...response, error: {} }]) {
    io.service.mockResolvedValueOnce(bad).mockResolvedValueOnce({ ...response, data: false })
    expect(await getProductionSendApprovalBlocker(message)).toBe('first_z03_owner_consent_required')
  }
  expect(await getProductionSendApprovalBlocker(message)).toBeNull()
  expect(io.service).toHaveBeenLastCalledWith('gridex_first_z03_allowed_v1', { p_company_id: companyId, p_contract_id: null, p_message_id: id(3) })
  expect(await firstZ03Allowed(companyId, { contractId: id(5) })).toBe(true)
  expect(io.service).toHaveBeenLastCalledWith('gridex_first_z03_allowed_v1', { p_company_id: companyId, p_contract_id: id(5), p_message_id: null })
})
it('rör aldrig test eller andra meddelandetyper', async () => {
  for (const change of [{ messageFamily: 'UTILTS' }, { messageCode: 'Z09' }, { environment: 'test' }]) {
    expect(await getProductionSendApprovalBlocker({ ...message, ...change })).toBeNull()
  }
  expect(io.service).not.toHaveBeenCalled()
})

it('visar separat val för ägaren och återstartar inte gamla ärenden', async () => {
  const choice = { bindingId, version: id(6), enabled: false }
  const picked = { ...view, choice, allowed: true, bindingId: null }
  io.session.mockResolvedValueOnce({ ...response, data: picked })
  const html = render(await readFirstZ03Status(companyId))
  expect(html).toContain('Slå på automatisk Z03')
  expect(html).toContain('Tidigare stoppade')
  expect(html).not.toContain('name="customer_id"')
  expect(io.service).not.toHaveBeenCalled()
  io.session.mockResolvedValueOnce({ ...response, data: { ...picked, choice: { ...choice, enabled: 1 } } })
  await expect(readFirstZ03Status(companyId)).rejects.toThrow('first_z03_status_unavailable')
})
it('kräver versionsbundet val från ägarens egen session', async () => {
  const values = new FormData()
  values.append('automation', 'off')
  await expect(changeZ03AutomationAction(companyId, bindingId, id(6), true, values)).rejects.toThrow('status=blocked')
  expect(io.session).not.toHaveBeenCalled()
  await expect(changeZ03AutomationAction(companyId, bindingId, id(6), false, values)).rejects.toThrow('status=ok')
  expect(io.session).toHaveBeenCalledExactlyOnceWith('gridex_set_z03_automation_v1', {
    p_company_id: companyId, p_binding_id: bindingId, p_version: id(6), p_enable: false,
  })
  expect(io.service).not.toHaveBeenCalled()
})
it('binder ursprunget utanför meddelandet och håller isär arbetare och manuell session', async () => {
  const register = (manual: boolean) => registerZ03Origin(companyId, id(5), id(4), id(3), id(2), manual)
  await register(true)
  expect(io.session).toHaveBeenCalledExactlyOnceWith('gridex_register_z03_origin_v1', {
    p_company_id: companyId, p_contract_id: id(5), p_switch_id: id(4), p_intent_id: id(3), p_actor_user_id: id(2), p_manual: true,
  })
  await register(false)
  expect(io.service).toHaveBeenCalledExactlyOnceWith('gridex_register_z03_origin_v1', {
    p_company_id: companyId, p_contract_id: id(5), p_switch_id: id(4), p_intent_id: id(3), p_actor_user_id: id(2), p_manual: false,
  })
  io.service.mockResolvedValueOnce({ ...response, status: 500 })
  await expect(register(false)).rejects.toThrow('z03_origin_unverified')
  io.session.mockResolvedValueOnce({ ...response, data: false })
  await expect(register(true)).rejects.toThrow('z03_origin_unverified')
})
it('skiljer avstängd automatik från läsfel', async () => {
  io.service.mockResolvedValueOnce({ ...response, data: false })
  await expect(requireZ03Automation(companyId, id(5))).rejects.toThrow('z03_automation_paused')
  io.service.mockResolvedValueOnce({ ...response, status: 500 })
  await expect(requireZ03Automation(companyId, id(5))).rejects.toThrow('z03_automation_unverified')
})

it('paus är en inställning även efter köning', async () => {
  io.service.mockResolvedValueOnce({ ...response, data: false }).mockResolvedValueOnce(response)
  expect(await getProductionSendApprovalBlocker(message)).toBe('z03_automation_paused')
  expect(io.service).toHaveBeenLastCalledWith('gridex_z03_automation_paused_v1', { p_company_id: companyId, p_message_id: id(3) })
})

it('utsedd ägare använder sin bolagsbehörighet utan åtkomst till plattformens vy', async () => {
  io.scope.mockResolvedValueOnce({ companyId, isPlatformAdmin: false })
  await expect(approveFirstZ03Action(companyId,bindingId,form())).rejects.toThrow('/admin/operations/switches?status=ok')
  expect(io.scope).toHaveBeenCalledExactlyOnceWith(companyId,{ allOf: ['switching.read','switching.write'] })
  expect(io.authorize).not.toHaveBeenCalled()
  expect(io.service).not.toHaveBeenCalled()
  expect(io.session).toHaveBeenCalledTimes(1)
})
it('avvisar byte av valt bolag även för ägare med flera medlemskap', async () => {
  io.scope.mockResolvedValueOnce({ companyId: id(7), isPlatformAdmin: false })
  await expect(approveFirstZ03Action(companyId,bindingId,form())).rejects.toThrow('first_z03_access_denied')
  expect(io.session).not.toHaveBeenCalled()
})

for (const choice of ['approve', 'on', 'off']) {
  it.each([null, id(7)])('nekar ' + choice + ' från äldre plattformsflik vid aktuellt bolag %s', async selected => {
    io.scope.mockResolvedValueOnce({ companyId: selected, isPlatformAdmin: true })
    const values = choice === 'approve' ? form() : new FormData()
    if (choice !== 'approve') values.append('automation', choice)
    const result = choice === 'approve' ? approveFirstZ03Action(companyId, bindingId, values)
      : changeZ03AutomationAction(companyId, bindingId, id(6), choice === 'on', values)
    await expect(result).rejects.toThrow('first_z03_access_denied')
    expect(io.scope).toHaveBeenCalledExactlyOnceWith(companyId, { allOf: ['switching.read','switching.write'] })
    expect(io.session).not.toHaveBeenCalled()
    expect(io.service).not.toHaveBeenCalled()
    expect(io.path).not.toHaveBeenCalled()
  })
}
