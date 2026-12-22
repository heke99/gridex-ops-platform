import { after } from 'next/server'

/**
 * FK-06: the copies of the invoices that the command issues are saved right after its response, with the company's details
 * as they are then. Call it before the command: the work then also runs when a batch stops halfway. Making the copy never
 * delays, fails or changes the issue; what could not be saved is taken by the daily job (saveMissingInvoiceCopies).
 */
export function saveInvoiceCopiesAfterIssue(companyId: string): void {
  try {
    after(async () => {
      try {
        const { saveMissingInvoiceCopies } = await import('@/lib/customer-portal/invoicePdfCopyResponse')
        const { failed } = await saveMissingInvoiceCopies(companyId, new Date())
        if (failed) console.warn('[invoice-copy] left to the daily job', { companyId, failed })
      } catch (error) {
        console.warn('[invoice-copy] left to the daily job', { companyId, error: error instanceof Error ? error.message : 'unknown' })
      }
    })
  } catch {
    // Not inside a request: the daily job saves the copy.
  }
}
