// QB23 renewal pricing (owner decision 2026-12-20): the admin page Priser efter bindningstiden
// and its actions. The page is guarded first and reads only the selected company; the choice
// action checks contracts.read + pricing.write for the company, parses Swedish decimals, and
// locks at once from the lock day; settings go through the company admin guard and the owner
// check in the database.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b1'
const CONTRACT = '00000000-0000-4000-8000-000000000101'
const OPTION = '00000000-0000-4000-8000-00000000d001'
const VARIABLE = '00000000-0000-4000-8000-00000000d002'
const REASON = 'Våra inköpskostnader för el har ökat.'

const mocks = vi.hoisted(() => ({
  calls: [] as Array<{ fn: string; args: unknown[] }>,
  rows: [] as unknown[],
  today: '2026-12-01',
  owner: false,
  platformAdmin: false,
  canChoose: true,
  operational: vi.fn(),
  scopedAction: vi.fn(),
  choose: vi.fn(),
  lock: vi.fn(),
  updateSettings: vi.fn(),
  closeTasks: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async (...args: unknown[]) => { mocks.calls.push({ fn: 'pageKey', args }); return { userId: 'user-1', companyId: COMPANY, isPlatformAdmin: mocks.platformAdmin } },
  requireCompanyScopedAdminAccess: async (...args: unknown[]) => { mocks.calls.push({ fn: 'scopedAdmin', args }); return { userId: 'user-1' } },
  requireCompanyOperationalActionAccess: mocks.operational,
  requireCompanyScopedActionAccess: mocks.scopedAction,
}))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentCompanyOperationalAction: async () => mocks.canChoose }))
vi.mock('@/lib/contract-renewals/db', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/contract-renewals/db')>(),
  isContractRenewalSettingsOwner: async () => mocks.owner,
}))
vi.mock('@/lib/contract-renewals/renewalPriceDb', () => ({
  listRenewalPriceWork: async (input: { companyId: string }) => { mocks.calls.push({ fn: 'listWork', args: [input] }); return mocks.rows },
  listRenewalProducts: async (companyId: string, type: string) => { mocks.calls.push({ fn: 'products', args: [companyId, type] })
    return type === 'variable_monthly' ? [{ id: VARIABLE, name: 'Rörligt Bas', optionReference: 'RM', isDefault: false }] : [{ id: OPTION, name: 'Fast pris SE3', optionReference: 'FAST-SE3', isDefault: true }] },
  readRenewalPriceSettings: async () => ({ defaultKind: 'fixed', priceOptionId: OPTION, variableOptionId: null, choiceLeadDays: 30, reason: null }),
  chooseRenewalPrice: mocks.choose,
  lockRenewalPrice: mocks.lock,
  updateRenewalPriceSettings: mocks.updateSettings,
  cancelStaleRenewalPriceDecisions: vi.fn(),
  listOldPriceWork: vi.fn(),
  continueOldPrice: vi.fn(),
  openRenewalPriceDecision: vi.fn(),
  getRenewalPriceDecision: vi.fn(),
}))
vi.mock('@/lib/contract-renewals/renewalPriceRunner', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/contract-renewals/renewalPriceRunner')>(),
  closeRenewalPriceTasks: mocks.closeTasks,
}))
vi.mock('@/lib/time/stockholm', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/time/stockholm')>(),
  currentStockholmCalendarDate: () => mocks.today,
}))

import ContractRenewalPricesPage from '@/app/admin/contracts/forlangningar/priser/page'
import { chooseRenewalPriceAction, updateRenewalPriceSettingsAction } from '@/app/admin/contracts/forlangningar/priser/actions'
import { ContractNoticeDbError } from '@/lib/contract-renewals/db'
import { renewalPriceTaskId } from '@/lib/contract-renewals/renewalPriceRunner'

