// Lista över bolagets avtal med fakturaavgift, inför elmarknadslagen 12 kap. 28 § som gäller från den 1 januari 2027 (25.18).
// Bara läsning. Avtal och fakturor ändras inte. Anroparens egen behörighet och bolag gäller.
import type { SupabaseClient } from '@supabase/supabase-js'
import { pricingFacts } from '@/lib/customer-contracts/frozenPriceDisplay'

export const INVOICE_FEE_CONTRACT_LIMIT = 200
const STATUSES = ['pending_signature', 'signed', 'active']
const COLUMNS = 'id,customer_id,contract_name,status,starts_at,invoice_fee_sek'

export type InvoiceFeeContract = { id: string; customerId: string | null; name: string; status: string; startsAt: string | null; feeSek: number }
type Row = { id: string; customer_id: string | null; contract_name: string | null; status: string; starts_at: string | null; invoice_fee_sek: number | string | null; price_snapshot?: unknown }

const contract = (row: Row, feeSek: number): InvoiceFeeContract => ({
  id: row.id, customerId: row.customer_id, name: row.contract_name?.trim() || 'Avtal utan namn', status: row.status, startsAt: row.starts_at, feeSek,
})

export type InvoiceFeeOffer = { id: string; name: string; customerType: string; feeSek: number }

/** Aktiva avtalsmallar som en konsument inte kan teckna från den 1 januari 2027. */
export async function listConsumerOffersWithInvoiceFee(db: SupabaseClient, companyId: string): Promise<InvoiceFeeOffer[]> {
  const { data, error } = await db.from('contract_offers').select('id,name,customer_type,invoice_fee_sek')
    .eq('company_id', companyId).in('customer_type', ['private', 'both']).eq('energy_direction', 'consumption')
    .eq('is_active', true).gt('invoice_fee_sek', 0).is('archived_at', null).order('name', { ascending: true }).limit(INVOICE_FEE_CONTRACT_LIMIT)
  if (error) throw error
  return ((data ?? []) as Array<{ id: string; name: string; customer_type: string; invoice_fee_sek: number | string }>)
    .map(row => ({ id: row.id, name: row.name, customerType: row.customer_type, feeSek: Number(row.invoice_fee_sek) }))
}

/** `complete` är falskt när alla avtal inte ryms i läsningen. */
export async function listInvoiceFeeContracts(db: SupabaseClient, companyId: string): Promise<{ contracts: InvoiceFeeContract[]; complete: boolean }> {
  const base = (columns: string, limit: number) => db.from('customer_contracts').select(columns, { count: 'exact' })
    .eq('company_id', companyId).in('status', STATUSES).order('id', { ascending: true }).limit(limit)
  const [charged, unstated] = await Promise.all([
    base(COLUMNS, INVOICE_FEE_CONTRACT_LIMIT).gt('invoice_fee_sek', 0),
    // Äldre avtal kan ha avgiften bara i det sparade priset.
    base(`${COLUMNS},price_snapshot`, INVOICE_FEE_CONTRACT_LIMIT).is('invoice_fee_sek', null),
  ])
  if (charged.error) throw charged.error
  if (unstated.error) throw unstated.error
  const chargedRows = (charged.data ?? []) as unknown as Row[]
  const unstatedRows = (unstated.data ?? []) as unknown as Row[]
  const older = unstatedRows.flatMap(row => {
    const snapshot = row.price_snapshot
    const fee = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? pricingFacts(snapshot as Record<string, unknown>).invoiceFeeSek : null
    return fee !== null && fee > 0 ? [contract(row, fee)] : []
  })
  return {
    contracts: [...chargedRows.map(row => contract(row, Number(row.invoice_fee_sek))), ...older],
    complete: (charged.count ?? 0) <= chargedRows.length && (unstated.count ?? 0) <= unstatedRows.length,
  }
}
