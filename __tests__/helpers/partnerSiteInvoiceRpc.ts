type Row = Record<string, unknown>

function instant(value: string) {
  const fraction = value.match(/\.(\d+)(?=Z|[+-])/)?.[1] ?? ''
  return BigInt(Date.parse(value)) * BigInt(1000) + BigInt(fraction.slice(3, 6).padEnd(3, '0'))
}

function compareInstants(left: string | null, right: string | null) {
  if (left === null) return right === null ? 0 : 1
  if (right === null) return -1
  const delta = instant(right) - instant(left)
  return delta < 0 ? -1 : delta > 0 ? 1 : 0
}

/** Synthetic transport fixture. The installed SQL has a separate PostgreSQL comparison. */
export function simulatePartnerSiteInvoicePage(args: Row, contracts: Row[], invoices: Row[]) {
  const visible = new Set(['issued', 'sent', 'paid', 'overdue', 'cancelled', 'credited'])
  const contractIds = new Set(contracts.filter((row) =>
    row.company_id === args.p_company_id &&
    row.customer_id === args.p_customer_id &&
    row.customer_site_id === args.p_site_id).map((row) => row.id))
  const from = typeof args.p_from_issued_at === 'string' ? instant(args.p_from_issued_at) : null
  const until = typeof args.p_until_issued_at === 'string' ? instant(args.p_until_issued_at) : null
  const pivot = typeof args.p_after_issued_at === 'string' ? args.p_after_issued_at : null
  return invoices.filter((row) => {
    if (row.company_id !== args.p_company_id ||
        row.customer_id !== args.p_customer_id ||
        !visible.has(String(row.status)) ||
        !contractIds.has(row.customer_contract_id ?? row.contract_id)) return false
    const issuedAt = row.issued_at as string | null
    if (from !== null && (issuedAt === null || instant(issuedAt) < from)) return false
    if (until !== null && (issuedAt === null || instant(issuedAt) >= until)) return false
    if (typeof args.p_after_id !== 'string') return true
    const order = compareInstants(issuedAt, pivot)
    return order > 0 || (order === 0 && String(row.id) < args.p_after_id)
  }).sort((left, right) =>
    compareInstants(left.issued_at as string | null, right.issued_at as string | null) ||
    String(right.id).localeCompare(String(left.id)),
  ).slice(0, 101).map((row) => ({
    id: row.id,
    invoice_reference: row.invoice_reference,
    invoice_number: row.invoice_number,
    amount_inc_vat: row.amount_inc_vat,
    currency: row.currency,
    due_date: row.due_date,
    issued_at: row.issued_at,
    status: row.status,
  }))
}