function work(overrides: Record<string, unknown> = {}) {
  return {
    company_id: COMPANY, customer_id: '00000000-0000-4000-8000-0000000000c1', contract_id: CONTRACT, effective_on: '2027-03-01',
    reminder_on: '2026-11-16', choice_due_by: '2026-12-15', lock_on: '2026-12-16', price_area: 'SE3', customer_type: 'private',
    preferred_option_id: null, contract_name: 'Fast pris 12 mån', contract_number: 'AV-1', customer_contract_reference: null,
    customer_name: 'Anna Exempel', decision_id: 'd-1', decision_status: 'awaiting_company', choice: null, decided_by: null,
    fixed_price_ore_per_kwh: null, monthly_fee_sek: null, product_name: null, reminder_sent_at: '2026-11-16T05:00:00Z',
    reminder_task_id: null, blocking_task_id: null, blocked_reason: null, locked_on: null, successor_snapshot_id: null,
    last_choice_on: '2026-12-31', notice_status: null, notice_sent_on: null, notice_stated: false, notice_block: null, ...overrides,
  }
}

function form(values: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

async function redirectOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.startsWith('redirect:')) return decodeURIComponent(message.slice('redirect:'.length))
    throw error
  }
  throw new Error('expected a redirect')
}

async function render(search: Record<string, string> = {}) {
  return renderToStaticMarkup(await ContractRenewalPricesPage({ searchParams: Promise.resolve(search) }))
}

beforeEach(() => {
  mocks.calls.length = 0
  mocks.rows = []
  mocks.today = '2026-12-01'
  mocks.owner = false
  mocks.platformAdmin = false
  mocks.canChoose = true
  for (const fn of [mocks.operational, mocks.scopedAction, mocks.choose, mocks.lock, mocks.updateSettings, mocks.closeTasks]) fn.mockReset()
  mocks.operational.mockResolvedValue({ userId: 'user-1' })
  mocks.scopedAction.mockResolvedValue({ userId: 'user-1' })
  mocks.choose.mockImplementation(async (input: { companyId: string; contractId: string }) => ({ ...work(), company_id: input.companyId, status: 'decided' }))
})

