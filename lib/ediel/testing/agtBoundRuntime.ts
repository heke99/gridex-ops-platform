import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { supplierAgtSettingsFor, SUPPLIER_AGT_UTILTS_PACKAGES } from '@/lib/ediel/supplierAgtPackages'
import { getEdielAgtSupplierRuntime, type EdielAgtSupplierRuntime } from '@/lib/ediel/testing/agtRuntime'

/**
 * The supplier runtime finds its routes by name. The database binds a run to the route in the active settings.
 * If the two differ, the check has looked at the wrong route and must not say that everything is ready.
 */
export async function getBoundEdielAgtSupplierRuntime(companyId?: string | null): Promise<EdielAgtSupplierRuntime> {
  const runtime = await getEdielAgtSupplierRuntime(companyId)
  // Each set of settings can read two counterparties at once.
  const utiltsSettings = await mapWithConcurrency(SUPPLIER_AGT_UTILTS_PACKAGES, 3,
    setupPackage => supplierAgtSettingsFor(companyId, 'UTILTS', setupPackage))
  const issues = [...runtime.issues]
  const differs = (chosen: string | null | undefined, checked: string | null | undefined) => !!chosen && chosen !== checked
  const mismatch = (code: string, label: string) => issues.push({
    severity: 'error', code, title: `Fel sändningsväg kontrollerad för ${label}`,
    description: 'Testinställningen använder en annan sändningsväg än den som kontrolleras här. Spara testinställningarna igen.',
  })
  if (differs(runtime.systemTestSettings?.routeProfileId, runtime.prodat.profile?.id)) mismatch('agt_prodat_settings_route_mismatch', 'avtal och byten')
  if (utiltsSettings.some((settings) => differs(settings?.routeProfileId, runtime.utilts.profile?.id))) mismatch('agt_utilts_settings_route_mismatch', 'mätvärden')
  if (companyId && utiltsSettings.some((settings) => !settings)) {
    // The other cases can still run. The database refuses UTILTS runs until the settings exist.
    issues.push({
      severity: 'warning', code: 'agt_utilts_settings_missing', title: 'Testinställning för mätvärdesfallen saknas',
      description: 'Spara testinställningarna igen. Mätvärdesfallen kan inte starta förrän de har egna inställningar.',
    })
  }
  return { ...runtime, issues, isReady: !issues.some((issue) => issue.severity === 'error') }
}
