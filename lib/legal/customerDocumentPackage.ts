import { createHash } from 'node:crypto'
import { publicReference } from '@/lib/integrations/publicReferences'
import {
  POA_ASSIGNMENT_HEADINGS, POA_INFORMATION_ONLY_EXCLUSION, POA_PURPOSE_INTRO, POA_PURPOSE_LABELS,
  poaAssignmentForScopes, poaPurposeKeysFromScopes, type PoaAssignment, type PoaPurposeKey,
} from '@/lib/customers/poaPurposes'

export const CUSTOMER_LEGAL_DOCUMENT_KINDS = [
  'agreement',
  'power_of_attorney',
  'withdrawal',
] as const

export type CustomerLegalDocumentKind =
  (typeof CUSTOMER_LEGAL_DOCUMENT_KINDS)[number]

export type CustomerLegalModuleVersion = {
  id: string
  module_key: string
  version: string
  title: string
  published_at: string | null
  content_sha256: string | null
  legal_bundle_version_id: string | null
  origin?: string | null
  url?: string | null
}

export type CustomerLegalDocument = {
  requirement_code: CustomerLegalDocumentKind
  document_type: CustomerLegalDocumentKind
  title: string
  description: string
  required: true
  acceptance_mode: 'accept' | 'acknowledge'
  document_reference: string
  document_version: string
  document_hash: string
  document_url: string | null
  legal_bundle_version_id: string
  module_keys: string[]
  source_document_ids: string[]
  primary_document_id: string | null
  sort_order: number
}

const WITHDRAWAL_MODULES = new Set([
  'withdrawal_right',
  'withdrawal_form',
])

const GROUP_METADATA: Record<
  CustomerLegalDocumentKind,
  {
    title: string
    description: string
    acceptanceMode: 'accept' | 'acknowledge'
    sortOrder: number
  }
> = {
  agreement: {
    title: 'Elhandelsavtal och fullständiga villkor',
    description:
      'Kundens elhandelsavtal, pris- och betalningsvillkor samt övriga tillämpliga avtalsvillkor i ett sammanhållet dokument.',
    acceptanceMode: 'accept',
    sortOrder: 10,
  },
  power_of_attorney: {
    title: 'Fullmakt',
    description:
      'Fullmakt för de uttryckligen angivna åtgärderna, bland annat leverantörsbyte och inhämtning av anläggningsuppgifter när dessa scopes har valts.',
    acceptanceMode: 'accept',
    sortOrder: 20,
  },
  withdrawal: {
    title: 'Information om ångerrätt och ångerblankett',
    description:
      'Information om konsumentens ångerrätt tillsammans med ångerblanketten.',
    acceptanceMode: 'acknowledge',
    sortOrder: 30,
  },
}

/**
 * AVT-093: what the package asks the customer to sign. A supplier switch
 * package carries the agreement, the fullmakt (switch and information) and the
 * withdrawal information. A pure information assignment (fullmakt only to get
 * information, no agreement and no switch) is a package of its own: only the
 * fullmakt, with a title and text that say it gives no right to switch.
 *
 * The assignment type is the shared one of poaPurposes (plan row 23v). A
 * move-out assignment has no package text of its own yet: it keeps the earlier
 * (default) package unchanged, so it is never described as information only.
 */
export type CustomerLegalAssignment = PoaAssignment

/** Information purposes, in the shared order and wording of poaPurposes. */
const INFORMATION_PURPOSES: readonly PoaPurposeKey[] = ['grid_owner_data', 'current_supplier_contract', 'metering_data']

// The purpose sentences, the title and the exclusion sentence all come from poaPurposes.
const INFORMATION_ONLY_TITLE = POA_ASSIGNMENT_HEADINGS.information_only
const INFORMATION_ONLY_EXCLUSION = POA_INFORMATION_ONLY_EXCLUSION

/**
 * The assignment the signed scopes describe, by the shared rule: a switch scope
 * makes it a switch package, a move-out scope a move-out; information purposes
 * alone (or no purpose) an information assignment.
 */
export function customerLegalAssignmentForScopes(scopes: readonly unknown[]): CustomerLegalAssignment {
  return poaAssignmentForScopes(scopes) ?? 'information_only'
}

/** The information purposes an information-only fullmakt names; all of them when no scope is given. */
function informationPurposeLabels(scopes: readonly unknown[] | undefined): string[] {
  const keys = scopes && scopes.length ? poaPurposeKeysFromScopes(scopes) : [...INFORMATION_PURPOSES]
  if (keys.includes('supplier_switch')) throw new Error('customer_legal_document_information_assignment_has_switch')
  if (keys.includes('move_out')) throw new Error('customer_legal_document_information_assignment_has_move_out')
  const labels = INFORMATION_PURPOSES.filter((key) => keys.includes(key)).map((key) => POA_PURPOSE_LABELS[key])
  if (!labels.length) throw new Error('customer_legal_document_information_assignment_purpose_missing')
  return labels
}

