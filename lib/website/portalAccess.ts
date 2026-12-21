import { supabaseService } from '@/lib/supabase/service'
import type { WebsitePortalAccessReview } from './portalAccessState'

export type WebsitePortalAccess = {
  /** Null: the login or website account may be linked. Otherwise staff decide on the claim. */
  review: WebsitePortalAccessReview | null
  /** The link that already is active on the customer; it is left as it is. */
  linked: { accountId: string; identityId: string } | null
  linkedIdentityId: string | null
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
  if (row?.state === 'new_customer') return { review: null, linked: null, linkedIdentityId: null }
  if (row?.state === 'linked') return { review: null, linked: accountId && identityId ? { accountId, identityId } : null, linkedIdentityId: identityId }
  if (row?.state === 'pending') return { review: 'pending_review', linked: null, linkedIdentityId: null }
  if (row?.state === 'rejected') return { review: 'rejected', linked: null, linkedIdentityId: null }
  throw new Error('website_portal_access_state_unknown')
}
