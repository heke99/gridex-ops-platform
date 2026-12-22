# Gridex API migration guide

You do not need to match the latest documentation revision exactly to use a supported API version.

This guide explains what changes between documentation revisions of the V1 contract family and how to adopt optional additions at your own pace. The rules behind it are in the [API compatibility policy](api-compatibility-policy.md).

## Stable V1 requests and supported representations

### Representation corrections and older validator errata (2026-10-14)

A credential pinned to a supported older profile receives matching declared wire markers in the integration context and Website callbacks. The default Website, Customer and Staff representation stays `2026-10-09.1`; Staff onboarding stays `2026-10-05.2`. No new incoming version header or request field is required. Only an authorized platform operator selects metadata.api_contract_profiles; an API caller cannot override the profile, organization scope, permissions or accepted legal and price evidence.

Closed Website callback bodies follow their selected schema. Delivery IDs remain available in every callback header; publication callbacks also retain their required body delivery ID. Publication revision tokens come from the original durable event. Queued source payloads and previous attempt hashes are preserved; a retry that would change an already recorded body requires reconciliation before transport. Partner and HTTP event-feed representations retain their own existing fields. See the [compatibility policy](api-compatibility-policy.md#website-webhook-representations).

Strict validators copied from Customer `2026-10-02.3` support detail or Website `2026-10-02.3`/`2026-10-04.1` fixed-quote validation need a narrow schema correction. The original Customer detail schema cannot mathematically accept any response: its closed base forbids `messages`, while its extension requires them. A fixed quote legitimately has no market-reference object. Keep the immutable original and apply the appropriate [checksum-bound RFC6902 erratum](api-validator-errata/README.md) to a separate validator document. The platform does not remove required messages or fabricate market data to satisfy an inaccurate schema.

### Documentation 2026-10-12.1

Documentation and wire revisions are now independent. The default Website, Customer Portal and Staff response revision remains `2026-10-09.1`; this documentation publication does not require a request header or client upgrade. Staff onboarding retains its independent `2026-10-05.2` representation. Older qualified response profiles can be pinned on the credential by the platform operator, including the older closed response field sets and version constants.

This publication corrects descriptions of existing pagination, move-out `submitted_at`, fixed-quote absence of a market reference, lifecycle `410`/`423`, and JSON payload `413` errors. It also distinguishes central account revocation from the integration backend's local-login checks. Previously published immutable documents retain their bytes.

The accompanying implementation corrections enforce the documented authorization and input rules, preserve complete contract and measurement results, and make retry/audit behavior truthful. They do not grant additional permissions or accept stale legal evidence. See [the operation inventory](api-index.md) for the source and database verification boundaries.

Documentation updates do not require a date-matching request header or a business-flow upgrade. Supported V1 representations keep the following rules; this does not certify every frozen strict validator, and the specific errata above still apply:

- existing endpoints, required request fields, field types, units, idempotency and business semantics are unchanged;
- no new header, query parameter or body field is required;
- the existing API credential and surface-specific authentication requirements remain unchanged; no documentation-version header is required;
- the Website and Customer Portal minimum supported revision is `2026-10-02.3`; Staff and independent onboarding have their own support matrices. A documentation-only release never raises a surface's minimum.

Supported revisions per surface:

| Surface | Supported revisions |
|---|---|
| Website | `2026-10-02.3` (minimum), `2026-10-04.1`, `2026-10-09.1` (current) |
| Customer Portal | `2026-10-02.3`, `2026-10-04.1`, `2026-10-09.1` |
| Staff | `2026-10-04.1`, `2026-10-09.1` |
| Staff onboarding | `2026-10-05.2` (separate identity contract) |

Responses carry `X-Gridex-Contract-Version` and `contract_schema_version` with the selected representation. A tolerant V1 client can accept a well-formed newer revision (`YYYY-MM-DD.N`) while validating the business payload. A generated validator that requires an older exact constant must use a supported operator-pinned profile and the applicable schema errata; ignoring only the header does not correct a contradictory schema. Immutable OpenAPI documents for each revision stay available under `/api/v1/openapi/<revision>/` and are never rewritten.

Legal and price versions are a different thing: the exact legal document the customer accepted (for example `textVersionId`), its hash and the selected offer and quote must still match exactly.

## Release 2026-12-22.1

The default wire representation stays `2026-10-09.1` and the minimum stays `2026-10-02.3`. No request, header or field becomes required, and earlier immutable documents keep their bytes. **One behaviour changes for website and partner applications**, see the first point.

### Website

- **A contract is signed by the application only when you state that the customer saw the pre-contract information.** The quote carries `pre_contract_information`; send the optional `pre_contract_information` (`shown`, `sha256`, `button_text`, `shown_at`) with the application. An application without it is still accepted, but its contract is not binding: the answer has `contract_signature.status: customer_signature_required` and `next_step: sign_contract`, and Gridex e-mails the customer a signing link. The status endpoint answers `needs_customer_information` until the customer has signed. The older closed profiles `2026-10-02.3` and `2026-10-04.1` do not contain the new quote field, so a credential pinned to one of them always gets the signing link. A retry of an application that was signed before this release replays its original answer.
- Binding, notice and renewal terms of the contract come from the quoted price option. Other values sent in `contract` no longer change them.
- A facility or metering point id with a wrong length or check digit gives `422 invalid_facility_id` or `422 invalid_metering_point_id` in website applications, energy area resolution, customer sync and partner sites; `field` names it. An empty id is allowed.
- An application without facility id and metering point id needs a signed `powerOfAttorney`, otherwise `422 power_of_attorney_missing`.
- `site.start_type` (`switch`, `move_in` or `takeover`) says how the supply starts; `site.move_in_date` is only for a move-in or a takeover. The portal sync accepts the same `start_type` in `facility_data`.
- Documented codes: `409 offer_republish_required` and `422 one_application_per_site_required`.
- The contract feeds carry `prices_include_vat: false` and `vat_rate` on each price option and `notice_days` on the offer. Offers with the outdated markup rule for mixed prices are no longer listed in the API channel, because they cannot be ordered.
- `pricing.price_per_kwh_includes_vat`, `price_per_kwh_scope` and `price_per_kwh_description` of a quote are documented.

### Customer Portal

- Contracts carry the optional `notice_days`.
- Documented code: `503 customer_assertion_configuration_required`. A company created after this rule must have a customer login configured before `/api/v1/customer/**` answers. Existing companies are not affected.
- Documented code: `409 customer_identifier_conflict`, when the identifiers of a request belong to different customers.
- An invoice that replaces an invoice credited in full carries the additive optional `replaces_invoice_number`, and the credited invoice carries `replaced_by_invoice_numbers` once the new invoices are issued. Required fields are unchanged.

### Staff and POA archive

- The identity change accepts the optional `same_party_confirmed`. `false` returns `422 identity_change_same_party_required`. The POA archive document has no operation or schema changes.

### Partner API (its own revision)

- The price answer (`POST /price`) carries `pre_contract_information`. A contract registered with `agreement.accepted_at` is signed only with `agreement.pre_contract_information` (`quote_reference`, `shown`, `sha256`, `button_text`, `shown_at`); otherwise it is created unsigned, the answer has `contract_signature` and the customer gets a signing link.
- `POST /contract` accepts the optional `send_signing_link`. With `true` the customer gets a signing link by e-mail and the answer has `signing_link`.
- **`sales_channel` is required when the contract is registered as accepted (`agreement.accepted_at`) or when `send_signing_link` is `true`.** Without it the answer is `422 sales_channel_required` and nothing is created. State `channel`: `web`, `telephone_company_initiative`, `telephone_customer_initiative`, `off_premises` or `business_premises`.
- After a call you made to a private customer, an accepted contract also needs `call_at`, `offer_sent_at`, `offer_sent_method` and `invalidity_notice_confirmed: true`, and the customer must accept after the written offer. A sale outside your business premises needs `information_form` (`paper` or `digital_consent`). Without this evidence the contract is created unsigned, `contract_signature.reason` says what was missing (`sales_channel_offer_required`, `sales_channel_invalidity_notice_required`, `sales_channel_signed_before_offer` or `sales_channel_information_form_required`), and the customer signs on the link.
- Times are ISO 8601 with time zone (`422 sales_channel_time_invalid`) and not in the future (`422 sales_channel_time_in_future`). `422 sales_channel_evidence_incomplete` means that the stored customer has another customer type than the request stated.

## Release 2026-12-19.1 (documentation only)

This release documents behaviour the API already has. The default wire representation stays `2026-10-09.1` and the minimum stays `2026-10-02.3`. No request, header or field becomes required, and earlier immutable documents keep their bytes.

### Website

- `POST /api/v1/website/quote` accepts the optional `early_start_requested` (default `false`) and returns `earliest_start`. A consumer who has not asked for an early start is supplied from the day after the 14-day withdrawal period counted from signing today, never earlier than the market lead time. The flag is not the consent itself; the consent is given at signing.
- `powerOfAttorney.validity` (optional) chooses the validity period of the power of attorney; without it the period is the acceptance day and 12 months. Invalid choices return `422 power_of_attorney_validity_invalid`; a period that has already ended (its last valid day is before today in Europe/Stockholm; a period ending today is accepted) returns `422 power_of_attorney_validity_elapsed`, also when no `validity` is sent and the default 12-month period from the acceptance day has ended (field `powerOfAttorney.acceptedAt`). A retry with the same `Idempotency-Key` replays its original answer. The response's `power_of_attorney` carries `valid_from` and `valid_until`. `409 poa_acceptance_identity_uncertain` and `409 poa_pdf_unsupported_characters` mean the power of attorney is stored but its PDF needs staff review.
- The customer application answer carries `portal_references` (`contract_reference`, `facility_reference`: the stored references of the same contract and facility in the Customer Portal API) and `grid_agreement.status` (`customer_declared` when the optional `grid_agreement_holder: true` was sent, otherwise `not_declared`). Both are optional; required fields are unchanged.
- Published offers describe how long the discount lasts (`discount.duration_months`, `discount.period_text`), and a discount line of a quote carries `discount_period`, stated as a rule (N months from the month supply starts), never as dates.

### Customer Portal

- `remaining_amount` on an invoice is the invoice's own amount to pay (owner decision 2026-12-19): `amount_to_pay` when credit notes were deducted on it, otherwise `amount_inc_vat`. A credit note issued against an invoice never reduces that invoice; the credit is deducted on a later invoice and shown there. Earlier documents described `remaining_amount` as `amount_inc_vat` minus `credited_amount`; a client that used it as the outstanding amount of a credited original must read the later invoice instead.
- Powers of attorney carry `validity_status` (documented as `CustomerPowerOfAttorney`). The sync endpoints document `409 POWER_OF_ATTORNEY_REFERENCE_CONFLICT`, `POWER_OF_ATTORNEY_IMMUTABLE`, `POA_ACCEPTANCE_IDENTITY_UNCERTAIN` and `POA_PDF_UNSUPPORTED_CHARACTERS`. `POST /api/v1/customer/sync` accepts the optional `power_of_attorney.validity` (same shape as the website and partner APIs); `valid_from`/`valid_to` keep working and must equal the resolved period when sent with it. Refusals are `422 POWER_OF_ATTORNEY_VALIDITY_INVALID` and `422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED`; the latter when the period has already ended (last valid day before today in Europe/Stockholm), also for a `valid_to` sent without `validity` and for the default 12-month period when neither is sent (field `power_of_attorney.accepted_at`). A retry with the same `Idempotency-Key` replays its original answer.
- Powers of attorney carry `assignment` (`supplier_switch`, `move_out` or `information_only`) with its Swedish `heading`, `portal_references` and `covered_facility_references` (the customer's facilities the power of attorney applies to). `scopes` may also contain `move_out` for a move-out power of attorney. Contracts carry `start_date_basis` (`actual`, `confirmed`, `planned` or `requested`) and `facility_reference`. `GET /api/v1/customer/contracts` accepts the optional `facility_reference` filter (`404 facility_not_found` for a facility that is not the customer's). All are additive and optional.
- An invoice where credit notes were deducted carries the additive optional `credit_deducted_amount`, `amount_to_pay` and `deducted_credit_notes` (`credit_number`, `original_invoice_number`, `amount_inc_vat`, `released`). Required fields are unchanged.

### Staff and POA archive

- No operation or schema changes.

### Partner API (its own revision)

- Not part of this documentation release; the Partner specification is generated from `lib/partner-api/openApi.ts`. A power of attorney response (`PowerOfAttorneyCreated`, the combined registration and the power of attorney read) carries `purposes`: each purpose the stored power of attorney covers, as `code` (`supplier_switch`, `move_out`, `grid_owner_data`, `current_supplier_contract`, `metering_data`) and the Swedish customer wording `text`. `transaction_type` `SWITCH` covers the switch and the information purposes; `MOVE_OUT` covers the move-out and the same information, never the switch. The optional `facility_information_lookup: true` adds metering data with either transaction type, so `MOVE_OUT` with facility lookup is accepted (`201`). The optional `power_of_attorney.validity` is refused with `422 power_of_attorney_validity_invalid`, or `422 power_of_attorney_validity_elapsed` when the period has already ended (its last valid day is before today in Europe/Stockholm; a period ending today is accepted), also for the default 12-month period (field `accepted_at`); nothing is stored.

## Release 2026-12-10.1 (documentation only)

This release corrects descriptions of behaviour that the API already has. The default wire representation stays `2026-10-09.1` and the minimum stays `2026-10-02.3`. No request, header or field becomes required, and earlier immutable documents keep their bytes.

### Website

- `POST /api/v1/website/quote` `503` distinguishes three codes. `idempotency_store_unavailable` (retryable) means no quote was calculated. `idempotency_completion_unavailable` (retryable) means the attempt finished but its result could not be stored as the receipt of the `Idempotency-Key`: either a quote was calculated and stored, or a business rejection was returned and no quote was stored. `api_contract_profile_unavailable` (not retryable) means the response profile configured on the credential is unavailable, and an operator must correct it.
- After `idempotency_completion_unavailable`, retry with the same key and payload. An identical retry within 60 seconds of the original attempt's start answers `409 idempotency_in_progress`; after that the request is processed again.
- `500 website_quote_failed` (retryable) releases the key, so the identical request may be retried with the same key. If the release cannot be confirmed, a retry answers `409 idempotency_previous_attempt_failed`; use a new key then. If marking the key failed cannot be confirmed either, a retry answers `409 idempotency_in_progress` until 60 seconds after the original start, and then the quote is calculated again.

### Customer Portal and POA archive

- The optional `x-request-id` header is documented as 1–128 characters of `A-Z a-z 0-9 . _ : -`; earlier documents said `maxLength: 200`. Other values are ignored, not rejected.
- A valid value is at most a client correlation value. It never replaces the server request id in `request_id` or in `X-Request-ID` on JSON responses. Only the Customer Portal support attachment download echoes it in `X-Request-ID`. Otherwise it is only recorded in the Gridex request log for support correlation.

### Staff

- No operation or schema changes. The versioned OpenAPI routes in the Staff document now name their own revision in the summary instead of `2026-10-04`.

## Release 2026-12-07.1 (documentation only)

The default wire representation stays `2026-10-09.1` and the minimum stays `2026-10-02.3`.

### Customer Portal

- `CustomerInvoice` gains the optional fields `credited_amount` and `remaining_amount` (number or null, including VAT, in the unit of `amount_inc_vat`). They appear on `GET /api/v1/customer/invoices`, `GET /api/v1/customer/invoices/{id}` and the invoices of the portal bundle. The required fields are unchanged. See the [Customer Portal guide](gridex-customer-portal-api.md).

### Website, Staff and POA archive

- No operation or schema changes; only the documentation revision and the versioned OpenAPI routes advance.

## Release 2026-10-09.1 (documentation only)

This release publishes the OpenAPI text for behaviour that already applies in production. Nothing has to change in an existing integration.

### Website

- `powerOfAttorney.textVersionId` must be the power-of-attorney document of the accepted legal bundle; another id returns `409 power_of_attorney_offer_version_mismatch` and nothing is stored.
- `GET /api/v1/website/public-contracts`: the `ETag` is bound to the credential's organization, customer type, channel and representation. `If-None-Match` is evaluated after authentication; responses send `Vary: Authorization`. Keep one snapshot per credential and customer type.
- `POST /api/v1/website/energy-area/resolve`: a request with only `facility_id`/`metering_point_id` returns `422 energy_area_address_required`. A postal-code centroid near a price-area boundary is provisional and never price-ready.

### Customer Portal

- Support message and attachment lists continue with `X-Gridex-Next-Cursor`. The first page without `cursor` is unchanged.
- Closure versus replay: a retry with the same `Idempotency-Key` and payload of a write that already succeeded is replayed even after the case was closed; a new write on a closed case returns `409 support_case_closed`.
- `503 idempotency_completion_uncertain`: retry with the same key and payload. `409 idempotency_reconciliation_required`: check the resource before using a new key.
- `GET /api/v1/customer/metering-values` is a bounded detail list, not a complete-month aggregate.

### Staff

- Optional `x-gridex-expected-project-ref` request header; `X-Gridex-Project-Ref` response header; `412 storage_project_mismatch` before any write.
- `Idempotency-Replayed` on every write, including staff-user invite, role change, disable and enable.
- Optional `x-gridex-query-parsing: strict` profile for list endpoints.
- `X-Request-ID` is always server-issued and equals `request_id` in the body; an inbound `x-request-id` is kept only as a separate client correlation value.

## Adopting the new optional headers and cursors

All additions are opt-in. Adopt them when convenient:

1. **Continuation cursors.** Ordinary Customer lists (for example contracts, invoices, documents, notifications, metering values and support cases) return the continuation in JSON: read `page.has_more` and `page.next_cursor`, call the same endpoint with `?cursor=<page.next_cursor>` (unchanged, opaque) and stop when `page.has_more` is `false` and `page.next_cursor` is `null`; these lists do not send `X-Gridex-Next-Cursor`. The support case message and attachment history (`GET /api/v1/customer/support/cases/{reference}`, `.../messages`, `.../attachments`) and the Partner lists that document it return `X-Gridex-Next-Cursor` instead: send it as `?cursor=<value>` and stop when the header is absent. Never build or modify a cursor; a modified or foreign cursor returns `400 invalid_cursor`.
2. **Conditional feed reads.** Store the `ETag` of `GET /api/v1/website/public-contracts` together with the snapshot for that credential and customer type, and send it as `If-None-Match`. On `304` keep the stored snapshot.
3. **Staff storage pinning.** Send `x-gridex-expected-project-ref` and compare `X-Gridex-Project-Ref` in responses. Treat `412 storage_project_mismatch` as a configuration error; nothing was executed.
4. **Strict Staff query parsing.** Send `x-gridex-query-parsing: strict` to have duplicated or non-decimal list parameters rejected with `422 invalid_field`. Recommended for new integrations.
5. **Idempotency outcomes.** Always retry a write with the same `Idempotency-Key` and payload. Use `Idempotency-Replayed` to tell a replay from a new execution.

## Breaking changes in the future

A breaking change is introduced only in a new major contract family, in parallel with V1, with at least 180 days of announced migration window and a migration section in this guide. See the [API compatibility policy](api-compatibility-policy.md).
