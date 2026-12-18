// How a website application that still needs a fullmakt asks for it.
//
// The customer email "contract.power_of_attorney_required" requires a link
// (power_of_attorney_url) where the customer can sign the fullmakt. There is no
// standalone fullmakt signing yet (owner decision B1), so no such link exists.
// Sending the email without one always fails to render, and the application
// sat in retries. Until a link exists the email is not sent: the application
// still waits for the fullmakt with the same public status and reason, and the
// internal next action tells the operator to collect the fullmakt manually.

export type WebsitePoaCompletionReason =
  | "power_of_attorney_missing"
  | "power_of_attorney_not_externally_sendable"

export type WebsitePoaCompletionPlan = {
  reasonCode: WebsitePoaCompletionReason
} & (
  | {
      sendRequestEmail: true
      powerOfAttorneyUrl: string
      nextAction: "request_power_of_attorney_completion"
    }
  | {
      sendRequestEmail: false
      powerOfAttorneyUrl: null
      nextAction: "collect_power_of_attorney_manually"
      requestEmailWithheldReason: "power_of_attorney_request_link_unavailable"
    }
)

export function websitePoaCompletionPlan(input: {
  powerOfAttorneyId: string | null
  powerOfAttorneyUrl?: string | null
}): WebsitePoaCompletionPlan {
  const reasonCode: WebsitePoaCompletionReason = input.powerOfAttorneyId
    ? "power_of_attorney_not_externally_sendable"
    : "power_of_attorney_missing"
  const url = typeof input.powerOfAttorneyUrl === "string" ? input.powerOfAttorneyUrl.trim() : ""
  if (/^https:\/\/\S+$/i.test(url)) {
    return { reasonCode, sendRequestEmail: true, powerOfAttorneyUrl: url, nextAction: "request_power_of_attorney_completion" }
  }
  return {
    reasonCode,
    sendRequestEmail: false,
    powerOfAttorneyUrl: null,
    nextAction: "collect_power_of_attorney_manually",
    requestEmailWithheldReason: "power_of_attorney_request_link_unavailable",
  }
}
