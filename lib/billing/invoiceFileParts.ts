import type { InvoiceFileIntentScope } from './invoiceFileExport'

const limit = 1000

/** Regular invoices first, then whole group invoices. Validate the union before splitting. */
export function invoiceFileParts(scope: InvoiceFileIntentScope): InvoiceFileIntentScope[] {
  const ordinary = [...scope.selection]
  const groups = [...(scope.groups ?? [])]
  const ids = [...ordinary.map(row => row.itemId), ...groups.map(row => row.invoiceId)]
  if (new Set(ids.map(id => id.toLowerCase())).size !== ids.length) {
    throw new Error('invoice_file_selection_changed')
  }
  const compare = (a: string, b: string) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0
  ordinary.sort((a, b) => compare(a.itemId, b.itemId))
  groups.sort((a, b) => compare(a.invoiceId, b.invoiceId))
  const parts: InvoiceFileIntentScope[] = []
  // Keep the disabled empty state for a successful preview without candidates.
  for (let offset = 0; offset < Math.max(ids.length, 1); offset += limit) {
    const selection = ordinary.slice(offset, offset + limit)
    const start = Math.max(0, offset - ordinary.length)
    const batch = groups.slice(start, start + limit - selection.length)
    parts.push({ provider: scope.provider, environment: scope.environment, selection, ...(batch.length && { groups: batch }) })
  }
  return parts
}
