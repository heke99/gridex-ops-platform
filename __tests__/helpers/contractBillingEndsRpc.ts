// Test stand-in for public.gridex_read_contract_billing_ends_v1 (20261219411000). It mirrors
// gridex_billing_source.contract_last_billing_day_v1 on fixture rows; the SQL itself is proven
// in __tests__/supply-end-billing-end-sql.test.ts. Receipts live in tables.notice_receipts
// ({ company_id, customer_id, contract_id, recorded_order, planned_contract_end_on }).
type Row = Record<string, unknown>

function stockholmDay(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(value))
}

export function contractLastBillingDay(contract: Row, receipts: Row[]): string | null {
  const fixed = (contract.ends_at ?? contract.end_date) as string | null | undefined
  if (fixed) {
    if (contract.status === 'terminated' && contract.termination_reason === 'supply_end') return fixed.slice(0, 10)
    return [fixed.slice(0, 10), stockholmDay(contract.ended_at)].filter((d): d is string => Boolean(d)).sort()[0]
  }
  const latest = receipts
    .filter(r => r.company_id === contract.company_id && r.customer_id === contract.customer_id && r.contract_id === contract.id)
    .sort((a, b) => Number(a.recorded_order) - Number(b.recorded_order)).at(-1)
  if (!latest) return 'infinity'
  return (latest.planned_contract_end_on as string | null) ?? null
}

export function contractBillingEndsRpc(tables: Record<string, Row[]>, args: Row) {
  const ids = args.p_contract_ids as string[]
  if (!args.p_company_id || ids.length < 1 || ids.length > 100) return []
  return (tables.customer_contracts ?? [])
    .filter(c => c.company_id === args.p_company_id && ids.includes(String(c.id)))
    .map(c => ({
      contract_id: c.id, customer_id: c.customer_id,
      contract_last_day: contractLastBillingDay(c, tables.notice_receipts ?? []),
      billing_last_day: (c.billing_last_day as string | undefined) ?? null,
      billing_end_basis: (c.billing_end_basis as string | undefined) ?? null,
    }))
}
