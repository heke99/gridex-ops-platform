// r4456: AV05
// Stegen på sidan: registrera, godkänna (bara superadmin) och återkalla avtalet, och välja H på ett byte. Miljö och bolag kommer
// alltid från servern, aldrig från formuläret.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const id = (n: number) => `16210000-0000-4000-8000-${String(n).padStart(12, '0')}`
const io = vi.hoisted(() => ({ rpc: vi.fn(), access: vi.fn(), request: vi.fn(), company: vi.fn(), environment: vi.fn(), rows: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: io.access }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/operations/db', () => ({ getSupplierSwitchRequestById: io.request }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: io.company }))
vi.mock('@/lib/ediel/flows/switchEnvironment', () => ({ resolveSwitchRuntimeEnvironment: io.environment }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: (table: string) => {
  const filters: Record<string, unknown> = {}
  const q = { select: () => q, or: (filter: string) => { filters.or = filter; return q }, eq: (key: string, value: unknown) => { filters[key] = value; return q }, limit: async () => io.rows(table, filters), maybeSingle: async () => io.rows(table, filters) }
  return q
} } }))

import { approveBilateralAgreementAction, registerBilateralAgreementAction, withdrawBilateralAgreementAction } from '@/app/admin/ediel/bilateral-prodat-sources/actions'
import BilateralAgreements from '@/app/admin/ediel/bilateral-prodat-sources/agreements'
import { chooseBilateralSwitchAction } from '@/app/admin/operations/switches/[id]/bilateral-actions'
import BilateralSwitchPanel from '@/components/admin/operations/BilateralSwitchPanel'
import { BILATERAL_AGREEMENT_TEXT, readBilateralSwitchChoice } from '@/lib/ediel/production/bilateralAgreements'
import type { BilateralAgreement } from '@/lib/ediel/production/bilateralAgreements'
import { isSafeUserMessage } from '@/lib/http/userMessage'

const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
const agreement = (changes = {}) => form({ grid_owner_id: id(55), first_day: '2027-01-01', last_day: '', source_reference: ' ÖK 1 ', ...changes })
const pick = (changes = {}) => form({ switch_request_id: id(4), choice: 'use', ...changes })
beforeEach(() => {
  vi.resetAllMocks()
  io.access.mockResolvedValue({ companyId: id(1), userId: id(9), isPlatformAdmin: false })
  io.company.mockResolvedValue(id(1))
  io.environment.mockResolvedValue('production')
  io.request.mockResolvedValue({ id: id(4), company_id: id(1) })
  io.rpc.mockResolvedValue({ data: {}, error: null })
  io.rows.mockResolvedValue({ data: { environment: 'production' }, error: null })
})

describe('avtalet', () => {
  it('registreras för det egna bolaget i nätägarens miljö, oavsett vad formuläret skickar', async () => {
    expect(await registerBilateralAgreementAction(null, agreement({ company_id: id(99), environment: 'test' }))).toHaveProperty('saved')
    expect(io.access).toHaveBeenCalledWith({ allOf: ['communication.write', 'contracts.read', 'metering.write'] })
    expect(io.rows).toHaveBeenCalledWith('grid_owners', { or: `company_id.is.null,company_id.eq."${id(1)}"`, id: id(55) })
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_register_bilateral_prodat_agreement_v1', { p_company_id: id(1), p_environment: 'production', p_actor_user_id: id(9), p_grid_owner_id: id(55),
      p_first_day: '2027-01-01', p_last_day: null, p_source_reference: 'ÖK 1' })
  })
  it('registreringen säger att Z03H fortfarande är avstängd', async () => {
    expect(await registerBilateralAgreementAction(null, agreement())).toEqual({ saved: expect.stringContaining('fortfarande avstängd') })
  })
  it('bara en superadmin kan godkänna, och måste skriva vad som är kontrollerat', async () => {
    const answer = (reason = 'Läst avtalet') => approveBilateralAgreementAction(null, form({ agreement_id: id(7), reason, company_id: id(99) }))
    expect(await answer()).toEqual({ error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_superadmin_required })
    io.access.mockResolvedValue({ companyId: id(1), userId: id(9), isPlatformAdmin: true })
    expect(await answer('')).toEqual({ error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_review_note_required })
    expect(io.rpc).not.toHaveBeenCalled()
    expect(await answer()).toHaveProperty('saved')
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_approve_bilateral_prodat_agreement_v1', { p_company_id: id(1), p_actor_user_id: id(9), p_agreement_id: id(7), p_reason: 'Läst avtalet' })
  })
  it.each([{ first_day: '' }, { first_day: '2027-02-30' }, { last_day: 'x' }, { source_reference: ' ' }, { grid_owner_id: 'x' }])('sparar inget när något saknas eller är fel: %j', async change => {
    expect(await registerBilateralAgreementAction(null, agreement(change))).toEqual({ error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_invalid })
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('ett annat bolags nätföretag går inte att välja', async () => {
    io.rows.mockResolvedValue({ data: null, error: null })
    expect(await registerBilateralAgreementAction(null, agreement())).toHaveProperty('error')
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('återkallas med skäl', async () => {
    expect(await withdrawBilateralAgreementAction(null, form({ agreement_id: id(7), reason: '' }))).toEqual({ error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_reason_required })
    expect(io.rpc).not.toHaveBeenCalled()
    expect(await withdrawBilateralAgreementAction(null, form({ agreement_id: id(7), reason: 'Uppsagd' }))).toHaveProperty('saved')
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_withdraw_bilateral_prodat_agreement_v1', { p_company_id: id(1), p_actor_user_id: id(9), p_agreement_id: id(7), p_reason: 'Uppsagd' })
  })
})

describe('valet av H på bytet', () => {
  it.each([['use', true, 'H'], ['remove', false, 'removed']] as const)('%s sparas i bolagets miljö', async (choice, use, saved) => {
    expect(await chooseBilateralSwitchAction(null, pick({ choice, environment: 'test' }))).toEqual({ saved })
    expect(io.access).toHaveBeenCalledWith({ allOf: ['switching.write', 'communication.write', 'contracts.read', 'metering.write'] })
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_choose_bilateral_switch_h_v1', { p_company_id: id(1), p_switch_id: id(4), p_actor_user_id: id(9), p_environment: 'production', p_use: use })
  })
  it('utan gällande överenskommelse får handläggaren skälet på svenska', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { message: 'bilateral_switch_agreement_not_current', code: '23514' } })
    expect(await chooseBilateralSwitchAction(null, pick())).toEqual({ error: BILATERAL_AGREEMENT_TEXT.bilateral_switch_agreement_not_current })
  })
  it('ett okänt databasfel visas aldrig', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { message: 'relation "secret" does not exist' } })
    expect(JSON.stringify(await chooseBilateralSwitchAction(null, pick()))).not.toContain('secret')
  })
  it('ett ärende som användaren inte får se, eller i ett annat bolag, ändras inte', async () => {
    io.request.mockResolvedValueOnce(null)
    expect(await chooseBilateralSwitchAction(null, pick())).toHaveProperty('error')
    io.company.mockRejectedValue(new Error('Du saknar behörighet för valt bolag.'))
    expect(await chooseBilateralSwitchAction(null, pick())).toEqual({ error: 'Du saknar behörighet för valt bolag.' })
    expect(await chooseBilateralSwitchAction(null, pick({ choice: 'annat' }))).toHaveProperty('error')
    expect(io.rpc).not.toHaveBeenCalled()
  })

  const open = { request_type: 'switch', status: 'draft', prodat_variant: 'L' }
  it('visas bara när bolaget har ett godkänt avtal, eller när H redan är valt', async () => {
    io.rows.mockResolvedValue({ data: [], error: null })
    expect(await readBilateralSwitchChoice(id(1), open)).toBeNull()
    expect(await readBilateralSwitchChoice(id(1), { ...open, prodat_variant: 'H' })).toEqual({ chosen: true })
    io.rows.mockResolvedValue({ data: [{ id: id(7) }], error: null })
    expect(await readBilateralSwitchChoice(id(1), open)).toEqual({ chosen: false })
    expect(io.rows).toHaveBeenLastCalledWith('tenant_bilateral_agreements', { company_id: id(1), capability_code: 'PRODAT:BILATERAL:normal_start_h', is_enabled: true })
    for (const change of [{ request_type: 'move_in' }, { status: 'accepted' }, { outbound_z03_message_id: id(91) }, { inbound_z04_message_id: id(92) }, { paused_at: '2026-12-24' }, { lifecycle_blocked: true }])
      expect(await readBilateralSwitchChoice(id(1), { ...open, ...change })).toBeNull()
    expect(await readBilateralSwitchChoice(null, open)).toBeNull()
  })
})

