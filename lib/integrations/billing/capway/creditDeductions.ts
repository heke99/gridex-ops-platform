import { tenantDb } from '@/lib/supabase/tenantDb'

// FK-02 (owner decision B1d 2026-12-19): a credit note on a Capway invoice is deducted on the
// customer's next Capway invoice. QB6-5 (2026-12-19): rows are deducted until 0 kr is left to pay; the
// last row may be used partly and its rest carries to the next invoice. The database decides what
// applies (gridex_capway_credit_deductions_v2); the v3 reservation re-derives it and allocates it once.

export type CapwayCreditDeductionRow = {
  rowReference: string
  vatRate: number
  amountExVat: string
  vatAmount: string
}

export type CapwayCreditDeduction = {
  creditNoteId: string
  creditNumber: string
  originalInvoiceId: string
  originalInvoiceNumber: string
  /** The part of the note deducted on this invoice (negative). */
  amountIncVat: string
  rows: CapwayCreditDeductionRow[]
}

const MONEY = /^-?[0-9]{1,12}\.[0-9]{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function invalid(): never {
  throw new Error('Capway-export blockerad: kreditnotornas avdrag kunde inte läsas.')
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid()
}

function money(value: unknown, negative: 'negative' | 'nonPositive'): string {
  if (typeof value !== 'string' || !MONEY.test(value)) invalid()
  const amount = Number(value)
  if (negative === 'negative' ? !(amount < 0) : amount > 0) invalid()
  return value
}

/** Strict reader for the RPC result: every note has rows whose sums are the note's amount. */
export function parseCapwayCreditDeductions(value: unknown): CapwayCreditDeduction[] {
  if (!Array.isArray(value)) invalid()
  const seen = new Set<string>()
  return value.map(entry => {
    const note = record(entry)
    const creditNumber = typeof note.creditNumber === 'string' && /^KR-[0-9]{6,}$/.test(note.creditNumber) ? note.creditNumber : invalid()
    const creditNoteId = typeof note.creditNoteId === 'string' && UUID.test(note.creditNoteId) ? note.creditNoteId : invalid()
    const originalInvoiceId = typeof note.originalInvoiceId === 'string' && UUID.test(note.originalInvoiceId) ? note.originalInvoiceId : invalid()
    const originalInvoiceNumber = typeof note.originalInvoiceNumber === 'string' && note.originalInvoiceNumber.trim()
      ? note.originalInvoiceNumber.trim() : invalid()
    const amountIncVat = money(note.amountIncVat, 'negative')
    if (seen.has(creditNoteId) || !Array.isArray(note.rows) || note.rows.length === 0) invalid()
    seen.add(creditNoteId)
    let totalOre = 0
    const rows = note.rows.map(raw => {
      const row = record(raw)
      const vatRate = typeof row.vatRate === 'string' ? Number(row.vatRate) : NaN
      if (typeof row.rowReference !== 'string' || !row.rowReference.startsWith(creditNumber + '-') ||
          !Number.isFinite(vatRate) || vatRate < 0 || vatRate > 1) invalid()
      const amountExVat = money(row.amountExVat, 'nonPositive')
      const vatAmount = money(row.vatAmount, 'nonPositive')
      totalOre += Math.round(Number(amountExVat) * 100) + Math.round(Number(vatAmount) * 100)
      return { rowReference: row.rowReference, vatRate, amountExVat, vatAmount }
    })
    if (totalOre !== Math.round(Number(amountIncVat) * 100)) invalid()
    return { creditNoteId, creditNumber, originalInvoiceId, originalInvoiceNumber, amountIncVat, rows }
  })
}

export async function loadCapwayCreditDeductions(companyId: string, invoiceId: string): Promise<CapwayCreditDeduction[]> {
  // The function is company-scoped by its arguments and only callable by the service role.
  const { data, error } = await tenantDb(companyId).unscoped()
    .rpc('gridex_capway_credit_deductions_v2', { p_company: companyId, p_invoice: invoiceId })
  if (error) throw new Error('Capway-export blockerad: kreditnotornas avdrag kunde inte läsas.')
  return parseCapwayCreditDeductions(data)
}
