import 'server-only'
// Whether a company's published template still meets the requirements. A version is never changed
// after publishing, so one published before a requirement was added stays published but is refused
// when a new contract is about to be sent. The pages warn before that happens.
import { loadContractDocumentTemplateVersion } from './db'
import { validateContractTemplate } from './validate'

/** Number of errors in the published version; null when it could not be read. Reads the company's own version only. */
export async function publishedTemplateErrorCount(companyId: string, versionId: string): Promise<number | null> {
  try {
    const version = await loadContractDocumentTemplateVersion(companyId, versionId)
    if (!version || version.companyId !== companyId) return null
    return validateContractTemplate({ sourceText: version.sourceText, productKey: version.productKey, customerKind: version.customerKind }).errors.length
  } catch {
    return null
  }
}
