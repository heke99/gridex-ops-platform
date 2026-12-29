import type { InvoiceProviderCatalogEntry, TenantInvoiceProviderSelection } from './registry'

// Only for the initial form controls. Dispatch and monthly preparation always
// use the persisted selection and cannot inherit an unsaved preference.
export function providerFormDefault(
  selection: TenantInvoiceProviderSelection | null, catalog: readonly InvoiceProviderCatalogEntry[],
) {
  const saved = selection?.invoice_export_target_system
  if (saved !== null || selection?.invoice_export_enabled !== false) {
    return { value: saved && catalog.some(item => item.provider === saved) ? saved : '', notice: null }
  }
  if (!catalog.some(item => item.provider === 'capway_aptic' && item.selectable === true)) {
    return { value: '', notice: null }
  }
  return {
    value: 'capway_aptic',
    notice: 'Capway är förvalt. Valet sparas först när du klickar på Spara leverantör. Utskick kräver ett separat beslut.',
  }
}
