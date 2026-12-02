import { vi } from 'vitest'

// GDPR art. 18 (docs/gdpr/erasure-flow.md): billing tests that do not exercise
// restrictions stub the restriction checks of 20261203020070 as "nothing held"
// and "handoff allowed". The real behaviour is proven in the gdpr-invoice-export-* tests.
export async function noInvoiceExportRestrictions() {
  const actual = await vi.importActual<typeof import('@/lib/gdpr/invoiceExportRestriction')>('@/lib/gdpr/invoiceExportRestriction')
  return {
    ...actual,
    holdRestrictedInvoiceExports: async () => ({ heldItemIds: [], heldGroupInvoiceIds: [], restrictedTransferredItemIds: [] }),
    readActiveInvoiceExportHolds: async () => ({ heldItemIds: [], heldGroupInvoiceIds: [] }),
    beginInvoiceFileTransfer: async (input: { fileId: string }) => ({ status: 'allowed' as const, fileId: input.fileId }),
    listInvoiceExportRestrictionHolds: async () => [],
  }
}
