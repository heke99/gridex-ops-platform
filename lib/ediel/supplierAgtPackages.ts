import { EDIEL_SYSTEM_TEST_PACKAGES } from '@/lib/ediel/systemTestPackages'
import { getEdielSystemTestSettings } from '@/lib/ediel/systemTestSettings'

/** A supplier UTILTS run needs the settings of its own package. */
export const SUPPLIER_AGT_UTILTS_PACKAGES = EDIEL_SYSTEM_TEST_PACKAGES
  .map((item) => item.value)
  .filter((value) => value.startsWith('agt_ddq_utilts_'))

export function supplierAgtSettingsFor(companyId: string | null | undefined, messageFamily: 'PRODAT' | 'UTILTS', setupPackage: string) {
  return getEdielSystemTestSettings({ companyId, testSuite: 'AGT', actorRole: 'supplier', messageFamily, setupPackage, environmentType: 'agt_test' })
}
