# Gridex Customer Portal API

## Power-of-attorney evidence and archive

The structured `power_of_attorney` consent in organization customer sync uses `ip_address` for the customer's IP recorded by the tenant backend at the original `accepted_at`; website checkout uses `powerOfAttorney.ipAddress`. Include signer identity, method and the exact accepted document/scopes. OPS generates its own stable verification number, saves the accepted text and evidence, and includes the number on every PDF page and in external request/follow-up emails. Tenant users can retrieve their own PDFs under **Fullmakter**; superadmins can filter by tenant, customer or verification number.

BankID is optional. A form click and a client-supplied `method`/metadata value do not prove BankID verification. No live BankID integration is enabled. API intake remains compatible with older payloads; external email is held when signer IP or verification evidence is missing. Completing evidence for an existing acceptance cannot change its signer, original timestamp, legal document or scopes. Existing uploaded PDFs are copied byte-for-byte into the private archive. See the [manual POA mail runbook](manual-poa-mail-runbook.md) for routing, rejections and follow-up behavior.

Current documentation: **2026-12-22.1**. Default response contract: **2026-10-09.1**.

For strict OpenAPI 3.1 tooling, use the current document or pin `2026-12-22.1`. Earlier immutable releases may describe the legacy API key with an unsupported `deprecated` field; from `2026-12-01.1` the documents use `x-deprecated` with the same authentication requirements. Earlier immutable releases are never rewritten. The legacy `x-api-key` header is accepted only before **2027-04-01 00:00 Europe/Stockholm** (`2027-03-31T22:00:00Z`); responses to such requests carry `Deprecation` and `Sunset` headers. From that instant a request that authenticates only with `x-api-key` is rejected with `401` and error code `api_key_header_retired`. Send the same key as `Authorization: Bearer <GRIDEX_API_KEY>` before then. Immutable release `2026-12-01.1` still shows the earlier announced `2027-03-31T23:59:59Z`; the cutoff above applies.

Documentation-only revisions leave the default wire contract unchanged. Business requests need no documentation-version header. An older supported representation can be pinned on the credential in OPS; the tenant does not need to copy the latest documentation to keep using the API.

You do not need to match the latest documentation revision exactly to use a supported API version. See the [compatibility policy](api-compatibility-policy.md) and the [migration guide](api-migration-guide.md).

Release 2026-10-09.1 is documentation-only: the OpenAPI document now describes support message and attachment continuation (`X-Gridex-Next-Cursor` / `cursor`), closure-versus-replay precedence, `503 idempotency_completion_uncertain`, `409 idempotency_reconciliation_required` and that metering values are a bounded detail list rather than complete-month totals. Request requirements and response fields are unchanged.

Release 2026-10-02.4 corrected the contradictory closed support-case detail schema so its existing `messages` field validates, and aligned the closed release-manifest schema with its response. Release 2026-10-04.1 adds the separate Staff API family and its manifest metadata. Integrations using 2026-10-02.3 keep their V1 business requests; credential pinning projects closed object fields where the historical schema is coherent. The contradictory support-detail validator requires its specific schema correction, as described in the compatibility policy. Earlier immutable specifications retain their original bytes and document-version headers.

The 2026-11-10.1 documentation corrects invoice detail path parameters to use the canonical public `invoice_reference` returned by invoice lists. The business response revision remains unchanged.

For `GET /api/v1/events` with `events.read`, start with an ordinary GET and follow the relative HTTP `Link` with `rel="next"` until it is absent. The link sends the opaque `cursor` and keeps the existing filters. Use the same credential and keep the filters for the whole traversal. The JSON `next_before` remains an ISO timestamp for older clients. A timestamp alone can skip other events at the same instant, so use the link when reading every event. Use either `before` or `cursor` in a request.

The 2026-10-12.1 documentation records pagination on resource envelopes and the existing `submitted_at` field on move-out results. `authenticated_user_reference` is your tenant login account/user subject. It resolves an existing active same-organization portal account; it is not a central database resource UUID and never creates an implicit email-based grant. Customer support always requires that active account binding, including on reads. Customer assertions require integer `iat`, a short permitted lifetime and a fresh `jti`.

The attachment download headers introduced by 2026-10-02.3 are retained: binary responses send `X-Gridex-Contract-Version` and `X-Request-ID`. Both the 2026-10-02.2 and 2026-10-02.3 immutable releases remain unchanged.

