/**
 * Starter templates (step E of avtalsmallar-plan.md): the company's eight
 * contract documents converted to the template markup, and the six fastpris,
 * timpris and portfoljpris templates written for the owner to review. Step B seeds a
 * company's first drafts from these; nothing is published automatically.
 *
 * The files live in starter-templates/<product_key>.<customer_kind>.md and are
 * read from disk on the server. Every change beyond field substitution is
 * listed in starter-templates/DIFFERENCES.md.
 */
import 'server-only'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  CONTRACT_DOCUMENT_CUSTOMER_KINDS,
  CONTRACT_DOCUMENT_PRODUCT_KEYS,
  isContractDocumentCustomerKind,
  isContractDocumentProductKey,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from './registry'
import { contractDocumentTitle } from './render'

export const STARTER_CONTRACT_TEMPLATE_DIRECTORY = join(process.cwd(), 'lib', 'contract-documents', 'starter-templates')

/** Products whose starter templates are new text, not converted company documents (owner review pending). */
export const NEWLY_WRITTEN_STARTER_PRODUCTS: readonly ContractDocumentProductKey[] = Object.freeze(['fastpris', 'timpris', 'portfoljpris'])

export type StarterContractTemplate = {
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  /** Suggested template title, the same as the rendered document title. */
  title: string
  sourceText: string
  /** True for fastpris, timpris and portfoljpris: new text that the owner must review before publishing. */
  newlyWritten: boolean
}

export const STARTER_CONTRACT_TEMPLATE_KEYS: readonly { productKey: ContractDocumentProductKey; customerKind: ContractDocumentCustomerKind }[] =
  Object.freeze(CONTRACT_DOCUMENT_PRODUCT_KEYS.flatMap((productKey) =>
    CONTRACT_DOCUMENT_CUSTOMER_KINDS.map((customerKind) => Object.freeze({ productKey, customerKind }))))

export function starterContractTemplatePath(productKey: string, customerKind: string): string {
  if (!isContractDocumentProductKey(productKey) || !isContractDocumentCustomerKind(customerKind)) {
    throw new Error(`Det finns ingen startmall för ${productKey}/${customerKind}.`)
  }
  return join(STARTER_CONTRACT_TEMPLATE_DIRECTORY, `${productKey}.${customerKind}.md`)
}

export async function loadStarterContractTemplate(productKey: string, customerKind: string): Promise<StarterContractTemplate> {
  const path = starterContractTemplatePath(productKey, customerKind)
  const product = productKey as ContractDocumentProductKey
  const kind = customerKind as ContractDocumentCustomerKind
  return {
    productKey: product,
    customerKind: kind,
    title: contractDocumentTitle(product, kind),
    sourceText: await readFile(path, 'utf8'),
    newlyWritten: NEWLY_WRITTEN_STARTER_PRODUCTS.includes(product),
  }
}

export async function loadStarterContractTemplates(): Promise<StarterContractTemplate[]> {
  return Promise.all(STARTER_CONTRACT_TEMPLATE_KEYS.map(({ productKey, customerKind }) =>
    loadStarterContractTemplate(productKey, customerKind)))
}
