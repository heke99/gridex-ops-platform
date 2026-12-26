// Lista över bolagets avtal och mallar med fakturaavgift, elmarknadslagen 12 kap. 28 § (25.18). Avgiften finns i avtalet men tas inte ut.
// Bara läsning. Avtal och fakturor ändras inte. Anroparens egen behörighet och bolag gäller.
import type { SupabaseClient } from '@supabase/supabase-js'
import { pricingFacts } from '@/lib/customer-contracts/frozenPriceDisplay'
import { invoiceFeeAmount, offerInvoiceFee } from '@/lib/customer-contracts/invoiceFeeRule'

export const INVOICE_FEE_CONTRACT_LIMIT = 200
const STATUSES = ['pending_signature', 'signed', 'active']
const COLUMNS = 'id,customer_id,contract_name,status,starts_at,invoice_fee_sek,energy_direction'

export type InvoiceFeeContract = { id: string; customerId: string | null; name: string; status: string; startsAt: string | null; feeSek: number }
type Row = { id: string; customer_id: string | null; contract_name: string | null; status: string; starts_at: string | null; invoice_fee_sek: number | string | null; energy_direction?: string | null; price_snapshot?: unknown; optional_fee_lines?: unknown; price_plan_version_id?: string | null }

const contract = (row: Row, feeSek: number): InvoiceFeeContract => ({
  id: row.id, customerId: row.customer_id, name: row.contract_name?.trim() || 'Avtal utan namn', status: row.status, startsAt: row.starts_at, feeSek,
})
const snapshotFee = (value: unknown): number => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 0
  const snapshot = value as Record<string, unknown>
  return Math.max(pricingFacts(snapshot).invoiceFeeSek ?? 0, invoiceFeeAmount(frozenRows(snapshot)))
}
const frozenRows = (snapshot: Record<string, unknown>): Array<Record<string, unknown>> => {
  const rows = snapshot.price_components_snapshot ?? snapshot.price_components
  return Array.isArray(rows) ? rows.filter(row => row && typeof row === 'object' && !Array.isArray(row)) : []
}
type PaperAddition = { price_plan_version_id: string; component_reference: string; conditions: unknown }
/** Frysta rader utan villkor får dem från mallens tillägg som bara gäller papper. */
const paperFee = (value: unknown, additions: PaperAddition[]): number => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 0
  return invoiceFeeAmount(frozenRows(value as Record<string, unknown>).map(row => {
    const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata as Record<string, unknown> : {}
    const reference = row.component_reference ?? row.componentReference ?? metadata.component_reference
    const addition = row.conditions || metadata.conditions ? null : additions.find(item => item.component_reference === reference)
    return addition ? { ...row, conditions: addition.conditions } : row
  }))
}

export type InvoiceFeeOffer = { id: string; name: string; customerType: string; feeSek: number }

/** Aktiva avtalsmallar för uttag som inte kan tecknas för att de har en avgift för fakturan. */
export async function listOffersWithInvoiceFee(db: SupabaseClient, companyId: string): Promise<InvoiceFeeOffer[]> {
  const { data, error } = await db.from('contract_offers').select('id,name,customer_type,energy_direction,invoice_fee_sek,optional_fee_lines,commercial_snapshot')
    .eq('company_id', companyId).eq('energy_direction', 'consumption')
    .eq('is_active', true).is('archived_at', null).order('invoice_fee_sek', { ascending: false, nullsFirst: false }).order('id', { ascending: true }).limit(INVOICE_FEE_CONTRACT_LIMIT)
  if (error) throw error
  return ((data ?? []) as Array<{ id: string; name: string; customer_type: string; energy_direction: string; invoice_fee_sek: number | string | null; optional_fee_lines: unknown; commercial_snapshot: unknown }>)
    .map(row => ({ row, feeSek: offerInvoiceFee(row) })).filter(({ feeSek }) => feeSek > 0)
    .map(({ row, feeSek }) => ({ id: row.id, name: row.name, customerType: row.customer_type, feeSek }))
}

/** `complete` är falskt när alla avtal inte ryms i läsningen. */
export async function listInvoiceFeeContracts(db: SupabaseClient, companyId: string): Promise<{ contracts: InvoiceFeeContract[]; complete: boolean }> {
  const base = (columns: string) => db.from('customer_contracts').select(columns, { count: 'exact' })
    .eq('company_id', companyId).in('status', STATUSES).order('id', { ascending: true }).limit(INVOICE_FEE_CONTRACT_LIMIT)
  // Mallens tillägg som bara gäller faktura på papper. Äldre avtal säger det inte själva.
  const additions = await db.from('price_components').select('price_plan_version_id,component_reference,conditions', { count: 'exact' }).eq('company_id', companyId)
    .gt('amount', 0).contains('conditions', { invoice_delivery_methods: ['paper'] }).order('id', { ascending: true }).limit(INVOICE_FEE_CONTRACT_LIMIT)
  if (additions.error) throw additions.error
  const paper = ((additions.data ?? []) as PaperAddition[]).filter(item => invoiceFeeAmount([{ amount: 1, conditions: item.conditions }]) > 0)
  const reads = await Promise.all([
    base(COLUMNS).gt('invoice_fee_sek', 0),
    // Äldre avtal kan ha avgiften bara i det sparade priset.
    base(`${COLUMNS},price_snapshot`).is('invoice_fee_sek', null),
    // En egen avgift för pappersfaktura ligger bland de övriga avgifterna.
    base(`${COLUMNS},optional_fee_lines`).neq('optional_fee_lines', '[]'),
    ...(paper.length ? [base(`${COLUMNS},price_snapshot,price_plan_version_id`).in('price_plan_version_id', [...new Set(paper.map(item => item.price_plan_version_id))])] : []),
  ])
  const contracts = new Map<string, InvoiceFeeContract>()
  let complete = (additions.count ?? 0) <= (additions.data ?? []).length
  for (const read of reads) {
    if (read.error) throw read.error
    const rows = (read.data ?? []) as unknown as Row[]
    complete &&= (read.count ?? 0) <= rows.length
    for (const row of rows) {
      const fee = Math.max(Number(row.invoice_fee_sek ?? 0), snapshotFee(row.price_snapshot), invoiceFeeAmount(row.optional_fee_lines),
        row.price_plan_version_id ? paperFee(row.price_snapshot, paper.filter(item => item.price_plan_version_id === row.price_plan_version_id)) : 0)
      if (fee > 0 && row.energy_direction !== 'production' && fee > (contracts.get(row.id)?.feeSek ?? 0)) contracts.set(row.id, contract(row, fee))
    }
  }
  return { contracts: [...contracts.values()], complete }
}
