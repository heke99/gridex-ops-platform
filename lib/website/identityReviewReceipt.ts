import { successResponse, type loadIdempotentApplication } from "./customerApplicationPersistence";

export function identityReviewReceipt(id: string) {
  return successResponse({
    application_id: id,
    status: "manual_review",
    next_step: "Vi behöver kontrollera uppgifterna innan ansökan kan gå vidare.",
    can_start_switch: false,
    can_send_agreement_confirmation: false,
    can_activate_customer: false,
  });
}

// A match is deliberately stored without a customer or a contract. Never
// enter provisioning repair, POA repair or account linking on this replay.
export function replayIdentityReview(
  row: NonNullable<Awaited<ReturnType<typeof loadIdempotentApplication>>>,
  samePayload: boolean,
) {
  return samePayload && row.status === "manual_review" &&
    row.error_code === "ambiguous_customer_match" && row.error_stage === "customer_lookup" &&
    !row.customer_id && !row.contract_id && !row.customer_site_id && !row.metering_point_id
    ? identityReviewReceipt(row.id)
    : null;
}
