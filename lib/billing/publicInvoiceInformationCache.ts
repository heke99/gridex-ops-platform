import { unstable_cache } from 'next/cache'
import { loadCompanyInvoiceInformation } from '@/lib/billing/invoiceInformationStore'
import { buildPublicInvoiceInformation, type PublicInvoiceInformation } from '@/lib/billing/publicInvoiceInformation'
import { isPublicCompanySlug, loadCompanyBySlug, type LegalLookupProbe } from '@/lib/legal/publicLegalDocuments'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

/** The page's view of one active company; no internal ids leave this function. A failed query throws and is never cached. */
export async function readPublicInvoiceInformation(slug: string): Promise<PublicInvoiceInformation | null> {
  const probe: LegalLookupProbe = { failed: false }
  const company = await loadCompanyBySlug(slug, probe)
  if (probe.failed) throw new Error('public_invoice_information_unavailable')
  if (!company) return null
  return buildPublicInvoiceInformation(await loadCompanyInvoiceInformation(company.id), stockholmDateForInstant(new Date().toISOString()))
}

// Data-cached like the public legal documents: the HTML is rendered per request (nonce CSP), the lookup for 5 minutes.
const cached = unstable_cache(readPublicInvoiceInformation, ['public-invoice-information-v1'], { revalidate: 300 })

export async function loadPublicInvoiceInformation(value: string): Promise<PublicInvoiceInformation | null> {
  const slug = value.trim().toLowerCase()
  return isPublicCompanySlug(slug) ? cached(slug) : null
}