it('bytet visar valet i klartext', () => {
  expect(renderToStaticMarkup(createElement(BilateralSwitchPanel, { switchRequestId: id(4), chosen: false }))).toContain('Använd överenskommelsen för bytet')
  expect(renderToStaticMarkup(createElement(BilateralSwitchPanel, { switchRequestId: id(4), chosen: true }))).toContain('Ta bort valet av överenskommelsen')
})
describe('sidan om Z03H', () => {
  const row = (status: BilateralAgreement['status']): BilateralAgreement => ({ id: id(7), environment: 'production', gridCompany: 'Syntetnät', sourceReference: 'ÖK 1', firstDay: '2027-01-01', lastDay: null, status })
  const page = (agreements: BilateralAgreement[], canApprove = false, canWrite = true) =>
    renderToStaticMarkup(createElement(BilateralAgreements, { gridOwners: [{ id: id(55), label: 'Syntetnät · Produktion' }], agreements, canWrite, canApprove }))
  it('säger att Z03H är avstängt och vad som krävs', () => {
    const html = page([])
    for (const text of ['Överenskommen anmälan är avstängd', 'Inget avtal är registrerat', 'En superadmin läser avtalet och godkänner det', 'godkänd drift, roll, koppling och certifikat', 'Registrera avtalet']) expect(html).toContain(text)
    for (const text of ['Godkänn och slå på', 'Återkalla avtalet']) expect(html).not.toContain(text)
  })
  it.each([['waiting', 'Väntar på superadmin'], ['future', 'Börjar gälla första dagen'], ['expired', 'Sista dagen har passerat'], ['withdrawn', 'Återkallat']] as const)('är avstängt när avtalet är %s', (status, text) => {
    const html = page([row(status)], true)
    expect(html).toContain('Överenskommen anmälan är avstängd')
    expect(html).toContain(text)
    expect(html.includes('Godkänn och slå på')).toBe(status === 'waiting')
    expect(html.includes('Återkalla avtalet')).toBe(status !== 'withdrawn')
  })
  it('säger för vilket nätföretag det är påslaget', () => {
    expect(page([row('active')])).toContain('Det gäller bara Syntetnät (produktion). För alla andra är den avstängd.')
  })
  it('knappen för att godkänna finns bara för en superadmin, och den som bara får läsa ser inga formulär', () => {
    expect(page([row('waiting')])).not.toContain('Godkänn och slå på')
    expect(page([row('waiting')], false, false)).not.toContain('<form')
  })
})
it('alla skäl går att visa för handläggaren', () => { for (const text of Object.values(BILATERAL_AGREEMENT_TEXT)) expect(isSafeUserMessage(text)).toBe(true) })
