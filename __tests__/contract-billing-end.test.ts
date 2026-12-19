// finding: ägarbeslut 2026-12-19 — tillsvidareavtal faktureras enligt uppsägningstid eller bekräftelse på upphört
// The application reads the database's own contract caps and billing ends (gridex_read_contract_billing_ends_v1) and
// interprets them in lib/billing/contractBillingEnd: the engine, the gate, the staff card and the portal never derive a
// different end. Coverage of an extended segment, the billing-end line (render) and the view loader (two companies).
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  billingEndText, contractBillingEnd, derivedBillingEndFromStored, earliestMoveOutDay,
} from '@/lib/billing/contractBillingEnd'
import { contractCoversSegment } from '@/lib/billing/underlayContractCoverage'
import ContractBillingEndLine, { OPEN_ENDED_BILLING_TEXT } from '@/components/billing/ContractBillingEndLine'

type Row = Record<string, unknown>
const calls: Row[] = []
const rows = vi.hoisted(() => ({ list: [] as Record<string, unknown>[] }))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn !== 'gridex_read_contract_billing_ends_v1') return { data: null, error: { message: fn } }
      calls.push(args)
      const ids = args.p_contract_ids as string[]
      return { data: rows.list.filter(row => row.company_id === args.p_company_id && ids.includes(String(row.contract_id)))
        .map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'company_id'))), error: null }
    },
  },
}))

const open = { id: 'k1', customer_id: 'c1', status: 'active', ends_at: null }
const terminated = { ...open, status: 'terminated', termination_reason: 'supply_end', ended_at: '2026-11-10T00:00:00.000Z' }

describe('contractBillingEnd interprets the stored contract_last_billing_day_v1', () => {
  it('tillsvidare: infinity = open (no cap), a date = notice-period end, null = no extension', () => {
    expect(contractBillingEnd(open, 'infinity')).toEqual({ kind: 'open' })
    expect(contractBillingEnd(terminated, '2026-11-13')).toEqual({ kind: 'date', date: '2026-11-13', basis: 'notice_period' })
    expect(contractBillingEnd(terminated, null)).toEqual({ kind: 'none' })
  })

  it('fixed term: the stored day (ends_at for a supply-end termination); malformed values fail closed', () => {
    expect(contractBillingEnd({ ...terminated, ends_at: '2026-11-20' }, '2026-11-20'))
      .toEqual({ kind: 'date', date: '2026-11-20', basis: 'fixed_term' })
    expect(contractBillingEnd({ ...terminated, ends_at: '2026-11-20' }, 'infinity')).toEqual({ kind: 'none' })
    expect(contractBillingEnd(terminated, '2026-13-40')).toEqual({ kind: 'none' })
    expect(contractBillingEnd(null, '2026-11-20')).toEqual({ kind: 'none' })
  })

  it('derivedBillingEndFromStored accepts only a real day with a known basis', () => {
    expect(derivedBillingEndFromStored('2026-11-13', 'notice_period_end')).toEqual({ lastBillingDay: '2026-11-13', basis: 'notice_period_end' })
    expect(derivedBillingEndFromStored('2026-11-13', 'whatever')).toEqual({ lastBillingDay: null, basis: null })
    expect(derivedBillingEndFromStored(null, null)).toEqual({ lastBillingDay: null, basis: null })
  })

  it('earliestMoveOutDay and billingEndText', () => {
    expect(earliestMoveOutDay({ period: { customer_id: 'c1', end_date: '2026-11-10', metadata: { planned_end_reason: 'move_out' } },
      site: { move_out_date: '2026-11-12' }, customer: { moved_out_at: '2026-11-09' } })).toBe('2026-11-09')
    expect(earliestMoveOutDay({ period: { customer_id: 'c1', end_date: '2026-11-10' },
      contract: { ...terminated, termination_reason: 'move_out' } })).toBe('2026-11-10')
    expect(billingEndText({ lastBillingDay: '2026-11-13', basis: 'notice_period_end' }))
      .toBe('Faktureras till och med 2026-11-13 (uppsägningstidens slut)')
    expect(billingEndText({ lastBillingDay: null, basis: null })).toBeNull()
  })
})

describe('contract coverage of an extended segment', () => {
  const segment = ['2026-10-31T23:00:00.000Z', '2026-11-15T23:00:00.000Z'] as const
  it('ended_at (the civil-end stamp) does not bound a supply-end termination; ends_at and other terminations still do', () => {
    const contract = { ...terminated, actual_start_date: '2026-01-01' }
    expect(contractCoversSegment(contract, ...segment)).toBe(true)
    expect(contractCoversSegment({ ...contract, ends_at: '2026-11-20' }, ...segment)).toBe(true)
    expect(contractCoversSegment({ ...contract, ends_at: '2026-11-10' }, ...segment)).toBe(false)
    expect(contractCoversSegment({ ...contract, termination_reason: 'other' }, ...segment)).toBe(false)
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
  beforeEach(() => { calls.length = 0 })

  it('requests only the company\'s own contracts and keeps rows of each contract\'s own customer', async () => {
    const { loadContractBillingEnds } = await import('@/lib/billing/contractBillingEndView')
    rows.list = [
      { company_id: 'A', contract_id: 'kA', customer_id: 'cA', contract_last_day: 'infinity', billing_last_day: '2026-11-15', billing_end_basis: 'market_end' },
      { company_id: 'B', contract_id: 'kB', customer_id: 'cB', contract_last_day: '2026-11-13', billing_last_day: '2026-11-13', billing_end_basis: 'notice_period_end' },
      { company_id: 'B', contract_id: 'kX', customer_id: 'other', contract_last_day: null, billing_last_day: '2026-11-01', billing_end_basis: 'supply_end' },
    ]
    const a = await loadContractBillingEnds('A', [{ id: 'kA', customer_id: 'cA', company_id: 'A' }])
    const b = await loadContractBillingEnds('B', [{ id: 'kB', customer_id: 'cB', company_id: 'B' },
      { id: 'kA', customer_id: 'cA', company_id: 'A' }, { id: 'kX', customer_id: 'cX', company_id: 'B' }])
    expect(a.get('kA')).toEqual({ lastBillingDay: '2026-11-15', basis: 'market_end' })
    expect(b.get('kB')).toEqual({ lastBillingDay: '2026-11-13', basis: 'notice_period_end' })
    expect(b.has('kA')).toBe(false)
    expect(b.has('kX')).toBe(false)
    expect(calls).toEqual([
      { p_company_id: 'A', p_contract_ids: ['kA'] },
      { p_company_id: 'B', p_contract_ids: ['kB', 'kX'] },
    ])
  })

  it('refuses a malformed or foreign row from the reader', async () => {
    const { loadContractBillingEnds } = await import('@/lib/billing/contractBillingEndView')
    rows.list = [{ company_id: 'A', contract_id: 'kA', customer_id: null }]
    await expect(loadContractBillingEnds('A', [{ id: 'kA', customer_id: 'cA' }])).rejects.toThrow('contract_billing_end_read_invalid')
  })
})
