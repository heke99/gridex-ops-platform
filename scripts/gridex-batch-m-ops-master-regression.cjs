#!/usr/bin/env node
const fs = require('fs')
const path = require('path')

const root = process.cwd()
// TypeScript sources are formatter-dependent (single vs double quotes); the
// static assertions below are structural, so quotes are normalized for
// .ts/.tsx haystacks to keep the checks meaningful across formatter runs.
function read(file) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  return /\.(ts|tsx)$/.test(file) ? source.replace(/"/g, "'") : source
}
function assertContains(file, needles) {
  const text = read(file)
  for (const needle of needles) {
    if (!text.includes(needle)) {
      throw new Error(`${file} saknar krav: ${needle}`)
    }
  }
}

assertContains('supabase/migrations/20260613090000_batch_m_ops_master_legal_readiness.sql', [
  'legal_text_versions',
  'customer_legal_acceptances',
  'powers_of_attorney',
  'fullmakt_snapshot',
  'customer_ops_master_readiness_v',
  'customer_ops_timeline_v',
  'tenant_website_readiness_v',
  'gridex_customer_legal_acceptances_immutable',
  'gridex_prevent_published_legal_text_mutation',
])

assertContains('lib/opsMaster/readiness.ts', [
  'evaluateCustomerOpsMasterReadiness',
  'canStartSupplierSwitch',
  'canRequestFacilityData',
  'canSendMail',
  'Villkor saknas',
  'Aktiv fullmakt saknas',
  // Tenant copy was simplified: the technical Ediel wording became 'Kontaktväg saknas'.
  'Kontaktväg saknas',
])

assertContains('app/admin/customers/[id]/page.tsx', [
  "export { CustomerAdminDetailPage as default } from './page.part-4'",
])

assertContains('app/admin/customers/[id]/page.part-4.tsx', [
  'export async function CustomerAdminDetailPage',
  'legal-readiness',
  '<CustomerLegalReadinessCard',
  'readiness={opsMasterReadiness}',
  'Juridik och godkännanden',
])

assertContains('components/admin/customers/CustomerLegalReadinessCard.tsx', [
  // The card now reports the two scoped powers separately. Neither
  // is a blanket statement that the customer is ready for an action.
  "title='Fullmakt för leverantörsbyte'",
  'ok={switchUsable}',
  'sameCustomer(switchPoa)',
  "title='Fullmakt för anläggningsuppgifter'",
  'ok={facilityUsable}',
  'sameCustomer(facilityPoa)',
  "title='Juridiska godkännanden' ok={legalLooksAccepted}",
  'Kundhistorik ({timeline.length})',
])

assertContains('app/admin/companies/[id]/page.tsx', [
  'CompanyLegalMasterSection',
  'legal-master',
  'Skapa juridisk version',
  // Legal readiness copy was consolidated onto the canonical readiness banner.
  'Publiceringskontroll: blockerad',
])

// Follow the public exports to the split implementation, including
// rejection of a mismatched bundle and recording the customer's evidence.
assertContains('lib/website/publicContracts.ts', [
  'listPublicContractOffers', "from './publicContracts.part-3'",
])
assertContains('lib/website/publicContracts.part-2.ts', [
  'function listPublishedLegalVersions(', 'function hasExactCanonicalLegalVersions(',
])
assertContains('lib/website/publicContracts.part-3.ts', [
  'function listPublicContractOffers(',
  'if (!hasExactCanonicalLegalVersions(legalVersions))',
  "reject(offer, 'PUBLICATION_LEGAL_BUNDLE_INCONSISTENT')",
  'legal_versions: legalVersions',
])

assertContains('lib/website/customerApplications.ts', [
  'processWebsiteCustomerApplication', "from './customerApplicationProcess'",
])
assertContains('lib/website/customerApplicationProcess.ts', [
  'assertWebsiteLegalAcceptances({', 'persistCustomerLegalAcceptances({',
])
assertContains('lib/website/customerApplicationLegal.ts', [
  "stage: 'legal_acceptance'",
  'function assertWebsiteLegalAcceptances(',
  'function persistCustomerLegalAcceptances(',
  "code: 'offer_legal_versions_missing'",
  "code: 'legal_acceptance_missing'",
  'customer_legal_acceptances',
])

console.log('Batch M OPS master regression: OK')
