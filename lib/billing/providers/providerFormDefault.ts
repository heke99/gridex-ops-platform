import type { InvoiceProviderCatalogEntry, TenantInvoiceProviderSelection } from './registry'

// Only for the initial form controls. Dispatch and monthly preparation always
// use the persisted selection and cannot inherit an unsaved preference.
export function providerFormDefault(
  companyId: string | null, selection: TenantInvoiceProviderSelection | null, catalog: readonly InvoiceProviderCatalogEntry[],
) {
  const saved = selection?.invoice_export_target_system
  if (saved !== null || selection?.invoice_export_enabled !== false) {
    return { value: saved && catalog.some(item => item.provider === saved) ? saved : '', notice: null }
  }
  // Server-only binding. Never infer the tenant from a display name or a shared Ediel address.
  const ownerId = process.env.GRIDEX_EL_AB_COMPANY_ID?.trim().toLowerCase()
  if (!ownerId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ownerId)
      || companyId?.toLowerCase() !== ownerId) return { value: '', notice: null }
  if (!catalog.some(item => item.provider === 'capway_aptic' && item.selectable === true)) {
    return { value: '', notice: null }
  }
  return {
    value: 'capway_aptic',
    notice: 'Capway är förvalt. Valet sparas först när du klickar på Spara leverantör. Utskick kräver ett separat beslut.',
  }
}
