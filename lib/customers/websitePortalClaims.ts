import 'server-only'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { protectedCustomerAccess } from '@/lib/customers/protectedIdentity'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/**
 * Logins waiting for staff: a website application was linked to a customer that
 * already existed, but its login is not proven to be that customer's. The claim
 * is made by the database (gridex_website_portal_access_v1) and decided here
 * with the same permission as the other decisions under "Kontrollera kund"
 * (CUSTOMER_MATCH_REVIEW_DECISION_ACCESS). Nothing on the customer changes
 * until a claim is approved.
 */
export const WEBSITE_PORTAL_CLAIM_DECIDED_ACTION = 'customer_portal_claim.decided'
export const WEBSITE_PORTAL_CLAIM_DECISIONS = ['approve', 'reject'] as const
export type WebsitePortalClaimDecision = (typeof WEBSITE_PORTAL_CLAIM_DECISIONS)[number]
const REASON_MAX_LENGTH = 1000
const OPEN_CLAIM_LIMIT = 100

const ERROR_MESSAGES = {
  portal_claim_not_found: 'Inloggningen hittades inte i ert bolag.',
  portal_claim_already_decided: 'Inloggningen har redan fått ett annat beslut. Ladda om sidan.',
  portal_claim_reason_required: 'Skriv en kort motivering till beslutet.',
  portal_claim_reason_too_long: 'Motiveringen är för lång. Korta ner den.',
  portal_claim_identity_check_required: 'Bekräfta att du har kontrollerat att inloggningen tillhör kunden.',
  portal_claim_customer_unavailable: 'Kunden har slagits ihop med en annan kund. Öppna kundkortet och kontrollera rätt kund.',
  portal_claim_access_closed: 'Kundens tillgång till Mina sidor är stängd för den här inloggningen och kan inte öppnas här.',
  portal_claim_protected_customer: 'Kunden hanteras av behörig handläggare. Bara den som har behörigheten för särskild hantering kan besluta om inloggningen. Ingenting ändrades.',
  portal_claim_login_changed: 'Webbkontots inloggning har ändrats sedan sidan öppnades. Kontrollera inloggningen som visas nu och försök igen.',
  portal_claim_login_linked_elsewhere: 'Inloggningen eller webbkontot är spärrat eller redan kopplat till en annan kund. Ingenting ändrades.',
  unsupported_portal_claim_decision: 'Välj ett av besluten.',
} as const
export type WebsitePortalClaimErrorCode = keyof typeof ERROR_MESSAGES

export function isWebsitePortalClaimErrorCode(value: unknown): value is WebsitePortalClaimErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_MESSAGES, value)
}

export function websitePortalClaimErrorMessage(code: WebsitePortalClaimErrorCode): string {
  return ERROR_MESSAGES[code]
}

export class WebsitePortalClaimError extends Error {
  constructor(readonly code: WebsitePortalClaimErrorCode, readonly cause?: unknown) {
    super(ERROR_MESSAGES[code])
    this.name = 'WebsitePortalClaimError'
  }
}

export type WaitingPortalClaim = {
  id: string
  createdAt: string
  applicationId: string | null
  applicationNumber: string | null
  /** False when nobody was logged in: approval links the website account instead. */
  hasLogin: boolean
  /** A login the website account got after the application; approval links exactly this one. */
  waitingLogin: { userId: string; email: string | null; since: string } | null
  applicant: { name: string | null; email: string | null; personalNumberLast4: string | null }
  customer: { id: string; name: string; customerNumber: string | null; email: string | null }
  sameEmail: boolean
  sameName: boolean
  sameIdentityNumber: boolean
  /** False when the application itself added the site to the customer. */
  siteExisted: boolean
}

type ClaimRow = {
  id: string
  created_at: string
  customer_id: string | null
  user_id: string | null
  user_email: string | null
  personal_number_last4: string | null
  email_matched: boolean
  name_matched: boolean
  personal_number_matched: boolean
  installation_matched: boolean
  applicant_name: string | null
  application_id: string | null
  application_number: string | null
  external_customer_id: string | null
}
type IdentityRow = {
  external_customer_id: string
  customer_id: string | null
  status: string
  auth_user_id: string | null
  customer_portal_user_id: string | null
  email: string | null
  updated_at: string
}
type CustomerRow = { id: string; full_name: string | null; company_name: string | null; customer_number: string | null; email: string | null }

async function rows<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await query
  if (error) throw error
  return (Array.isArray(data) ? data : []) as T[]
}

