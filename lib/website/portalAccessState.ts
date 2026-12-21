/**
 * What a stored application answer says about the applicant's portal access.
 *
 * `pending_review` and `rejected` mean that the application is linked to a
 * customer that already existed and that the applicant is not proven to be that
 * customer. Nothing the applicant did not write themselves may then be sent to
 * them: the public answer has `customer_number: null`, `contract_number: null`
 * (the contract number contains the customer number) and the warning below, and
 * mail to another address than the customer's own leaves out stored details.
 */
export type WebsitePortalAccessReview = 'pending_review' | 'rejected'

export const PORTAL_ACCESS_PENDING_WARNING = 'customer_portal_access_pending_review'

export function storedCustomerDetailsWithheld(answer: Record<string, unknown> | null | undefined): boolean {
  return answer?.customer_portal_access === 'pending_review' || answer?.customer_portal_access === 'rejected'
}
