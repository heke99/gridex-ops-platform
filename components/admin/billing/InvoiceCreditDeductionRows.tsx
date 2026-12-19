// QB6-4 / QB8 (owner decisions 2026-12-19): the staff invoice view's rows for credit notes deducted on the
// invoice, the amount to pay and (QB8-3) the most a credit note on this invoice may take back. Texts come
// from lib/billing/creditDisplay so staff and customer views agree.

import {
  AMOUNT_TO_PAY_LABEL,
  CREDIT_RELEASED_SUFFIX,
  creditDeductionLabel,
  creditableRemainingText,
  type DeductionNoteText,
} from '@/lib/billing/creditDisplay'
import { formatSek } from '@/lib/format/money'

export type InvoiceCreditDeductionView = {
  deducted: number
  amountToPay: number
  notes: DeductionNoteText[]
  /** Credited on this invoice so far, inc. VAT; null while credits cannot be read. */
  credited?: number | null
  maxCreditable?: number | null
}

/** Table rows for a six-column invoice table footer; nothing when no credit notes were deducted. */
export default function InvoiceCreditDeductionRows({ deduction }: { deduction: InvoiceCreditDeductionView | null }) {
  if (!deduction) return null
  return (
    <>
      {deduction.notes.map(note => (
        <tr key={`${note.creditNumber}-${note.released ? 'released' : 'active'}`} className="font-normal text-slate-700">
          <td className="px-5 py-2" colSpan={5}>{creditDeductionLabel(note)}{note.released ? CREDIT_RELEASED_SUFFIX : ''}</td>
          <td className="px-5 py-2 text-right tabular-nums">−{formatSek(note.amountIncVat)}</td>
        </tr>
      ))}
      <tr data-testid="invoice-amount-to-pay">
        <td className="px-5 py-4" colSpan={5}>{AMOUNT_TO_PAY_LABEL} (avdragna kreditnotor {formatSek(deduction.deducted)})</td>
        <td className="px-5 py-4 text-right tabular-nums">{formatSek(deduction.amountToPay)}</td>
      </tr>
      {typeof deduction.maxCreditable === 'number' ? (
        <tr data-testid="invoice-max-creditable" className="font-normal text-slate-700">
          <td className="px-5 py-2" colSpan={6}>{creditableRemainingText(deduction.maxCreditable)}</td>
        </tr>
      ) : null}
    </>
  )
}