function informationOnlyDescription(scopes: readonly unknown[] | undefined): string {
  return `Fullmakt att hämta uppgifter för din räkning: ${informationPurposeLabels(scopes).join(' ')} ${INFORMATION_ONLY_EXCLUSION}`
}

export function isCustomerLegalDocumentKind(
  value: string,
): value is CustomerLegalDocumentKind {
  return (CUSTOMER_LEGAL_DOCUMENT_KINDS as readonly string[]).includes(value)
}

/**
 * Customer presentation grouping. The canonical module rows remain immutable
 * and continue to be the evidence source of truth; this function only decides
 * which of the three customer-facing documents presents each module.
 */
export function customerLegalDocumentKindForModule(
  moduleKey: string,
): CustomerLegalDocumentKind {
  const normalized = moduleKey.trim().toLowerCase()
  if (normalized === 'power_of_attorney') return 'power_of_attorney'
  if (WITHDRAWAL_MODULES.has(normalized)) return 'withdrawal'
  return 'agreement'
}

export type CustomerLegalAcceptanceCategory =
  | 'terms'
  | 'privacy_policy'
  | 'withdrawal'
  | 'power_of_attorney'
  | 'price_terms'

const WITHDRAWAL_ACCEPTANCE_MODULES = new Set([
  'withdrawal_right',
  'withdrawal_form',
  'distance_contract_information',
  'pre_contract_information',
])

const PRICE_ACCEPTANCE_MODULES = new Set([
  'price_terms',
  'variable_price_terms',
  'hourly_price_terms',
  'quarterly_price_terms',
  'fixed_price_terms',
  'mixed_price_terms',
  'portfolio_terms',
])

/**
 * Maps an immutable canonical module to the historical acceptance category
 * used by customer_legal_acceptances. This is deliberately separate from the
 * three customer-facing presentation documents: one grouped acceptance is
 * expanded back to every exact source module for audit and downstream proof.
 */
export function customerLegalAcceptanceCategoryForModule(
  moduleKey: string,
): CustomerLegalAcceptanceCategory {
  const normalized = moduleKey.trim().toLowerCase()
  if (normalized === 'power_of_attorney') return 'power_of_attorney'
  if (normalized === 'privacy_policy') return 'privacy_policy'
  if (WITHDRAWAL_ACCEPTANCE_MODULES.has(normalized)) return 'withdrawal'
  if (PRICE_ACCEPTANCE_MODULES.has(normalized)) return 'price_terms'
  return 'terms'
}

function requiredText(value: string | null | undefined, label: string): string {
  const normalized = value?.trim() ?? ''
  if (!normalized) throw new Error(`customer_legal_document_${label}_missing`)
  return normalized
}

function packageHash(input: {
  kind: CustomerLegalDocumentKind
  legalBundleVersionId: string
  modules: CustomerLegalModuleVersion[]
  assignment: CustomerLegalAssignment
}): string {
  const manifest = {
    schema: 'gridex_customer_legal_document_v1',
    document_type: input.kind,
    // A switch package keeps its earlier manifest (and hash) unchanged.
    ...(input.assignment === 'information_only' ? { assignment: 'information_only' } : {}),
    legal_bundle_version_id: input.legalBundleVersionId,
    modules: input.modules.map((module) => ({
      id: module.id,
      module_key: module.module_key,
      version: module.version,
      content_sha256: requiredText(
        module.content_sha256,
        `${module.module_key}_sha256`,
      ).toLowerCase(),
    })),
  }
  return createHash('sha256').update(JSON.stringify(manifest), 'utf8').digest('hex')
}

