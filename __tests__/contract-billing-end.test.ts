// finding: ägarbeslut 2026-12-19 — tillsvidareavtal faktureras enligt uppsägningstid eller bekräftelse på upphört
// One rule for engine, staff card and portal (lib/billing/contractBillingEnd): fixed term = earlier of ends_at and
// ended_at; tillsvidare = notice-period end of the latest notice, or the confirmed market end without a notice;
// never past the market end or a move-out. Views read it within the company (two companies).
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  billingEndText, contractBillingEnd, derivedBillingEnd, earliestMoveOutDay, noticePeriodEndDate,
} from '@/lib/billing/contractBillingEnd'
import { contractCoversSegment } from '@/lib/billing/underlayContractCoverage'
import ContractBillingEndLine, { OPEN_ENDED_BILLING_TEXT } from '@/components/billing/ContractBillingEndLine'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const scopes: Array<[string, string]> = []

vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: (companyId: string) => ({
    from: (table: string) => ({
      select: () => {
        scopes.push([table, companyId])
        const filters: Array<[string, unknown[]]> = []
        const chain: Record<string, unknown> = {}
        chain.in = (column: string, values: unknown[]) => { filters.push([column, values]); return chain }
        chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({
          data: (tables[table] ?? []).filter(row => row.company_id === companyId
            && filters.every(([column, values]) => values.includes(row[column]))),
          error: null,
        }).then(resolve)
        return chain
      },
    }),
  }),
}))

const open = { id: 'k1', customer_id: 'c1', status: 'active', ends_at: null, notice_months: 1, actual_start_date: '2026-01-01' }
const ended = { status: 'ended', customer_id: 'c1', end_date: '2026-11-10', market_end_at: '2026-11-15T23:00:00.000Z', metadata: {} }
const terminated = { ...open, status: 'terminated', termination_reason: 'supply_end', ended_at: '2026-11-10T00:00:00.000Z' }

describe('contractBillingEnd', () => {
  it('tillsvidare without notice is open (no cap); with notice it is the notice-period end', () => {
    expect(contractBillingEnd(open, null)).toEqual({ kind: 'open' })
    expect(contractBillingEnd(open, { receivedAt: '2026-10-13T08:00:00.000Z' }))
      .toEqual({ kind: 'date', date: '2026-11-13', basis: 'notice_period' })
    // The notice day is the Stockholm day: 31 Oct 23:30Z is 1 November.
    expect(noticePeriodEndDate(open, { receivedAt: '2026-10-31T23:30:00.000Z' })).toBe('2026-12-01')
  })

  it('a notice registered on a final contract, or a non-derivable end, gives no extension', () => {
    expect(contractBillingEnd(open, { receivedAt: '2026-10-13T08:00:00Z', registeredOnFinalContract: true })).toEqual({ kind: 'none' })
    expect(contractBillingEnd({ ...open, actual_start_date: null, binding_months: 12 }, { receivedAt: '2026-10-13T08:00:00Z' }))
      .toEqual({ kind: 'none' })
  })

  it('fixed term keeps the earlier of ends_at and (terminated) ended_at; ended_at is not read for tillsvidare', () => {
    expect(contractBillingEnd({ ...terminated, ends_at: '2026-11-20', ended_at: '2026-11-12T09:00:00Z' }, null))
      .toEqual({ kind: 'date', date: '2026-11-12', basis: 'fixed_term' })
    expect(contractBillingEnd({ ...open, ends_at: '2026-11-20', ended_at: '2026-11-12T09:00:00Z' }, null))
      .toEqual({ kind: 'date', date: '2026-11-20', basis: 'fixed_term' })
    expect(contractBillingEnd(terminated, null)).toEqual({ kind: 'open' })
  })
})

describe('derivedBillingEnd', () => {
  it('open contract still supplied, no notice: no end yet; with notice: the notice-period end', () => {
    expect(derivedBillingEnd({ contract: open })).toEqual({ lastBillingDay: null, basis: null })
    expect(derivedBillingEnd({ contract: open, notice: { receivedAt: '2026-10-13T08:00:00Z' } }))
      .toEqual({ lastBillingDay: '2026-11-13', basis: 'notice_period_end' })
  })

  it('ended supply, tillsvidare: market end without notice, min(market end, notice end) with one', () => {
    expect(derivedBillingEnd({ contract: terminated, supply: ended })).toEqual({ lastBillingDay: '2026-11-15', basis: 'market_end' })
    expect(derivedBillingEnd({ contract: terminated, supply: ended, notice: { receivedAt: '2026-10-13T08:00:00Z' } }))
      .toEqual({ lastBillingDay: '2026-11-13', basis: 'notice_period_end' })
    expect(derivedBillingEnd({ contract: terminated, supply: ended, notice: { receivedAt: '2026-10-25T08:00:00Z' } }))
      .toEqual({ lastBillingDay: '2026-11-15', basis: 'market_end' })
  })

  it('never past a move-out, and a move-out termination is not extended', () => {
    expect(derivedBillingEnd({ contract: terminated, supply: ended, moveOutDate: '2026-11-12' }))
      .toEqual({ lastBillingDay: '2026-11-12', basis: 'move_out' })
    expect(derivedBillingEnd({ contract: { ...terminated, termination_reason: 'move_out' }, supply: ended }))
      .toEqual({ lastBillingDay: '2026-11-10', basis: 'supply_end' })
    expect(earliestMoveOutDay({ period: { ...ended, metadata: { planned_end_reason: 'move_out' } } })).toBe('2026-11-10')
  })

  it('a market end before the civil end bills to the market end', () => {
    expect(derivedBillingEnd({ contract: terminated, supply: { ...ended, market_end_at: '2026-11-08T23:00:00.000Z' } }))
      .toEqual({ lastBillingDay: '2026-11-08', basis: 'market_end' })
  })

  it('billingEndText', () => {
    expect(billingEndText({ lastBillingDay: '2026-11-13', basis: 'notice_period_end' }))
      .toBe('Faktureras till och med 2026-11-13 (uppsägningstidens slut)')
    expect(billingEndText({ lastBillingDay: null, basis: null })).toBeNull()
  })
})

