// QB23 renewal pricing (owner decision 2026-12-20): the pure timing/price helpers, the billing
// effective-version helper and the daily price step (two companies, each contract isolated).
import { describe, expect, it, vi } from 'vitest'
import {
  hasRenewalSuccessor,
  loadLockedRenewalPrice,
  lockedRenewalPrice,
  renewalEffectivePriceVersions,
  renewalPriceAction,
  RENEWAL_PRICE_SNAPSHOT_SOURCE,
  type RenewalPriceDecision,
  type RenewalPriceWorkRow,
} from '@/lib/contract-renewals/renewalPrice'
import {
  processRenewalPriceRow,
  renewalPriceTaskDescription,
  renewalPriceTaskId,
  runContractRenewalPriceStep,
  type RenewalPriceStepDeps,
} from '@/lib/contract-renewals/renewalPriceRunner'

const A = '00000000-0000-4000-8000-0000000000a1'
const B = '00000000-0000-4000-8000-0000000000b1'

function work(overrides: Partial<RenewalPriceWorkRow> = {}): RenewalPriceWorkRow {
  return {
    company_id: A, customer_id: '00000000-0000-4000-8000-0000000000c1', contract_id: '00000000-0000-4000-8000-000000000101',
    effective_on: '2027-03-01', reminder_on: '2026-11-16', choice_due_by: '2026-12-15', lock_on: '2026-12-16', price_area: 'SE3',
    customer_type: 'private', preferred_option_id: null, contract_name: 'Fast pris 12 mån', contract_number: 'AV-1',
    customer_contract_reference: null, customer_name: 'Anna Exempel', decision_id: null, decision_status: null, choice: null,
    decided_by: null, fixed_price_ore_per_kwh: null, monthly_fee_sek: null, product_name: null, reminder_sent_at: null,
    reminder_task_id: null, blocking_task_id: null, blocked_reason: null, locked_on: null, successor_snapshot_id: null,
    last_choice_on: '2026-12-31', notice_status: null, notice_sent_on: null, notice_stated: false, notice_block: null, ...overrides,
  }
}

function decision(overrides: Partial<RenewalPriceDecision> = {}): RenewalPriceDecision {
  return {
    id: 'decision-1', company_id: A, customer_id: work().customer_id, contract_id: work().contract_id, effective_on: '2027-03-01',
    price_area: 'SE3', status: 'locked', choice: 'new_prices', decided_by: 'company', fixed_price_ore_per_kwh: '89.9000',
    monthly_fee_sek: null, price_option_id: null, product_name: null, choice_due_by: '2026-12-15', lock_on: '2026-12-16',
    blocked_reason: null, blocking_task_id: null, successor_snapshot_id: 'snap-2', locked_on: '2026-12-16', ...overrides,
  }
}

describe('renewal price timing', () => {
  it('reminds once before the lock day, locks from the lock day, never acts on a settled decision', () => {
    expect(renewalPriceAction(work(), '2026-11-15')).toBe('wait')
    expect(renewalPriceAction(work(), '2026-11-16')).toBe('remind')
    expect(renewalPriceAction(work({ decision_status: 'awaiting_company', reminder_sent_at: '2026-11-16T05:00:00Z' }), '2026-12-01')).toBe('wait')
    expect(renewalPriceAction(work({ decision_status: 'decided' }), '2026-12-01')).toBe('wait')
    expect(renewalPriceAction(work({ decision_status: 'awaiting_company', reminder_sent_at: '2026-11-16T05:00:00Z' }), '2026-12-16')).toBe('lock')
    expect(renewalPriceAction(work({ decision_status: 'blocked' }), '2026-12-20')).toBe('lock')
    expect(renewalPriceAction(work({ decision_status: 'locked' }), '2026-12-20')).toBe('wait')
    expect(renewalPriceAction(work({ decision_status: 'cancelled' }), '2026-12-20')).toBe('wait')
  })
})