describe('page', () => {
  it('N30: refuses ?company= for another company than the selected one, before any read', async () => {
    expect(await redirectOf(render({ company: OTHER }))).toBe('/no-access')
    expect(mocks.calls.map((call) => call.fn)).toEqual(['pageKey'])
    await render({ company: COMPANY })
    expect(mocks.calls.find((call) => call.fn === 'listWork')?.args[0]).toMatchObject({ companyId: COMPANY })
  })

  it('a platform admin may open another company; the page guards first and reads only that company', async () => {
    mocks.platformAdmin = true
    await render({ company: OTHER })
    expect(mocks.calls[0]).toEqual({ fn: 'pageKey', args: ['contracts.catalog'] })
    expect(mocks.calls[1]).toEqual({ fn: 'scopedAdmin', args: [OTHER] })
    expect(mocks.calls.find((call) => call.fn === 'listWork')?.args[0]).toMatchObject({ companyId: OTHER, includeSettled: true })
    expect(mocks.calls.find((call) => call.fn === 'products')?.args).toEqual([OTHER, 'fixed'])
  })

  it('shows both choices for an open decision, the blocked reason, and a locked price without a form', async () => {
    mocks.rows = [
      work(),
      work({ contract_id: '00000000-0000-4000-8000-000000000102', decision_status: 'blocked', blocked_reason: 'area_product_ambiguous' }),
      work({ contract_id: '00000000-0000-4000-8000-000000000103', decision_status: 'locked', choice: 'new_prices', decided_by: 'company',
        fixed_price_ore_per_kwh: '89.5', monthly_fee_sek: '39' }),
    ]
    const html = await render()
    expect(html).toContain('(a) Nya priser från 1 mars 2027')
    expect(html).toContain('(b) Bolagets fastprisprodukt för SE3')
    expect(html).toContain('Blockerad: bolaget har flera fastprisprodukter för elområdet och ingen är vald som standard')
    expect(html).toContain('Fast elpris: fast elpris 89,5 öre/kWh; månadsavgift 39 kr/mån (exkl. moms)')
    expect(html.match(/name="choice" value="new_prices"/g)).toHaveLength(2)
    expect(html).toContain('Standardvalet ändras av bolagets ägare.')
  })

  it('shows the last day to choose and that the area product means no monthly fee', async () => {
    mocks.rows = [work()]
    const html = await render()
    expect(html).toContain('Sista dag att välja: 31 december 2026')
    expect(html).toContain('Produktens månadsavgift följer inte med: månadsavgiften blir 0 kr från 1 mars 2027')
    expect(html).toContain('Med en fastprisprodukt som standard blir månadsavgiften 0 kr')
  })

  it('a choice refused because of the customer notice shows why and no form', async () => {
    mocks.today = '2027-01-05'
    mocks.rows = [work({ decision_status: 'blocked', blocked_reason: 'notice_deadline_passed', notice_block: 'notice_deadline_passed' })]
    const html = await render()
    expect(html).toContain('Det går inte att välja pris: sista dagen för att meddela kunden ett nytt pris (senast två månader och minst 60 dagar före bindningstidens slut) har passerat')
    expect(html).toContain('Det tidigare priset fortsätter från 1 mars 2027 om avtalet kunden signerade säger det; annars hålls faktureringen för granskning.')
    expect(html).not.toContain('name="choice"')
    mocks.rows = [work({ decision_status: 'blocked', blocked_reason: 'notice_deadline_passed', notice_block: 'notice_deadline_passed', continued_snapshot_id: 'snap-3' })]
    expect(await render()).toContain('Det tidigare priset fortsätter därför från 1 mars 2027, enligt avtalet.')
  })

  it('a mix: only the fixed share is chosen, with no product and no monthly fee field', async () => {
    mocks.rows = [work({ contract_type: 'mixed', variable_allowed: true, mixed_share_terms: { fixed_weight_percent: 60, spot_weight_percent: 40, price_components: [] } })]
    const html = await render()
    expect(html).toContain('Nytt fast pris för den fasta andelen')
    expect(html).toContain('Bolagets fastprisprodukt används inte för mixavtal')
    expect(html).toContain('Rörligt månadspris för den fasta andelen')
    for (const field of ['name="monthly_fee_sek"', 'name="price_option_id"', 'value="area_product"']) expect(html).not.toContain(field)
  })

  it('F2: the variable monthly price is offered only when the signed contract allows it', async () => {
    mocks.rows = [work()]
    const refused = await render()
    expect(refused).not.toContain('value="variable_monthly"/><p')
    expect(refused).toContain('(c) Rörligt månadspris går inte att välja')
    mocks.rows = [work({ variable_allowed: true })]
    const html = await render()
    expect(html).toContain('(c) Rörligt månadspris i SE3')
    expect(html).toContain('Rörligt Bas')
    expect(html.match(/name="price_change_reason"/g)).toHaveLength(3)
    expect(html).toContain('Skälet till det nya priset saknas')
  })

  it('a locked price shows whether the customer has been told', async () => {
    const locked = { decision_status: 'locked', choice: 'new_prices', decided_by: 'company', fixed_price_ore_per_kwh: '89.5', monthly_fee_sek: null }
    mocks.rows = [work(locked)]
    expect(await render()).toContain('Beskedet måste skickas senast 31 december 2026')
    mocks.rows = [work({ ...locked, notice_status: 'sent', notice_sent_on: '2026-12-16', notice_stated: true })]
    expect(await render()).toContain('Kunden har fått besked om priset 16 december 2026.')
    mocks.today = '2027-01-05'
    mocks.rows = [work(locked)]
    expect(await render()).toContain('Det nya priset faktureras inte')
  })

  it('without pricing.write no choice form; the owner gets the default form', async () => {
    mocks.rows = [work()]
    mocks.canChoose = false
    mocks.owner = true
    const html = await render()
    expect(html).not.toContain('name="choice"')
    expect(html).toContain('name="renewal_price_option_id"')
    expect(html).toContain('Fast pris SE3')
  })
})

