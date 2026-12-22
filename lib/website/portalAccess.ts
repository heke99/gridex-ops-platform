import { supabaseService } from '@/lib/supabase/service'
import { storedCustomerDetailsWithheld, type WebsitePortalAccessReview } from './portalAccessState'

export type WebsitePortalAccess = {
  /** Null: the login or website account may be linked. Otherwise staff decide on the claim. */
  review: WebsitePortalAccessReview | null
  /** The link that already is active on the customer; it is left as it is. */
  linked: { accountId: string; identityId: string } | null
  linkedIdentityId: string | null
  /**
   * Whether the application may bind the customer directly: the application created the customer, or
   * the applicant's own login already is linked to it. A personnummer, or a website account without a
   * login, is no proof that the applicant is a customer that already existed.
   */
  identityConfirmed: boolean
}

/**
 * Whether a committed website application may give its applicant portal access.
 * The database decides (gridex_website_portal_access_v1, 20261222833000), the
 * same way for the application trigger: a customer that already existed needs an
 * active link, otherwise one claim waits for staff under "Kontrollera kund".
 */
export async function websitePortalAccess(input: { companyId: string; applicationId: string }): Promise<WebsitePortalAccess> {
  const { data, error } = await supabaseService.rpc('gridex_website_portal_access_v1', {
    p_company_id: input.companyId,
    p_application_id: input.applicationId,
  })
  if (error) throw error
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
  const id = (value: unknown) => (typeof value === 'string' && value ? value : null)
  const accountId = id(row?.account_id)
  const identityId = id(row?.identity_id)
  if (row?.state === 'new_customer') return { review: null, linked: null, linkedIdentityId: null, identityConfirmed: true }
  if (row?.state === 'linked') return { review: null, linked: accountId && identityId ? { accountId, identityId } : null, linkedIdentityId: identityId, identityConfirmed: Boolean(accountId) }
  if (row?.state === 'pending') return { review: 'pending_review', linked: null, linkedIdentityId: null, identityConfirmed: false }
  if (row?.state === 'rejected') return { review: 'rejected', linked: null, linkedIdentityId: null, identityConfirmed: false }
  throw new Error('website_portal_access_state_unknown')
}

/**
 * Whether the customer number and contract number are withheld for an application.
 * The claim decides; the stored answer (which gets its flag only when the
 * application is finished) is used for an application without a claim.
 */
export async function applicationDetailsWithheld(input: {
  companyId: string
  applicationId: string
  answer: Record<string, unknown> | null | undefined
}): Promise<boolean> {
  const { data, error } = await supabaseService
    .from('customer_portal_claims')
    .select('status')
    .eq('company_id', input.companyId)
    .eq('claim_type', 'website_application')
    .eq('metadata->>application_id', input.applicationId)
    .maybeSingle()
  if (error) throw error
  const status = (data as { status?: unknown } | null)?.status
  return status ? status !== 'approved' : storedCustomerDetailsWithheld(input.answer)
}