describe('contract coverage of an extended tillsvidare segment', () => {
  it('ended_at (civil-end stamp) does not bound a tillsvidare supply-end contract; fixed term still bounded', () => {
    const contract = { ...terminated, actual_start_date: '2026-01-01' }
    expect(contractCoversSegment(contract, '2026-10-31T23:00:00.000Z', '2026-11-15T23:00:00.000Z')).toBe(true)
    expect(contractCoversSegment({ ...contract, ends_at: '2026-11-10' }, '2026-10-31T23:00:00.000Z', '2026-11-15T23:00:00.000Z')).toBe(false)
    expect(contractCoversSegment({ ...contract, termination_reason: 'other' }, '2026-10-31T23:00:00.000Z', '2026-11-15T23:00:00.000Z')).toBe(false)
  })
})

describe('ContractBillingEndLine', () => {
  it('shows the derived billing end with its basis', () => {
    const html = renderToStaticMarkup(createElement(ContractBillingEndLine, { end: { lastBillingDay: '2026-11-13', basis: 'notice_period_end' }, openEnded: true }))
    expect(html).toContain('Faktureras till och med <strong>2026-11-13</strong> (uppsägningstidens slut)')
    expect(html).not.toContain('–')
  })

  it('a tillsvidare contract without an end says how it is billed, never "unknown" or a dash', () => {
    const html = renderToStaticMarkup(createElement(ContractBillingEndLine, { end: { lastBillingDay: null, basis: null }, openEnded: true }))
    expect(html).toContain(OPEN_ENDED_BILLING_TEXT)
    expect(renderToStaticMarkup(createElement(ContractBillingEndLine, { end: null }))).toBe('')
  })
})

describe('loadContractBillingEnds (two companies)', () => {
  beforeEach(() => {
    scopes.length = 0
    for (const key of Object.keys(tables)) delete tables[key]
  })

  it('reads every source within the company and each contract\'s own customer', async () => {
    const { loadContractBillingEnds } = await import('@/lib/billing/contractBillingEndView')
    tables.customer_supply_periods = [
      { ...ended, company_id: 'A', id: 'pA', contract_id: 'kA', customer_id: 'cA', site_id: 'sA', start_date: '2026-01-01' },
      { ...ended, company_id: 'B', id: 'pB', contract_id: 'kB', customer_id: 'cB', site_id: 'sB', start_date: '2026-01-01' },
    ]
    tables.customer_sites = [{ company_id: 'A', id: 'sA', move_out_date: null }, { company_id: 'B', id: 'sB', move_out_date: null },
      // Same site id in another company must not cap company A.
      { company_id: 'B', id: 'sA', move_out_date: '2026-11-11' }]
    tables.customers = [{ company_id: 'A', id: 'cA', moved_out_at: null }, { company_id: 'B', id: 'cB', moved_out_at: null }]
    tables.customer_contract_events = [
      { company_id: 'B', id: 'e1', customer_contract_id: 'kB', customer_id: 'cB', event_type: 'termination_notice_received',
        happened_at: '2026-10-13T08:00:00Z', created_at: '2026-10-13T08:00:00Z' },
      { company_id: 'B', id: 'e2', customer_contract_id: 'kA', customer_id: 'cA', event_type: 'termination_notice_received',
        happened_at: '2026-10-11T08:00:00Z', created_at: '2026-10-11T08:00:00Z' },
    ]
    const a = await loadContractBillingEnds('A', [{ ...terminated, id: 'kA', customer_id: 'cA', company_id: 'A' }])
    const b = await loadContractBillingEnds('B', [{ ...terminated, id: 'kB', customer_id: 'cB', company_id: 'B' },
      // A contract row of another company passed by mistake is ignored.
      { ...terminated, id: 'kA', customer_id: 'cA', company_id: 'A' }])
    expect(a.get('kA')).toEqual({ lastBillingDay: '2026-11-15', basis: 'market_end' })
    expect(b.get('kB')).toEqual({ lastBillingDay: '2026-11-13', basis: 'notice_period_end' })
    expect(b.has('kA')).toBe(false)
    expect(new Set(scopes.filter(([, company]) => company === 'A').map(([table]) => table)))
      .toEqual(new Set(['customer_supply_periods', 'customer_sites', 'customers', 'customer_contract_events']))
  })
})