export function buildCustomerLegalDocuments(input: {
  companyId: string
  legalBundleVersionId: string
  modules: CustomerLegalModuleVersion[]
  urlForKind?: (kind: CustomerLegalDocumentKind) => string | null
  /** Default supplier_switch: the earlier package, unchanged. */
  assignment?: CustomerLegalAssignment
  /** Signed or offered scopes of the fullmakt; names the purposes of an information-only package. */
  scopes?: readonly unknown[]
}): CustomerLegalDocument[] {
  const companyId = requiredText(input.companyId, 'company_id')
  const assignment = input.assignment ?? 'supplier_switch'
  const legalBundleVersionId = requiredText(
    input.legalBundleVersionId,
    'bundle_version_id',
  )
  const groups = new Map<
    CustomerLegalDocumentKind,
    CustomerLegalModuleVersion[]
  >()

  for (const legalModule of input.modules) {
    if (
      requiredText(
        legalModule.legal_bundle_version_id,
        'module_bundle_version_id',
      ) !== legalBundleVersionId
    ) {
      throw new Error('customer_legal_document_bundle_mismatch')
    }
    const kind = customerLegalDocumentKindForModule(legalModule.module_key)
    const current = groups.get(kind) ?? []
    current.push(legalModule)
    groups.set(kind, current)
  }
  if (assignment === 'information_only') {
    // A pure information assignment is never mixed with an agreement or
    // withdrawal information: that would be a switch package.
    if (groups.has('agreement') || groups.has('withdrawal')) throw new Error('customer_legal_document_information_assignment_mixed')
    if (!groups.has('power_of_attorney')) throw new Error('customer_legal_document_information_assignment_poa_missing')
  }
  const referenceSuffix = assignment === 'information_only' ? 'information_only:v1' : 'v1'
  const informationDescription = assignment === 'information_only' ? informationOnlyDescription(input.scopes) : null

  return CUSTOMER_LEGAL_DOCUMENT_KINDS.flatMap((kind) => {
    const modules = [...(groups.get(kind) ?? [])].sort((left, right) =>
      left.module_key.localeCompare(right.module_key) || left.id.localeCompare(right.id),
    )
    if (modules.length === 0) return []
    const metadata = GROUP_METADATA[kind]
    const documentReference = publicReference(
      'legal_customer_document',
      companyId,
      `${legalBundleVersionId}:${kind}:${referenceSuffix}`,
    )
    const documentVersion = publicReference(
      'legal_customer_version',
      companyId,
      `${legalBundleVersionId}:${kind}:${referenceSuffix}`,
    )
    if (!documentReference || !documentVersion) {
      throw new Error('customer_legal_document_reference_invalid')
    }
    return [
      {
        requirement_code: kind,
        document_type: kind,
        title: informationDescription ? INFORMATION_ONLY_TITLE : metadata.title,
        description: informationDescription ?? metadata.description,
        required: true as const,
        acceptance_mode: metadata.acceptanceMode,
        document_reference: documentReference,
        document_version: documentVersion,
        document_hash: packageHash({
          kind,
          legalBundleVersionId,
          modules,
          assignment,
        }),
        document_url: input.urlForKind?.(kind) ?? null,
        legal_bundle_version_id: legalBundleVersionId,
        module_keys: modules.map((module) => module.module_key),
        source_document_ids: modules.map((module) => module.id),
        primary_document_id: modules.length === 1 ? modules[0]!.id : null,
        sort_order: metadata.sortOrder,
      },
    ]
  }).sort((left, right) => left.sort_order - right.sort_order)
}

export function renderCustomerLegalDocumentBody(input: {
  kind: CustomerLegalDocumentKind
  modules: Array<{ title: string; body: string }>
  /** Default supplier_switch: the earlier text, unchanged. */
  assignment?: CustomerLegalAssignment
  scopes?: readonly unknown[]
}): string {
  if (input.assignment === 'information_only') {
    if (input.kind !== 'power_of_attorney') throw new Error('customer_legal_document_information_assignment_mixed')
    const purposes = informationPurposeLabels(input.scopes)
    return [
      INFORMATION_ONLY_TITLE,
      `Denna fullmakt gäller endast inhämtning av uppgifter för din räkning. ${INFORMATION_ONLY_EXCLUSION}`,
      `${POA_PURPOSE_INTRO} ${purposes.map((label, index) => `${index + 1}) ${label}`).join(' ')}`,
      ...input.modules.flatMap((module, index) => [`${index + 1}. ${module.title}`, module.body]),
    ].filter(Boolean).join('\n\n')
  }
  const metadata = GROUP_METADATA[input.kind]
  const introduction =
    input.kind === 'agreement'
      ? 'Detta sammanhållna dokument utgör elhandelsavtalet och de villkor som gäller för det valda erbjudandet. Rubrikerna nedan motsvarar de versionslåsta juridikdelar som ingår i avtalet.'
      : input.kind === 'withdrawal'
        ? 'Detta dokument innehåller informationen om ångerrätt och den ångerblankett som hör till avtalet.'
        : 'Denna fullmakt gäller endast för de åtgärder som kunden uttryckligen väljer och godkänner i anslutning till undertecknandet. Den signerade omfattningen sparas oföränderligt tillsammans med fullmakten.'

  return [
    metadata.title,
    introduction,
    ...input.modules.flatMap((module, index) => [
      `${index + 1}. ${module.title}`,
      module.body,
    ]),
  ]
    .filter(Boolean)
    .join('\n\n')
}