describe('locked renewal price', () => {
  it('only a locked positive price is a price; the product name is used only for the area product', () => {
    expect(lockedRenewalPrice(decision({ monthly_fee_sek: '39.5' }))).toEqual({ productLabel: 'Fast elpris', fixedPriceOrePerKwh: 89.9,
      monthlyFeeSek: 39.5, priceText: 'Fast elpris: fast elpris 89,9 öre/kWh; månadsavgift 39,5 kr/mån' })
    expect(lockedRenewalPrice(decision({ choice: 'area_product', product_name: ' Fast pris SE3 ' }))?.priceText).toBe('Fast pris SE3: fast elpris 89,9 öre/kWh')
    expect(lockedRenewalPrice(decision({ product_name: 'Ignoreras' }))?.productLabel).toBe('Fast elpris')
    for (const status of ['awaiting_company', 'decided', 'blocked', 'cancelled'] as const) expect(lockedRenewalPrice(decision({ status }))).toBeNull()
    expect(lockedRenewalPrice(decision({ fixed_price_ore_per_kwh: null }))).toBeNull()
    expect(lockedRenewalPrice(decision({ fixed_price_ore_per_kwh: '0' }))).toBeNull()
    expect(lockedRenewalPrice(null)).toBeNull()
  })

  it('loads only the same company, contract and binding end, and only for a renewing fixed-price contract', async () => {
    const row = { source: 'renewing', contract_type: 'fixed', company_id: A, contract_id: work().contract_id, term_end_on: '2027-03-01' }
    const loader = vi.fn(async () => decision())
    expect(await loadLockedRenewalPrice(loader, row)).toMatchObject({ fixedPriceOrePerKwh: 89.9 })
    expect(await loadLockedRenewalPrice(loader, { ...row, term_end_on: '2028-03-01' })).toBeNull()
    expect(await loadLockedRenewalPrice(async () => decision({ company_id: B }), row)).toBeNull()
    expect(await loadLockedRenewalPrice(async () => decision({ contract_id: 'other' }), row)).toBeNull()
    loader.mockClear()
    expect(await loadLockedRenewalPrice(loader, { ...row, contract_type: 'variable_monthly' })).toBeNull()
    expect(await loadLockedRenewalPrice(loader, { ...row, source: 'fixed_term' })).toBeNull()
    expect(loader).not.toHaveBeenCalled()
  })

  it('only the 11 § notice announces the price; the reminder and the confirmation repeat a price it stated', async () => {
    const row = { source: 'renewing', contract_type: 'fixed', company_id: A, contract_id: work().contract_id, term_end_on: '2027-03-01' }
    const untold = async () => decision({ notice_stated: false })
    expect(await loadLockedRenewalPrice(untold, { ...row, kind: 'binding_end_notice' })).toMatchObject({ fixedPriceOrePerKwh: 89.9 })
    for (const kind of ['term_end_reminder', 'renewal_confirmation']) {
      expect(await loadLockedRenewalPrice(untold, { ...row, kind })).toBeNull()
      expect(await loadLockedRenewalPrice(async () => decision({ notice_stated: true }), { ...row, kind })).toMatchObject({ fixedPriceOrePerKwh: 89.9 })
    }
  })
})

describe('renewal effective price versions (billing)', () => {
  const original = { id: 'snap-1', source: 'contract_signing', valid_from: '2026-03-01', valid_to: null, snapshot_json: {} }
  const successor = { id: 'snap-2', source: RENEWAL_PRICE_SNAPSHOT_SOURCE, valid_from: '2027-03-01', valid_to: null,
    snapshot_json: { renewal_decision_id: 'decision-1' } }

  it('the earlier version ends the day before the successor; rows are copied, never mutated', () => {
    const result = renewalEffectivePriceVersions([original, successor], '2027-02-01')
    expect(result).toEqual([{ ...original, valid_to: '2027-02-28' }, successor])
    expect(original.valid_to).toBeNull()
    expect(hasRenewalSuccessor([original, successor])).toBe(true)
  })

  it('a segment entirely after the binding end is priced only by the successor', () => {
    expect(renewalEffectivePriceVersions([original, successor], '2027-03-01')).toEqual([successor])
  })

  it('without exactly one successor, or a forged successor, the versions are unchanged', () => {
    expect(renewalEffectivePriceVersions([original], '2027-03-01')).toEqual([original])
    const second = { ...successor, id: 'snap-3', valid_from: '2028-03-01' }
    expect(renewalEffectivePriceVersions([original, successor, second], '2027-03-01')).toEqual([original, successor, second])
    expect(hasRenewalSuccessor([original, successor, second])).toBe(false)
    const forged = { ...successor, snapshot_json: {} }
    expect(renewalEffectivePriceVersions([original, forged], '2027-03-01')).toEqual([original, forged])
    const closed = { ...successor, valid_to: '2027-12-31' }
    expect(hasRenewalSuccessor([original, closed])).toBe(false)
  })

  it('an earlier version that already ends before the successor keeps its end', () => {
    const ended = { ...original, valid_to: '2027-01-31' }
    expect(renewalEffectivePriceVersions([ended, successor], '2027-01-01')).toEqual([ended, successor])
  })
})

