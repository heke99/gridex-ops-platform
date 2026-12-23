// Synthetic locked legal versions (gridex_legal_bundle_v5) for two companies, with real checksums.
import { createHash } from 'node:crypto'

export type FixtureRow = Record<string, unknown>
export const termSha = (title: string, body: string) => createHash('sha256').update(`${title}\n${body}`, 'utf8').digest('hex')

const TEXTS = (label: string): Array<[string, string, string]> => [
  ['terms', `Allmänna villkor ${label}`, `1. Avtalet\nVillkorstext ${label} rad ett.\n\n2. Betalning\nFakturan betalas inom trettio dagar ${label}.`],
  ['privacy_policy', 'Personuppgifter', `Så behandlar vi dina uppgifter ${label}.`],
  ['power_of_attorney', 'Fullmakt', `Fullmaktstext ${label}.`],
  ['withdrawal_right', 'Information om ångerrätt', `Du kan ångra avtalet inom fjorton dagar ${label}.`],
  ['withdrawal_form', 'Ångerblankett', `Fyll i och skicka in blanketten ${label}.`],
]

export function legalVersion(bundleId: string, companyId: string, label: string) {
  const documents: FixtureRow[] = TEXTS(label).map(([module_key, title, rendered_body], index) => ({
    id: `${bundleId}-${module_key}`, legal_bundle_version_id: bundleId, module_key, title, rendered_body, unresolved_variables: [],
    sort_order: (index + 1) * 10, content_sha256: termSha(title, rendered_body), template_version: '3', legacy_legal_text_version_id: null,
  }))
  const bundle: FixtureRow = {
    id: bundleId, company_id: companyId, tenant_legal_profile_snapshot: { legal_name: `Elbolaget ${label} AB` },
    rendered_snapshot: { schema: 'gridex_legal_bundle_v5', required_modules: documents.map((row) => row.module_key) },
  }
  return { bundle, documents }
}

/** What the signing recorded about each text (customer_legal_acceptances and the signature snapshot). */
export const recordedVersions = (documents: FixtureRow[]) => documents.map((row) => ({
  legal_bundle_version_document_id: row.id, module_key: row.module_key, title: row.title, document_sha256: row.content_sha256, body_sha256: row.content_sha256,
}))
export const acceptances = (companyId: string, customerId: string, contractId: string, documents: FixtureRow[]) => documents.map((row) => ({
  id: `acc-${contractId}-${row.module_key}`, company_id: companyId, customer_id: customerId, contract_id: contractId,
  legal_bundle_version_document_id: row.id, legal_document_sha256: row.content_sha256,
}))