describe('choice action', () => {
  const base = { company_id: COMPANY, contract_id: CONTRACT, effective_on: '2027-03-01', price_change_reason: REASON }

  it('new prices before the lock day: guarded with pricing.write, Swedish decimals, locked later', async () => {
    const url = await redirectOf(chooseRenewalPriceAction(form({ ...base, choice: 'new_prices', fixed_price_ore_per_kwh: '89,5', monthly_fee_sek: '39' })))
    expect(mocks.operational).toHaveBeenCalledWith(COMPANY, { allOf: ['contracts.read', 'pricing.write'] })
    expect(mocks.choose).toHaveBeenCalledWith({ companyId: COMPANY, actorUserId: 'user-1', contractId: CONTRACT, effectiveOn: '2027-03-01',
      choice: 'new_prices', fixedPriceOrePerKwh: 89.5, monthlyFeeSek: 39, priceOptionId: null, reason: REASON, today: '2026-12-01' })
    expect(mocks.lock).not.toHaveBeenCalled()
    expect(url).toContain('status=ok&message=Priset är valt. Det låses när kundbeskedet förbereds.')
  })

  it('from the lock day the choice is locked at once and both tasks are closed', async () => {
    mocks.today = '2026-12-20'
    mocks.lock.mockResolvedValue({ ...work(), status: 'locked' })
    const url = await redirectOf(chooseRenewalPriceAction(form({ ...base, choice: 'area_product', price_option_id: OPTION })))
    expect(mocks.choose).toHaveBeenCalledWith(expect.objectContaining({ choice: 'area_product', priceOptionId: OPTION, fixedPriceOrePerKwh: null }))
    const blocked = renewalPriceTaskId('blocked', COMPANY, CONTRACT, '2027-03-01')
    expect(mocks.lock).toHaveBeenCalledWith({ companyId: COMPANY, contractId: CONTRACT, effectiveOn: '2027-03-01', today: '2026-12-20',
      actorUserId: 'user-1', blockingTaskId: blocked })
    expect(mocks.closeTasks).toHaveBeenCalledWith(COMPANY, [renewalPriceTaskId('choice', COMPANY, CONTRACT, '2027-03-01'), blocked], 'user-1')
    expect(url).toContain('Priset är valt och låst')
  })

  it('a choice the notice rule refuses, or a lock it blocks, changes no price and says why', async () => {
    mocks.today = '2027-01-05'
    mocks.choose.mockRejectedValueOnce(new ContractNoticeDbError({ code: '55000', message: 'contract_renewal_price_notice_deadline_passed' }))
    expect(await redirectOf(chooseRenewalPriceAction(form({ ...base, choice: 'new_prices', fixed_price_ore_per_kwh: '90' }))))
      .toContain('senast två månader och minst 60 dagar före bindningstidens slut och den dagen har passerat. Inget pris har ändrats.')
    expect(mocks.lock).not.toHaveBeenCalled()
    mocks.lock.mockResolvedValue({ ...work(), status: 'blocked', blocked_reason: 'notice_sent_without_price' })
    expect(await redirectOf(chooseRenewalPriceAction(form({ ...base, choice: 'new_prices', fixed_price_ore_per_kwh: '90' }))))
      .toContain('priset kunde inte låsas: kunden har redan fått beskedet')
    expect(mocks.closeTasks).not.toHaveBeenCalled()
  })

  it('the reason is required and may not market anything; a variable choice sends no typed price', async () => {
    const choice = { ...base, choice: 'variable_monthly', price_option_id: VARIABLE, fixed_price_ore_per_kwh: '1' }
    for (const price_change_reason of ['', 'kort']) {
      expect(await redirectOf(chooseRenewalPriceAction(form({ ...choice, price_change_reason })))).toContain('Ange skälet till det nya priset')
    }
    expect(await redirectOf(chooseRenewalPriceAction(form({ ...choice, price_change_reason: 'Passa på, kampanjpris hela året' })))).toContain('marknadsföring')
    expect(mocks.choose).not.toHaveBeenCalled()
    await redirectOf(chooseRenewalPriceAction(form(choice)))
    expect(mocks.choose).toHaveBeenCalledWith(expect.objectContaining({ choice: 'variable_monthly', priceOptionId: VARIABLE, fixedPriceOrePerKwh: null, monthlyFeeSek: null }))
    mocks.choose.mockRejectedValueOnce(new ContractNoticeDbError({ code: '23514', message: 'contract_renewal_price_variable_not_in_contract' }))
    expect(await redirectOf(chooseRenewalPriceAction(form(choice)))).toContain('avtalet kunden signerade säger inte att priset kan bli rörligt')
  })

  it('refuses bad input and a refused guard before any write; database codes become Swedish', async () => {
    expect(await redirectOf(chooseRenewalPriceAction(form({ ...base, choice: 'new_prices', fixed_price_ore_per_kwh: '8x' }))))
      .toContain('status=error&message=Ange elpriset som ett tal.')
    expect(await redirectOf(chooseRenewalPriceAction(form({ ...base, choice: 'old_price' })))).toContain('Välj avtal och prisval.')
    expect(mocks.choose).not.toHaveBeenCalled()
    mocks.operational.mockRejectedValueOnce(new Error('Du saknar behörighet.'))
    expect(await redirectOf(chooseRenewalPriceAction(form({ ...base, choice: 'new_prices', fixed_price_ore_per_kwh: '90' })))).toContain('status=error')
    expect(mocks.choose).not.toHaveBeenCalled()
    mocks.choose.mockRejectedValueOnce(new ContractNoticeDbError({ code: '55000', message: 'contract_renewal_price_locked' }))
    expect(await redirectOf(chooseRenewalPriceAction(form({ ...base, choice: 'new_prices', fixed_price_ore_per_kwh: '90' }))))
      .toContain('Priset är redan låst och kan inte ändras här.')
  })
})

