/**
 * The company's contract templates (every product of the registry, private
 * and business) for the list page of the editor: status, published version and
 * whether the draft passes the publish validation. Reads only the given
 * company (db.ts reads are company-filtered).
 */
import 'server-only'
import {
  listContractDocumentTemplates,
  loadContractDocumentTemplateVersion,
  type ContractDocumentTemplateSummary,
  type ContractDocumentTemplateVersionSummary,
} from '@/lib/contract-documents/db'
import { formatSwedishDate, formatSwedishDateTime } from '@/lib/contract-documents/fields'
import {
  CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS,
  CONTRACT_DOCUMENT_CUSTOMER_KINDS,
  CONTRACT_DOCUMENT_PRODUCT_KEYS,
  CONTRACT_DOCUMENT_PRODUCT_LABELS,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from '@/lib/contract-documents/registry'
import { validateContractTemplate } from '@/lib/contract-documents/validate'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export const CONTRACT_TEMPLATE_KEYS: readonly { productKey: ContractDocumentProductKey; customerKind: ContractDocumentCustomerKind }[] =
  Object.freeze(CONTRACT_DOCUMENT_PRODUCT_KEYS.flatMap((productKey) =>
    CONTRACT_DOCUMENT_CUSTOMER_KINDS.map((customerKind) => Object.freeze({ productKey, customerKind }))))

export const CONTRACT_TEMPLATE_VERSION_STATUS_LABELS = Object.freeze({
  draft: 'Utkast',
  published: 'Publicerad',
  superseded: 'Ersatt',
} as const)

/** "20 december 2026" in Stockholm time; null for a missing or invalid instant. */
export function swedishDateOf(instant: string | null | undefined): string | null {
  if (!instant) return null
  try {
    return formatSwedishDate(stockholmDateForInstant(instant))
  } catch {
    return null
  }
}

/** "20 december 2026 kl. 10:15" in Stockholm time; null for a missing or invalid instant. */
export function swedishDateTimeOf(instant: string | null | undefined): string | null {
  if (!instant) return null
  try {
    return formatSwedishDateTime(instant)
  } catch {
    return null
  }
}

export type ContractTemplateOverviewRow = {
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  productLabel: string
  kindLabel: string
  title: string | null
  status: 'none' | 'draft' | 'published' | 'published_with_draft'
  published: { versionId: string; versionNumber: number; publishedAt: string | null } | null
  draft: {
    versionId: string
    versionNumber: number
    updatedAt: string | null
    /** Number of publish validation errors; null when the draft could not be checked. */
    errorCount: number | null
  } | null
}

async function draftErrorCount(companyId: string, draft: ContractDocumentTemplateVersionSummary): Promise<number | null> {
  try {
    const version = await loadContractDocumentTemplateVersion(companyId, draft.versionId)
    if (!version) return null
    return validateContractTemplate({ sourceText: version.sourceText, productKey: version.productKey, customerKind: version.customerKind }).errors.length
  } catch {
    return null
  }
}

export function contractTemplateOverviewStatus(summary: ContractDocumentTemplateSummary | undefined): ContractTemplateOverviewRow['status'] {
  if (!summary || (!summary.published && !summary.draft)) return 'none'
  if (summary.published && summary.draft) return 'published_with_draft'
  return summary.published ? 'published' : 'draft'
}

export async function loadContractTemplateOverview(companyId: string): Promise<ContractTemplateOverviewRow[]> {
  const summaries = await listContractDocumentTemplates(companyId)
  return Promise.all(CONTRACT_TEMPLATE_KEYS.map(async ({ productKey, customerKind }) => {
    const summary = summaries.find((item) => item.productKey === productKey && item.customerKind === customerKind)
    const draft = summary?.draft ?? null
    return {
      productKey,
      customerKind,
      productLabel: CONTRACT_DOCUMENT_PRODUCT_LABELS[productKey],
      kindLabel: CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS[customerKind],
      title: summary?.title ?? null,
      status: contractTemplateOverviewStatus(summary),
      published: summary?.published
        ? { versionId: summary.published.versionId, versionNumber: summary.published.versionNumber, publishedAt: summary.published.publishedAt }
        : null,
      draft: draft
        ? { versionId: draft.versionId, versionNumber: draft.versionNumber, updatedAt: draft.updatedAt ?? draft.createdAt,
            errorCount: await draftErrorCount(companyId, draft) }
        : null,
    }
  }))
}