Use the canonical developer guide at `/developers/customer-portal-api#customer-portal` and the OpenAPI specification at `/api/v1/openapi/customer-portal-v1.json`.

Customer portal access is server-to-server. Gridex resolves the organization from the API credential and limits customer data to the verified linked customer identity. Internal database identifiers are not part of the public integration contract.

## Customer documents and pagination

`GET /api/v1/customer/documents` returns the opaque continuation in the JSON field `page.next_cursor`. Send it as the `cursor` query parameter while `page.has_more` is true, using the same linked customer.

A new traversal on the current profile uses one stable `document_reference` for each linked power of attorney. Its position follows the stored power of attorney while titles and displayed timestamps describe the visible copy. A source change updates that copy without moving the power of attorney across pages. New documents inserted ahead of an issued cursor appear in the next traversal.

Issued older cursors keep their earlier ordering and may show another physical copy during a source change. For a stable list, use the current profile, start without a cursor and replace the list once the traversal completes. An older physical reference can resolve metadata when its original source still proves the current link. A changed copy cannot inherit a download URL from that reference.

The [archived powers of attorney guide](/developers/customer-portal-api#poa-archive-heading) describes how to retrieve a verified original PDF.

## Customer support (2026-10-01.1)

The organization's own support page uses these endpoints. The same cases are handled by the organization's staff in OPS, including cases that continue over the phone.

| Method | Path | Scope |
|---|---|---|
| GET | `/api/v1/customer/support/cases` | `customer_support.read` |
| POST | `/api/v1/customer/support/cases` | `customer_support.write` |
| GET | `/api/v1/customer/support/cases/{reference}` | `customer_support.read` |
| GET | `/api/v1/customer/support/cases/{reference}/messages` | `customer_support.read` |
| POST | `/api/v1/customer/support/cases/{reference}/messages` | `customer_support.write` |

**Scopes.** `customer_support.*` must be granted explicitly. It is not implied by `customer_portal.read` or `customer_portal.write`.

**Identity.** All calls require an actively linked portal user (`x-gridex-customer-portal-user-id` / `x-gridex-auth-user-id`). A customer number or e-mail address alone is not verification: writes bound only by identifiers return `403 customer_identity_binding_required`. Reads never create or reactivate portal links.

**What the customer sees.** Only messages written by the customer, and replies a staff member explicitly sent to the customer, are returned. A call summary appears only when staff publish it, and it is marked `kind: "phone_summary"` with `author_type: "staff"`. Internal notes, phone logs and technical case events are never returned. The case status is the customer-visible vocabulary (`received`, `in_progress`, `resolved`, `closed`).

**References.** `case_reference` is an opaque public reference. It does not grant access: every lookup is bounded to the verified customer, and another customer receives `404`.

**Writes.** Both POST endpoints require `Idempotency-Key`. Text is never shortened: a `title` above 180 characters or a `message` above 8 000 characters (after trimming) returns `422 support_text_too_long` with `field` naming the field. The same key with the same payload replays the stored result. The same key with a different payload returns `409`. A case whose public status is `resolved` or `closed` accepts no new messages and returns `409 support_case_closed`; hide the reply box for both statuses. `503 idempotency_completion_uncertain` means the write may already be saved but its receipt could not be confirmed: retry with the same key and payload, never with a new key. A stored success is never turned into a failure by a later retry.

**Message history continuation.** `GET …/messages` and the case detail return the customer-visible history oldest first, at most 500 messages per response. Without `cursor` the response is the same first page as before. When later messages exist the response carries the header `X-Gridex-Next-Cursor`; call `GET …/messages?cursor=<value>` to read the next 500 (repeat until the header is absent). The response body shape is unchanged. The cursor is opaque and bound to the tenant, the verified customer and the case; a modified cursor, or one from another case, customer or tenant, returns `400 invalid_cursor`.

With the [reference client](examples/tenant-support-reference-client.mjs), read the complete history like this:

```js
let { body, nextCursor } = await support.getCasePage(caseReference)
const messages = [...body.data.messages]
while (nextCursor) {
  const page = await support.listMessages(caseReference, nextCursor)
  messages.push(...page.body.data)
  nextCursor = page.nextCursor
}
```

## Support attachments (2026-10-02.1)

| Method | Path | Scope |
|---|---|---|
| GET | `/api/v1/customer/support/cases/{reference}/attachments` | `customer_support.read` |
| POST | `/api/v1/customer/support/cases/{reference}/attachments` | `customer_support.write` |
| GET | `/api/v1/customer/support/cases/{reference}/attachments/{attachmentReference}` | `customer_support.read` |

**Upload.** Send the raw file as the request body. Do not use JSON or multipart.
- **Content-Type:** `application/pdf`, `image/png` or `image/jpeg`.
- **Size:** at most 4 MB.
- **Headers:** `Idempotency-Key` is required. `X-File-Name` (URL-encoded) is optional.
- **Name and type:** the real file type is detected from the bytes, and the file name is sanitized. The name's extension always matches the detected type.
- **Limit:** at most 20 attachments per customer per 24 hours (`429`).
- **Resolved or closed case:** a new upload on a case whose public status is `resolved` or `closed` returns `409 support_case_closed`. Precedence: authentication, scope and case ownership are always checked first; then a retry with the same `Idempotency-Key` and the same bytes of an upload that already succeeded replays the original `201` result (`Idempotency-Replayed: true`, no new file) even if the case was closed in between. The same key with different bytes returns `409`.
- **Retrying an upload:** the stored request is identified by the case reference, the file bytes, `Content-Type` and the decoded `X-File-Name`. A retry with the same `Idempotency-Key` must resend the same bytes and the same `Content-Type`, and either the same `X-File-Name` or none if the first call sent none. Changing or adding the file name under the same key returns `409 idempotency_conflict`; use a new key for a different upload. For example:

  ```http
  POST /api/v1/customer/support/cases/{reference}/attachments
  Content-Type: application/pdf
  Idempotency-Key: 6f1d1e1c-upload-1
  X-File-Name: invoice-question.pdf

  <raw PDF bytes>
  ```

  Repeat exactly this request (headers and bytes) to retry.

**Quarantine.** Every file is stored privately and starts quarantined. It is released only after a content check:
- the real type must be one of PDF, PNG or JPEG;
- PDFs must contain no active content (JavaScript, launch or submit actions, embedded files, XFA);
- PDFs must not be truncated.

A rejected file returns `422 attachment_rejected` and is never served. This is a content check, not an antivirus scan.

**List continuation.** The list returns released attachments oldest first, at most 100 per response. Without `cursor` the response is the same first page as before. When more exist the response carries `X-Gridex-Next-Cursor`; send it as `?cursor=` to continue. The cursor is bound to the tenant, customer and case; invalid or foreign cursors return `400 invalid_cursor`.

**What the customer sees.** The list and download endpoints return only released attachments that are visible to the customer: the customer's own uploads, and files staff explicitly shared with the customer. Internal staff files are never returned.

**Download.** Files are served as `Content-Disposition: attachment` with `nosniff` and a sandboxing CSP. `X-Gridex-Sha256` carries the hash, which is re-verified on every download. A file whose stored bytes no longer match the hash is refused with `409`.


**Per-customer quotas.** In addition to the API client's rate limit, each end customer has two support quotas. Above either one the API returns `429 support_quota_exceeded`:
- **New cases:** `POST …/support/cases` is checked against at most 50 new support cases per 24 hours. Opening a case is not checked against the hourly message limit, so its first message is accepted even when that limit is already reached.
- **Follow-up messages:** `POST …/support/cases/{reference}/messages` is checked against at most 150 customer messages in the last hour. Every customer message counts, including the first message of each new case.
- **Retrying after `429`:** a quota refusal writes nothing. A refused follow-up message carries `Retry-After` (seconds) and can be retried later with the same `Idempotency-Key` and payload. Retrying an `Idempotency-Key` that already created a case is never refused by the quota.

**Verified customer login (optional, per tenant).** A tenant can let Gridex verify the end customer's login itself (OPS → Inställningar → Kundinloggning). The tenant server then sends the login's signed assertion in `x-gridex-customer-assertion`:
- Format: compact JWS signed with RS256, PS256 or ES256 (`none` and HS* are rejected).
- Claims: `iss` and `aud` as shown in OPS (both are specific to the tenant; for own-login keys `iss=gridex-tenant:<company id>` and `aud=gridex-customer-api:<company id>`), `sub` = the linked portal user id, `exp` at most 15 minutes after `iat`, and a unique `jti` (each assertion is accepted once). Optional `amr`/`acr` records the login method (for example BankID).
- Keys: an OIDC provider's published JWKS, or the tenant's own public key (generated in the browser; the private key never reaches Gridex).
- Rollout: "Logga bara" accepts calls and logs `customer_assertion_would_reject`; "Kräv verifierad kund" returns `403 customer_assertion_required` or `403 customer_assertion_invalid`. Tenants without a configuration are unaffected.

**Side effects.** Opening a support case does not stop billing, onboarding, metering requests or switches.

**Reference client.** `docs/examples/tenant-support-reference-client.mjs` is a synthetic, server-side reference integration for the support page. It is tested end to end against the mounted routes. It requires an explicit `GRIDEX_API_BASE_URL` (there is no production default) and starts with a read-only `listCases` check; opening a synthetic case needs the separate `--open-synthetic-case` flag. Create the `Idempotency-Key` once before the first write and reuse it with the unchanged body on every retry (`openCaseWithRetry`). When the organization requires signed customer assertions, pass `customerAssertion`; it is called for every attempt, so each retry carries a new assertion and `jti` while key and body stay the same. Errors keep `status`, `requestId` and `retryAfterSeconds` even when a gateway returns a non-JSON body (`transport: true`); structured API errors also carry `code` and `retryable`.

## Profile and facility address updates (behaviour clarification, 2026-10-09)

`POST /api/v1/customer/profile-update` (`customer_contact.write` and/or `customer_facility_data.write`). Request and response shapes are unchanged; this section documents the runtime semantics.

**Validation before mutation.** Every referenced resource is resolved before anything is written. A `facility_data.facility_reference` that does not belong to the verified customer returns `404 resource_not_found` and the `profile` part of the same call is not applied. Later database failures are not covered by a cross-resource transaction: the profile part commits in its own transaction, and `address_result` reports the facility outcome.

**Patch semantics.** Omitted profile fields stay untouched. `facility_data.address` is the complete physical address (street, postal code, city, optional country and apartment number). `care_of` is an informational recipient line; when it is omitted or empty the stored value is kept.

**Same physical address.** The physical identity of a facility address excludes `care_of`. Sending the same physical address returns `address_result.status: "unchanged"`; a changed `care_of` is still saved and audited, and `address_result.reason` is then `care_of_updated` (additive field value). Grid owner, routing and verification are not invalidated by a `care_of` change. A same-address submission from the customer portal never replaces a stronger stored source (for example a grid-owner verified address); only the receipt time is updated.

**Conflicts.** A different physical address for a facility whose address is verified by a stronger source returns `address_result.status: "conflict"` with `reason: "verified_address_conflict"`, and the completion is `submitted` for staff review instead of `accepted`. The same decision is repeated atomically when the address is committed, so a verification that lands concurrently still yields a conflict rather than an overwrite.

## Related Partner API pricing and location semantics (2026-10-09)

Documented in the Partner runtime specification (`/api/partner/v1/openapi.json`); response shapes are unchanged.

- **Spot vs. customer quote.** `GET /api/partner/v1/price/current` returns the bare market spot interval (ex VAT, no supplier or grid fees). `POST /api/partner/v1/price` returns a total customer price estimate for the credential's default offer, calculated by the Gridex pricing engine.
- **Channel.** The Partner API selects and quotes offers published on the API channel only. API-only offers are quotable; Website-only offers are never used by the Partner API.
- **Assurance.** `location.status: "resolved"` and `verified: true` require usable price-area assurance. Identifiers behind stale or unverified geodata are provisional (`status: "partial"`, `verified: false`, warning `location_identifiers_provisional`) and never produce a price. `grid_owner.verified` is geographic identity, not Ediel routing readiness.

## Invoice ordering

The two invoice reads use different orders. `GET /api/v1/customer/invoices` is paginated by when the invoice was created: `created_at` descending, with a stable server-side tie-breaker for equal timestamps (not `invoice_reference`), so a cursor walk neither repeats nor skips invoices. The `invoices` section of `GET /api/v1/customer/portal-bundle` returns at most 100 invoices by billing period: `period_start` descending, invoices without a period last. The orders differ when an invoice for an older period is created later, for example after an import or a correction. Sort on the returned fields in your portal if both views must show the same invoice first.

## Metering values and month totals

`metering_values` in the portal bundle and `GET /api/v1/customer/metering-values` are bounded detail lists of the latest values. Do not sum a detail page into a month total: a complete month of hourly values has 672–745 intervals per metering point, depending on month length, leap year and Europe/Stockholm daylight-saving transitions; quarter-hour data has four times as many. The OPS-hosted customer portal computes its month cards with a native aggregation over the complete Europe/Stockholm calendar month, bounded to the tenant and the verified customer, counting only the current revision of each value (corrected values are never counted twice) and only gross consumption. A month with missing intervals is shown as incomplete instead of as a complete total.

From documentation `2026-12-10.1`, the optional client `x-request-id` header is documented as the server treats it. Only 1–128 characters of `A-Z`, `a-z`, `0-9`, `.`, `_`, `:` and `-` are kept; any other value, including a longer one, does not reject the request and is ignored. A valid value is at most a client correlation value and never replaces the server request id: `request_id` in every JSON body (including errors) and `X-Request-ID` on JSON responses are always issued by the server. Only the binary support attachment download (`GET /api/v1/customer/support/cases/{reference}/attachments/{attachmentReference}`) returns a valid value in `X-Request-ID` (otherwise a server-issued UUID). Elsewhere it is only recorded for support correlation in the Gridex request log, where it can differ from the returned `request_id`. Earlier immutable releases still show `maxLength: 200`; the rule above applies.

From documentation `2026-12-07.1`, every invoice (`GET /api/v1/customer/invoices`, `GET /api/v1/customer/invoices/{id}` and the invoices of the portal bundle) also carries `credited_amount` and `remaining_amount`, including VAT and in the same unit as `amount_inc_vat`. `credited_amount` is the sum of issued credit notes against the invoice (0 when nothing has been credited); `remaining_amount` is `amount_inc_vat` minus `credited_amount`, never below 0 (equal to `amount_inc_vat` without credit, 0 after a full credit). Both are null only while the credit read model is unavailable. Existing fields keep their meaning: `amount_inc_vat` is still the original invoice total.

From documentation `2026-12-19.1` (owner decision 2026-12-19), `remaining_amount` is the invoice's own amount to pay: `amount_to_pay` when credit notes were deducted on the invoice, otherwise `amount_inc_vat`. A credit note issued against an invoice never reduces that invoice; the credit is deducted on a later invoice of the customer and shown there. `credited_amount` on the original still shows what was credited against it. An invoice where credit notes were deducted also carries the additive optional fields `credit_deducted_amount` (the deducted amount including VAT), `amount_to_pay` (what the customer is asked to pay, never below 0) and `deducted_credit_notes` (`credit_number`, `original_invoice_number`, `amount_inc_vat` and `released`, true when the invoice was cancelled and the deduction moved to a later invoice). Invoices without deductions do not carry these fields. Clients that computed an outstanding amount from `remaining_amount` on the original invoice must use the later invoice's `amount_to_pay` instead.

From documentation `2026-12-19.1`, each item of `GET /api/v1/customer/powers-of-attorney` is documented as `CustomerPowerOfAttorney` and carries `validity_status` (`valid`, `upcoming`, `expired`, `revoked`, `replaced`, `not_yet_valid`, `awaiting_signature` or `missing`; null when the read cannot prove the acceptance), the same rule as the staff views. The sync endpoints document their power-of-attorney conflicts: `409 POWER_OF_ATTORNEY_REFERENCE_CONFLICT`, `409 POWER_OF_ATTORNEY_IMMUTABLE`, and `409 POA_ACCEPTANCE_IDENTITY_UNCERTAIN` / `409 POA_PDF_UNSUPPORTED_CHARACTERS` when the signed power of attorney is stored but its PDF cannot be archived until staff resolve it. `POST /api/v1/customer/sync` also accepts the optional `power_of_attorney.validity` of the website and partner APIs (`CustomerSyncPowerOfAttorneyValidityInput`: `starts`, `start_date`, `ends`, `months`, `end_date`), judged against the Stockholm day of `accepted_at`. The stored period is the resolved one. `valid_from` and `valid_to` keep working; sent together with `validity` they must equal the resolved period. An invalid or disagreeing choice returns `422 POWER_OF_ATTORNEY_VALIDITY_INVALID`, a period that has already ended (its last valid day is before today in Europe/Stockholm; a period ending today is accepted) `422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED` (field `power_of_attorney.validity`, or `power_of_attorney.valid_to` when that day was sent as `valid_to` without `validity`, or `power_of_attorney.accepted_at` when neither was sent and the default 12-month period from the acceptance day has ended), and nothing in the request is stored. A retry with the same `Idempotency-Key` gets its original answer even after the period has ended; a new request is refused.

From documentation `2026-12-19.1` (owner decisions 2026-12-19, AVT-087/089/090/100), the customer read models carry these additive optional fields. Required fields are unchanged; ignore fields and enum values you do not know.

- Each power of attorney (`GET /api/v1/customer/powers-of-attorney` and the powers of attorney of `GET /api/v1/customer/portal-bundle`) carries `assignment`: what the power of attorney is for, from the signed scopes (the scope before signing): `supplier_switch`, `move_out` or `information_only`. It is absent when the scopes name no purpose. With it comes `heading`, the Swedish heading to show: `Fullmakt för leverantörsbyte`, `Fullmakt för utflyttning` or `Fullmakt för inhämtning av uppgifter`.
- `portal_references` (`contract_reference`, `facility_reference`) on a power of attorney, and on the applications of the portal bundle, are the stored references the same contract and facility have elsewhere in this API: `data[].contract_reference` of `GET /api/v1/customer/contracts` and `customer_contract_reference` of `POST /api/v1/customer/move-out`, and `data[].facility_reference` of `GET /api/v1/customer/sites`. Each is null when the resource is not linked.
- `covered_facility_references` on a power of attorney lists the customer's facilities (`data[].facility_reference` of `GET /api/v1/customer/sites`) it applies to: its own facility when it is bound to one, otherwise every facility of the customer in the organization. Each use is still bound to one facility.
- `scopes` on a signed power of attorney lists the signed scopes Gridex shows: `supplier_switch`, `facility_information_lookup` and, for a move-out power of attorney, `move_out` (additive value). Other stored values are never shown.
- Each contract carries `start_date_basis`, which date `start_date` is: `actual` (supply started), `confirmed` (start confirmed), `planned` (agreed start) or `requested` (only requested, not yet confirmed). It is absent when `start_date` is null. `facility_reference` is the facility the contract is for (`data[].facility_reference` of `GET /api/v1/customer/sites`), null when the contract names no facility of the customer.
- `GET /api/v1/customer/contracts` accepts the optional `facility_reference` query filter: only the contracts of that facility, paged the same way. Use `data[].facility_reference` of `GET /api/v1/customer/sites` or the `facility_reference` of the website application answer. A facility that is not the verified customer's returns `404 facility_not_found`. Send the same filter with the cursor.
- In the portal bundle the references are linked only when contracts and sites were both read.

From documentation `2026-12-22.1`, an invoice that replaces an invoice credited in full (for example after a wrong price) carries `replaces_invoice_number`, and the credited invoice carries `replaced_by_invoice_numbers` once the new invoices are issued. Both are optional and absent on other invoices.

From documentation `2026-12-22.1`, each contract also carries `notice_days`: the notice period in days, when the contract states it in days. `notice_months` is then null or 0.

If a request carries several customer identifiers, all of them must belong to the same customer. Otherwise the answer is `409 customer_identifier_conflict` and nothing is read or changed.

**Kundinloggning krävs för nya bolag.** Nya bolag måste ha ställt in kundinloggning innan kundens uppgifter kan läsas. Saknas den blir svaret `503 customer_assertion_configuration_required`. Försök inte igen. Be bolaget att ställa in kundinloggningen först.

**Kundens betalsätt finns inte i kundens API.** Kunden väljer betalsätt inloggad på Mina sidor, och personal ändrar det via personalens API. Ett val av betalsätt är kundens eget beslut och autogiro kräver kundens medgivande. En API-nyckel visar vilket bolag som anropar, men inte att det är kunden själv som har valt. Länka därför till Mina sidor.

From documentation `2026-12-01.2`, `GET /api/v1/customer/metering-values` accepts an optional `direction` filter (`consumption`, `production`, `net_consumption` or `net_production`). Without it every stored direction is returned, exactly as before; send `direction=consumption` to read the gross consumption series that the month cards use. Keep the same `direction` for every page; a cursor from another direction returns 400, and any other value returns 422 `invalid_direction`. `facility_id` must contain 18 digits (422 `invalid_facility_id`), and `from`/`to` must be valid ISO dates or timestamps in order (422 `invalid_date` / `invalid_date_range`).
