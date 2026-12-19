// finding: FK-03 (K2, N7)
import { describe, expect, it } from 'vitest'
import { assertInvoiceLinesReconcile, InvoiceLinesNotReconciledError } from '@/lib/billing/singleInvoiceLines'

const lines = [
  { amount_ex_vat: 337.5, vat_amount: 84.38, amount_inc_vat: 421.88, vat_rate: 0.25 },
  { amount_ex_vat: '75.00', vat_amount: '18.75', amount_inc_vat: '93.75', vat_rate: '0.25' },
  { amount_ex_vat: -10, vat_amount: 0, amount_inc_vat: -10, vat_rate: 0 },
]

describe('FK-03 kontroll före utskick: raderna går att spara på fakturan', () => {
  it('godtar rader i hela ören där momsen per momssats räknas en gång och summorna är fakturans', () => {
    expect(() => assertInvoiceLinesReconcile({ lines, amountExVat: 402.5, vatAmount: 103.13, amountIncVat: 505.63 })).not.toThrow()
  })

  it('nekar när totalen avviker med ett öre', () => {
    expect(() => assertInvoiceLinesReconcile({ lines, amountExVat: 402.5, vatAmount: 103.13, amountIncVat: 505.64 }))
      .toThrow(InvoiceLinesNotReconciledError)
  })

  it('nekar moms som inte är momssatsens nettosumma gånger satsen', () => {
    const shifted = [{ ...lines[0], vat_amount: 84.37, amount_inc_vat: 421.87 }, lines[1], lines[2]]
    expect(() => assertInvoiceLinesReconcile({ lines: shifted, amountExVat: 402.5, vatAmount: 103.12, amountIncVat: 505.62 }))
      .toThrow(/summerar inte exakt/)
  })

  it('nekar bråkdelar av öre, saknad momssats, brutto som inte är netto plus moms och tom rad-lista', () => {
    const base = { amountExVat: 1, vatAmount: 0.25, amountIncVat: 1.25 }
    for (const bad of [
      [{ amount_ex_vat: 1.001, vat_amount: 0.25, amount_inc_vat: 1.251, vat_rate: 0.25 }],
      [{ amount_ex_vat: 1, vat_amount: 0.25, amount_inc_vat: 1.25, vat_rate: null }],
      [{ amount_ex_vat: 1, vat_amount: 0.25, amount_inc_vat: 1.26, vat_rate: 0.25 }],
      [],
    ]) {
      expect(() => assertInvoiceLinesReconcile({ ...base, lines: bad })).toThrow(InvoiceLinesNotReconciledError)
    }
  })
})