describe('default settings action', () => {
  const settings = { company_id: COMPANY, renewal_default_kind: 'variable_monthly', renewal_price_option_id: '', renewal_choice_lead_days: '30', renewal_price_change_reason: REASON }

  it('refuses an unknown kind and a missing reason before any write', async () => {
    expect(await redirectOf(updateRenewalPriceSettingsAction(form({ ...settings, renewal_default_kind: 'variable_hourly' })))).toContain('Välj nytt fast pris eller rörligt månadspris.')
    expect(await redirectOf(updateRenewalPriceSettingsAction(form({ ...settings, renewal_price_change_reason: '' })))).toContain('Ange skälet')
    expect(mocks.updateSettings).not.toHaveBeenCalled()
  })

  it('company admin guard; the owner check is the database and its code is Swedish', async () => {
    expect(await redirectOf(updateRenewalPriceSettingsAction(form({ ...settings, renewal_price_option_id: OPTION, renewal_variable_option_id: VARIABLE }))))
      .toContain('status=ok')
    expect(mocks.scopedAction).toHaveBeenCalledWith(COMPANY)
    expect(mocks.updateSettings).toHaveBeenCalledWith({ companyId: COMPANY, actorUserId: 'user-1', defaultKind: 'variable_monthly', priceOptionId: OPTION,
      variableOptionId: VARIABLE, choiceLeadDays: 30, reason: REASON })
    mocks.updateSettings.mockRejectedValueOnce(new ContractNoticeDbError({ code: '42501', message: 'contract_renewal_settings_owner_required' }))
    expect(await redirectOf(updateRenewalPriceSettingsAction(form(settings))))
      .toContain('Bara bolagets ägare kan ändra standardvalet.')
  })
})