/** Waiting logins for one company, oldest first; one the customer has linked since is left out. */
export async function listWaitingWebsitePortalClaims(companyId: string): Promise<WaitingPortalClaim[]> {
  const claims = await rows<ClaimRow>(
    tenantSelect(
      companyId,
      'customer_portal_claims',
      'id,created_at,customer_id,user_id,user_email,personal_number_last4,email_matched,name_matched,personal_number_matched,installation_matched,applicant_name:input_snapshot->>name,application_id:metadata->>application_id,application_number:metadata->>application_number,external_customer_id:metadata->>external_customer_id',
    )
      .eq('claim_type', 'website_application')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(OPEN_CLAIM_LIMIT),
  )
  const customerIds = [...new Set(claims.flatMap((claim) => claim.customer_id ?? []))]
  if (!customerIds.length) return []
  const externalIds = [...new Set(claims.flatMap((claim) => (claim.user_id ? [] : claim.external_customer_id ?? [])))]
  const [customers, accounts, identities] = await Promise.all([
    rows<CustomerRow>(tenantSelect(companyId, 'customers', 'id,full_name,company_name,customer_number,email').in('id', customerIds)),
    rows<{ customer_id: string; portal_user_id: string | null }>(
      tenantSelect(companyId, 'customer_portal_accounts', 'customer_id,portal_user_id').in('customer_id', customerIds).eq('is_active', true),
    ),
    externalIds.length
      ? rows<IdentityRow>(
          tenantSelect(companyId, 'customer_portal_identities', 'external_customer_id,customer_id,status,auth_user_id,customer_portal_user_id,email,updated_at')
            .eq('provider', 'gridex_website')
            .in('external_customer_id', externalIds),
        )
      : Promise.resolve([]),
  ])
  const customerById = new Map(customers.map((row) => [row.id, row]))
  const linked = new Set(accounts.map((row) => `${row.customer_id}:${row.portal_user_id}`))
  const identityByExternalId = new Map(identities.map((row) => [row.external_customer_id, row]))
  return claims.flatMap((claim) => {
    const customer = claim.customer_id ? customerById.get(claim.customer_id) : undefined
    if (!customer || (claim.user_id && linked.has(`${customer.id}:${claim.user_id}`))) return []
    const identity = claim.user_id ? undefined : identityByExternalId.get(claim.external_customer_id ?? '')
    const loginUserId = identity?.customer_portal_user_id ?? identity?.auth_user_id
    if (identity && loginUserId && identity.status === 'active' && identity.customer_id === customer.id) return []
    return [{
      id: claim.id,
      createdAt: claim.created_at,
      applicationId: claim.application_id,
      applicationNumber: claim.application_number,
      hasLogin: Boolean(claim.user_id),
      waitingLogin: identity && loginUserId ? { userId: loginUserId, email: identity.email, since: identity.updated_at } : null,
      applicant: { name: claim.applicant_name, email: claim.user_email, personalNumberLast4: claim.personal_number_last4 },
      customer: { id: customer.id, name: customer.full_name || customer.company_name || 'Namn saknas', customerNumber: customer.customer_number, email: customer.email },
      sameEmail: claim.email_matched,
      sameName: claim.name_matched,
      sameIdentityNumber: claim.personal_number_matched,
      siteExisted: claim.installation_matched,
    }]
  })
}

/** Applies one staff decision; the database binds the claim to the company and links only its login. */
export async function decideWebsitePortalClaim(input: {
  companyId: string
  claimId: string
  decision: string
  actorUserId: string
  reason: string
  identityChecked: boolean
  /** The waiting login staff were shown, when the claim has none of its own. */
  loginUserId?: string | null
}): Promise<{ decision: WebsitePortalClaimDecision; customerId: string | null }> {
  const decision = WEBSITE_PORTAL_CLAIM_DECISIONS.find((value) => value === input.decision)
  if (!decision) throw new WebsitePortalClaimError('unsupported_portal_claim_decision')
  const reason = input.reason.trim()
  if (!reason) throw new WebsitePortalClaimError('portal_claim_reason_required')
  if (reason.length > REASON_MAX_LENGTH) throw new WebsitePortalClaimError('portal_claim_reason_too_long')
  if (decision === 'approve' && !input.identityChecked) throw new WebsitePortalClaimError('portal_claim_identity_check_required')
  if (!/^[0-9a-f-]{36}$/i.test(input.claimId)) throw new WebsitePortalClaimError('portal_claim_not_found')

  const loginUserId = input.loginUserId || null
  if (loginUserId && !/^[0-9a-f-]{36}$/i.test(loginUserId)) throw new WebsitePortalClaimError('portal_claim_login_changed')

  // R19. A decision opens or closes the way to the customer's data. The answer is logged here; the
  // database refuses the same thing, but its refusal would also undo a log entry of its own.
  const claim = await tenantSelect(input.companyId, 'customer_portal_claims', 'customer_id')
    .eq('id', input.claimId).eq('claim_type', 'website_application').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) throw new WebsitePortalClaimError('portal_claim_not_found')
  const claimCustomerId = (claim.data as unknown as { customer_id: string | null }).customer_id
  if (claimCustomerId && await protectedCustomerAccess({ companyId: input.companyId, actorUserId: input.actorUserId, customerId: claimCustomerId }) === 'denied') {
    throw new WebsitePortalClaimError('portal_claim_protected_customer')
  }

  const { data, error } = await supabaseService.rpc('gridex_decide_website_portal_claim_v1', {
    p_company_id: input.companyId,
    p_claim_id: input.claimId,
    p_decision: decision,
    p_actor_user_id: input.actorUserId,
    p_reason: reason,
    p_login_user_id: loginUserId,
  })
  if (error) {
    const message = String((error as { message?: unknown }).message ?? '').trim()
    throw isWebsitePortalClaimErrorCode(message) ? new WebsitePortalClaimError(message, error) : error
  }
  const outcome = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
  if (outcome?.ok !== true) throw new Error('website_portal_claim_decision_unconfirmed')
  const customerId = typeof outcome.customer_id === 'string' ? outcome.customer_id : null

  await logAdminActionAndUsage({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    customerId,
    entityType: 'customer_portal_claim',
    entityId: input.claimId,
    action: WEBSITE_PORTAL_CLAIM_DECIDED_ACTION,
    label: 'Inloggning från webbansökan avgjord',
    billable: false,
    newValues: { decision, status: outcome.status },
    metadata: { decision, reason, login_user_id: loginUserId, identity_checked: decision === 'approve' && input.identityChecked, replayed: outcome.replayed === true },
  })
  return { decision, customerId }
}