describe('daily price step', () => {
  function stepDeps(rows: RenewalPriceWorkRow[], lockResult: (row: { companyId: string }) => RenewalPriceDecision) {
    const d: RenewalPriceStepDeps = {
      cancelStale: vi.fn(async () => 1),
      listWork: vi.fn(async () => rows),
      open: vi.fn(async () => ({ ...decision({ status: 'awaiting_company' }), created: true })),
      lock: vi.fn(async (input: { companyId: string }) => ({ ...lockResult(input), unchanged: false })),
      ensureTask: vi.fn(async (kind, row) => renewalPriceTaskId(kind, row.company_id, row.contract_id, row.effective_on)),
      closeTasks: vi.fn(async () => undefined),
    }
    return d
  }

  it('task ids are deterministic per kind, company, contract and binding end', () => {
    const id = renewalPriceTaskId('choice', A, work().contract_id, '2027-03-01')
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(renewalPriceTaskId('choice', A, work().contract_id, '2027-03-01')).toBe(id)
    expect(renewalPriceTaskId('choice', B, work().contract_id, '2027-03-01')).not.toBe(id)
    expect(renewalPriceTaskId('blocked', A, work().contract_id, '2027-03-01')).not.toBe(id)
    expect(renewalPriceTaskId('choice', A, work().contract_id, '2028-03-01')).not.toBe(id)
  })

  it('the company notice names both choices, the deadline, the default and the billing hold', () => {
    const text = renewalPriceTaskDescription('choice', work())
    expect(text).toContain('löper ut 28 februari 2027')
    expect(text).toContain('Välj senast 15 december 2026')
    expect(text).toContain('Sista dagen ett pris kan låsas är 31 december 2026')
    expect(text).toContain('(a) nya priser')
    expect(text).toContain('(b) att avtalet fortsätter som bolagets fastprisprodukt för elområdet SE3')
    expect(text).toContain('faktureringen efter bindningstidens slut hålls')
    expect(renewalPriceTaskDescription('blocked', work(), 'no_default_price')).toContain('ingen aktiv fastprisprodukt')
  })

  it('reminds: the choice task first, then the decision is opened with its id', async () => {
    const d = stepDeps([], () => decision())
    expect(await processRenewalPriceRow(d, work(), '2026-11-20')).toBe('reminded')
    const taskId = renewalPriceTaskId('choice', A, work().contract_id, '2027-03-01')
    expect(d.open).toHaveBeenCalledWith({ companyId: A, contractId: work().contract_id, today: '2026-11-20', reminderTaskId: taskId, communicationLogId: null })
    expect(d.lock).not.toHaveBeenCalled()
  })

  it('locks on the lock day and closes both tasks of a previously blocked decision', async () => {
    const d = stepDeps([], () => decision())
    expect(await processRenewalPriceRow(d, work({ decision_status: 'blocked', blocked_reason: 'no_default_price' }), '2026-12-20')).toBe('locked')
    const blocked = renewalPriceTaskId('blocked', A, work().contract_id, '2027-03-01')
    expect(d.lock).toHaveBeenCalledWith({ companyId: A, contractId: work().contract_id, effectiveOn: '2027-03-01', today: '2026-12-20', blockingTaskId: blocked })
    expect(d.closeTasks).toHaveBeenCalledWith(A, [renewalPriceTaskId('choice', A, work().contract_id, '2027-03-01'), blocked], null)
  })

  it('a blocked lock raises the blocking task with the reason', async () => {
    const d = stepDeps([], () => decision({ status: 'blocked', blocked_reason: 'area_product_ambiguous', successor_snapshot_id: null, locked_on: null }))
    expect(await processRenewalPriceRow(d, work(), '2026-12-16')).toBe('blocked')
    expect(d.ensureTask).toHaveBeenCalledWith('blocked', work(), 'area_product_ambiguous')
    expect(d.closeTasks).not.toHaveBeenCalled()
  })

  it.each(['notice_deadline_passed', 'notice_sent_without_price'] as const)('%s: staff are told that nothing changes, and the choice task is closed', async (reason) => {
    const d = stepDeps([], () => decision({ status: 'blocked', blocked_reason: reason, successor_snapshot_id: null, locked_on: null }))
    expect(await processRenewalPriceRow(d, work(), '2027-01-05')).toBe('blocked')
    expect(d.ensureTask).toHaveBeenCalledWith('blocked', work(), reason)
    expect(d.closeTasks).toHaveBeenCalledExactlyOnceWith(A, [renewalPriceTaskId('choice', A, work().contract_id, '2027-03-01')], null)
    const text = renewalPriceTaskDescription('blocked', work(), reason)
    expect(text).toContain('Priset har inte ändrats')
    expect(text).toContain('senast 31 december 2026')
    expect(text).not.toContain('Välj nya priser')
  })

  it('two companies: every call is bound to the row company, one failure never stops the other', async () => {
    const rowA = work({ decision_status: 'awaiting_company', reminder_sent_at: '2026-11-16T05:00:00Z' })
    const rowB = work({ company_id: B, contract_id: '00000000-0000-4000-8000-000000000202', customer_id: '00000000-0000-4000-8000-0000000000c2' })
    const d = stepDeps([rowA, rowB], (input) => {
      if (input.companyId === A) throw new Error('db down')
      return decision({ company_id: B, contract_id: rowB.contract_id })
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await runContractRenewalPriceStep({ today: '2026-12-16', limit: 50 }, d))
      .toEqual({ scanned: 2, reminded: 0, locked: 1, blocked: 0, cancelled: 1, failed: 1 })
    error.mockRestore()
    expect(d.lock).toHaveBeenCalledWith(expect.objectContaining({ companyId: B, contractId: rowB.contract_id }))
    expect(d.closeTasks).toHaveBeenCalledWith(B, [renewalPriceTaskId('choice', B, rowB.contract_id, '2027-03-01')], null)
    expect(d.cancelStale).toHaveBeenCalledWith('2026-12-16', 500)
  })

  it('rejects an invalid date before touching the database', async () => {
    const d = stepDeps([], () => decision())
    await expect(runContractRenewalPriceStep({ today: '2026-13-01', limit: 50 }, d)).rejects.toThrow()
    expect(d.cancelStale).not.toHaveBeenCalled()
  })
})
