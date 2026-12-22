# Gridex Website Integration API

Current documentation: **2026-12-22.1**. Default response contract: **2026-10-09.1**.

For strict OpenAPI 3.1 tooling, use the current document or pin `2026-12-22.1`. Earlier immutable releases may describe the legacy API key with an unsupported `deprecated` field; from `2026-12-01.1` the documents use `x-deprecated` with the same authentication requirements. Earlier immutable releases are never rewritten.

Documentation revisions describe the API and never require matching version headers on business requests. A newer documentation copy does not change the supported V1 response representation. Gridex can pin an older supported representation on the credential; see [API compatibility policy](api-compatibility-policy.md).

You do not need to match the latest documentation revision exactly to use a supported API version. See the [compatibility policy](api-compatibility-policy.md) and the [migration guide](api-migration-guide.md).

Release 2026-10-09.1 is documentation-only: the OpenAPI document now describes `textVersionId` exactness (`409 power_of_attorney_offer_version_mismatch`), the `ETag` / `If-None-Match` / `Vary: Authorization` semantics of the offer feed, `422 energy_area_address_required` and provisional postal-code centroids. Request requirements and response fields are unchanged; integrations built for 2026-10-02.3 or 2026-10-04.1 keep working without changes.

Release 2026-10-04.1 adds the separate Staff API family and its manifest metadata. Website request requirements and business response fields remain unchanged from 2026-10-02.4; existing immutable specifications retain their original bytes.

The canonical human-readable documentation is served at `/developers/customer-portal-api`. The machine-readable website contract is published at `/api/v1/openapi/website-integration-v1.json`.

## Responsibilities

**Gridex platform** owns published electricity offers, authoritative pricing and settlement rules, legal document versions, application processing and downstream electricity-market operations.

**Your integration** owns the customer experience, presentation, customer-entered data, controlled retries and secure handling of the API credential.

The API credential determines the organization and permissions. Integrations send public business data and public references only; internal platform identifiers are not part of the website contract.

## Production endpoints

Base URL: `https://app.gridex.se`

Use `Authorization: Bearer <GRIDEX_API_KEY>` for authenticated calls. The legacy `x-api-key` header is accepted only before **2027-04-01 00:00 Europe/Stockholm** (`2027-03-31T22:00:00Z`); responses to such requests carry `Deprecation` and `Sunset` headers. From that instant a request that authenticates only with `x-api-key` is rejected with `401` and error code `api_key_header_retired`. Send the same key as `Authorization: Bearer <GRIDEX_API_KEY>` before then. Immutable release `2026-12-01.1` still shows the earlier announced `2027-03-31T23:59:59Z`; the cutoff above applies. Keep the credential server-side and never expose it in browser JavaScript, logs, analytics, URLs, screenshots or client-side error messages.

## Recommended checkout flow

Use the API in this order:

1. `GET /api/v1/website/public-contracts` — load the currently published offers and their public references.
2. `POST /api/v1/website/energy-area/resolve` — resolve the Swedish price area, `SE1`–`SE4`, for pricing.
3. `GET /api/v1/website/legal-bundle` — retrieve the exact legal documents and versions that must be accepted.
4. `POST /api/v1/website/quote` — create the authoritative checkout quote from the selected published offer.
5. `POST /api/v1/website/quote/validate` — validate the accepted quote before final submission when the checkout flow requires a fresh integrity check.
6. `POST /api/v1/website/customer-applications` — submit the accepted offer, quote, legal evidence, customer data and site data.
7. `GET /api/v1/website/customer-applications/{application_number}` — follow the authoritative application and downstream processing status.

Persist the public offer, quote and application references returned by Gridex. Do not reconstruct them client-side.

## Price-area and grid-owner boundary

`POST /api/v1/website/energy-area/resolve` is a **website pricing endpoint**. Its public responsibility is to resolve the applicable Swedish price area for the checkout experience.

A website integration must not treat a postcode result, coordinate, candidate owner or other provisional geography as authority for an external grid-owner operation. Canonical grid-area and grid-owner determination after intake is handled internally by Gridex and can use additional verification without changing the public website contract.

Send a full address (`street` + `city`), a `postal_code` or a `grid_area_code`. `facility_id` and `metering_point_id` are accepted only as references stored with the request; they never resolve a price area on their own. A request that contains only those identifiers is rejected with `422` and error code `energy_area_address_required`.

A postal-code centroid that lies close to a price-area boundary is never returned as price-ready; send a full address in that case.

This separation keeps checkout fast while preventing a provisional website lookup from becoming an external-send routing decision.

Invoicing never re-resolves the price area. Billing uses the locked `price_area` from the quote/contract price snapshot, and the database also rejects direct writes of a billing underlay whose price area is missing or differs from that snapshot (`billing_contract_price_area_missing`, `billing_underlay_price_area_mismatch`).

## Idempotency and retries

Use stable idempotency keys for logical write operations. Send a stable `Idempotency-Key` on every endpoint documented as idempotent, especially quote creation and customer-application submission. Reuse the same key only when retrying the same logical operation with the same intent.

For network failures or retryable server responses, retry with bounded exponential backoff and preserve the original idempotency key. Do not automatically retry validation errors or other responses explicitly marked non-retryable.

From documentation `2026-12-19.1`, `POST /api/v1/website/quote` accepts the optional `early_start_requested` (default `false`) and returns `earliest_start`: a consumer who has not asked for an early start is supplied from the day after the 14-day withdrawal period counted from signing today (lag 2005:59 2 kap. 15 §), never earlier than the market lead time. `early_start_requested` is not the consent itself; the consent is given at signing. Published offers carry the discount period (`discount.duration_months`, `discount.period_text`), and a discount line of a quote carries `discount_period` stated as a rule (N months from the month supply starts), never as dates. An electricity contract has no invoice fee (9 kap. 27 § ellagen), so no such line appears.

From documentation `2026-12-19.1`, `powerOfAttorney` in `POST /api/v1/website/customer-applications` accepts an optional `validity` object (`starts` `on_signing`|`fixed_date`, `start_date`, `ends` `months`|`end_date`, `months` 1–36, `end_date`). Without it the power of attorney is valid from the acceptance day for 12 months, through the day before the same date. The server validates the choice: `422 power_of_attorney_validity_invalid`, or `422 power_of_attorney_validity_elapsed` when the period has already ended (its last valid day is before today in Europe/Stockholm; a period ending today is accepted), field `powerOfAttorney.validity`, and nothing is stored. Without `validity` the default period is refused the same way when it has already ended (field `powerOfAttorney.acceptedAt`). A retry with the same `Idempotency-Key` gets its original answer even after the period has ended; a new request is refused. The response's `power_of_attorney` carries the stored `valid_from` and `valid_until` once the period is stored. `409 poa_acceptance_identity_uncertain` or `409 poa_pdf_unsupported_characters` (`action: manual_review_required`) mean the signed power of attorney is stored but its PDF cannot be archived until staff resolve it; an identical retry cannot succeed before that.

From documentation `2026-12-19.1` (AVT-087/091), the customer application answer carries two additive optional objects. `portal_references` (`contract_reference`, `facility_reference`) are the stored references the same contract and facility have in the Customer Portal API: `data[].contract_reference` of `GET /api/v1/customer/contracts` and `customer_contract_reference` of `POST /api/v1/customer/move-out`, and `data[].facility_reference` of `GET /api/v1/customer/sites`; each is null when the resource is not linked. The answer's `facility_reference` can be sent as the `facility_reference` filter of `GET /api/v1/customer/contracts`. `grid_agreement.status` is `customer_declared` when the request sent the optional `grid_agreement_holder: true` (the customer declares that they hold, or at the same time get, the grid agreement for the facility), otherwise `not_declared`. The declaration is stored as evidence before the signature; the grid owner's review of the switch remains the authority, and nothing is blocked without it.

From documentation `2026-12-10.1`, `POST /api/v1/website/quote` documents its retry outcomes. `503 idempotency_store_unavailable` means no quote was calculated. `503 idempotency_completion_unavailable` means the attempt finished but its result could not be stored as the key's receipt: either the quote was calculated and stored, or the request was refused as a business rejection and no quote was stored. Retry with the same key and payload; an identical retry within 60 seconds of the original attempt's start answers `409 idempotency_in_progress`, and after that the request is processed again. `503 api_contract_profile_unavailable` (not retryable) means the response profile configured on your credential is unavailable; the request was refused before any quote execution and needs a Gridex operator correction. `500 website_quote_failed` releases the key, so the identical request may be retried with the same key. If that release cannot be confirmed, a retry with the key answers `409 idempotency_previous_attempt_failed`; then use a new key. If marking the key failed cannot be confirmed either, an identical retry answers `409 idempotency_in_progress` until 60 seconds after the original attempt started, and after that the quote is calculated again.

An application never gives its login access to a customer that already existed. When `POST /api/v1/website/customer-applications` is linked to such a customer and the login (`auth_user_id`/`customer_portal_user_id`, or `external_customer_id` when no login is sent) is not already actively linked to that customer, the application is accepted as usual (`200`, same fields), `customer_number` and `contract_number` (also in `checkout.agreement`) are `null` and `warnings` contains `customer_portal_access_pending_review`. The same `null` values are returned by the application status and sent in the application and supplier-switch webhooks until the supplier's staff have approved the login; do not show customer data for that login and do not derive a customer number from other fields. New customers and logins that are already linked are not affected. A facility that the application itself added does not count as an identity factor in `POST /api/v1/customer-portal/sync` before the approval.

Record the Gridex `request_id` and your own correlation identifier for troubleshooting. Do not log API credentials, identity numbers or unnecessary personal data.

## Conditional requests for public contracts

`GET /api/v1/website/public-contracts` returns an `ETag`. Send it back in `If-None-Match` to receive `304 Not Modified` when nothing changed.

- The ETag identifies the representation for exactly your credential's organization, the requested `customer_type`, the channel, the selected V1 contract profile and the server's representation revision. A release that changes the response body for the same publication produces a new ETag, so an old body is never confirmed with `304`. A documentation-only release does not change it.
- Matching follows RFC 9110 for GET: weak comparison (`W/"…"` matches the same tag), comma-separated lists and `*` are supported.
- `If-None-Match` is evaluated only after authentication and scope checks; an invalid credential gets the normal error, never `304`.
- Responses are `Cache-Control: private, no-store` with `Vary: Authorization`. Keep your own verified snapshot per organization; never reuse a snapshot or ETag across organizations or customer types. Validate the organization reference, count and feed state on every `200`.

## Pricing acceptance and settlement

The `settlement` object on a website quote is the canonical interpretation of what the customer accepts:

- `fixed_price` — the energy price is locked at signup. The invoice still uses actual metered consumption, so the total amount can vary with kWh.
- `market_monthly` — final energy settlement uses actual metered monthly consumption and the authoritative market price for the billing period.
- `market_hourly` — final settlement uses actual hourly consumption and the applicable hourly market prices.
- `market_quarter_hour` — final settlement uses actual 15-minute consumption and the applicable quarter-hour market prices.
- `portfolio` — final settlement uses the authoritative portfolio settlement for the period and actual metered consumption.
- `mixed` — each published component is settled according to its configured pricing source and resolution.

For every non-fixed model, checkout market data is **indicative preview/audit evidence only**. It does not become the future invoice market price. Agreed markups, fees, taxes and other immutable commercial components remain part of the accepted contract.

### Pricing components and website visibility

`calculation_components` is the authoritative calculation set. Every applicable calculated component must remain in that set even when the website chooses not to render the component as a separate row.

`website_visibility=hidden` controls presentation only. It does not remove a fee, markup, tax or other applicable component from the Gridex calculation. Dolda komponenter filtreras inte bort från den auktoritativa beräkningen; an integration must never recalculate the contract by using only the visible/display subset.

Use `display_components` and the component visibility metadata for presentation. Use the authoritative quote totals and complete calculation data for acceptance, reconciliation and later audit.

`pricing.price_per_kwh_ore` in a quote always excludes VAT (`pricing.price_per_kwh_includes_vat: false`). `pricing.price_per_kwh_scope` states what it contains and `pricing.price_per_kwh_description` says the same in Swedish: `fixed_energy_price` and `fixed_share_energy_price` are the energy price only, without markup and fees; `production_compensation` is the compensation before deductions; `energy_and_per_kwh_fees` includes markup, fees and discounts per kWh but no amounts in kronor; `estimated_monthly_total` is the whole month divided by the consumption. Show consumers a price including VAT, for example `estimate.monthly_inc_vat`.

A quote for several sites (`site_count` above 1) counts monthly fees, one-time fees and discounts in kronor once per site. A customer application creates one contract for one site: create one quote with `site_count` 1 and submit one application per site, otherwise the application is refused with `422 one_application_per_site_required`. A quote or application for an offer that the supplier must publish again is refused with `409 offer_republish_required`.

`vat_rate` is a decimal fraction: `0.25` means 25%. `vat_rate_percent`, when present, is the corresponding percentage (`25`). Newly authored standard consumption prices use 25% VAT. Explicit production or exempt treatment and frozen historical prices retain their recorded rate; do not replace an accepted rate with a current default.

`valid_until` remains in V1-compatible quote payloads as compatibility and immutable audit metadata. Gridex does not expire a customer-visible website quote merely because wall-clock time passes. Explicit revocation, integrity mismatch or a commercially unavailable or withdrawn offer can still block submission.

`valid_to` on a published price option or area price is a commercial validity boundary. `null` means no commercial end date is configured.

Public `market_reference` contains public pricing evidence only. Internal source-row identifiers are never part of the public contract.

## Legal acceptance, identity and power of attorney

When a published agreement requires power of attorney, send the structured `powerOfAttorney` object documented by the canonical developer guide and OpenAPI contract.

For automated external POA email, your backend must send the customer's actual IP captured at acceptance as `powerOfAttorney.ipAddress`, with the original `acceptedAt`, signer identity, method, exact document and scopes. Read the IP from a trusted proxy/server chain; do not accept an arbitrary browser-supplied header or substitute your integration server's IP. Gridex records the API caller separately. Existing optional request fields remain optional for intake compatibility; missing signer IP blocks external mail, rather than invalidating the application.

Gridex generates and persists a stable verification number for the consent. The number appears in the email and on every page of the generated PDF, together with the POA reference and actual captured evidence. A form click is recorded as electronic acceptance, not verified BankID. Setting `method: bankid` or adding client metadata cannot attest a BankID signature; a future BankID integration needs server-verified provider completion. No BankID service is enabled by this change. IP plus a verification number does not guarantee that every counterparty will accept the POA.

Keep the original payload and `Idempotency-Key` for retries; a changed payload remains a conflict. A replay of the same consent completes missing internal evidence/archive work without creating another POA. A different signer, scope, legal document or consent timestamp requires a new consent. Your organization can open/download its own documents in **Fullmakter**. Authorized platform administrators can filter by organization, customer and verification number. Uploaded PDFs retain their original bytes when archived; your organization must supply an original whose signature and page verification evidence meets the counterparty requirements. The public externally_sendable marker does not bypass delivery-time checks for signer IP, organization number, recipient or a valid archive.

Bind acceptance to the authoritative legal text through `textVersionId`. It must be the `primary_document_id` of the `power_of_attorney` requirement in the same accepted legal bundle as `offer_reference`, or be omitted so Gridex binds that document. Another document id returns `409 power_of_attorney_offer_version_mismatch` and nothing is stored; the database enforces the same rule. The legal document version is unrelated to the API documentation revision: integrations do not need to follow documentation releases, but the signed legal document must match exactly. Do not submit client-authored legal text as the contractual source. The resulting public `power_of_attorney` block exposes `externally_sendable` so the integration can distinguish a complete authorization from one that still requires customer completion.

During migration from older website integrations, accepted customer-identity aliases can include `personal_identity_number` and `organisationsnummer`. These are transitional compatibility aliases; new implementations should use the canonical customer fields defined by the current OpenAPI specification rather than inventing additional aliases.

Transitional public aliases may remain documented for migration compatibility, but new integrations should use the canonical fields from the current OpenAPI specification.

Swedish identity numbers are validated before anything is stored. `customer.personal_number` must be a real personnummer or samordningsnummer (valid date and check digit) as 10 or 12 digits, with or without `-` or `+`; otherwise the request is rejected with `422` and error code `personal_number_invalid`. `customer.org_number` must be a valid organisationsnummer (a sole trader may send the owner's personnummer); otherwise the request is rejected with `422` and error code `org_number_invalid`. Both errors name the field in `field` and are not retryable: correct the value and submit again. Accepted values are normalized, so `811218-9876` and `198112189876` identify the same customer; a 10-digit personnummer gets its century from the birth date, and the `+` separator marks a person aged 100 or more.

For newly signed qualifying private distance agreements, Gridex stores `withdrawal_deadline_at` at the end of the fourteenth calendar day after the acceptance date in Europe/Stockholm. Use the returned stored timestamp; previously frozen agreements retain their recorded deadline. Confirmation delivery does not change that deadline.

## Före avtalet: vad kunden ska se (på svenska)

Från dokumentation `2026-12-22.1`. Lagen kräver att kunden får tydlig information innan hen beställer. Gridex skickar därför färdiga texter i offerten.

1. **Skapa offerten.** Svaret från `POST /api/v1/website/quote` har fältet `pre_contract_information`. Där finns bolagets uppgifter (`company`), sammanfattningen av avtalet (`summary`), information om fast pris (`fixed_price_information`), ångerrätten med blankett (`withdrawal`) och knappens text (`button_text`).
2. **Visa allt för kunden.** Visa `summary.key_terms` precis ovanför knappen. För privatkunder är alla priser inklusive moms (`prices_include_vat: true`). För företag är de exklusive moms.
3. **Använda rätt knapptext.** Knappen ska ha exakt texten i `button_text`: "Teckna elavtal med betalningsskyldighet".
4. **Intyga att kunden såg informationen.** Skicka detta i `POST /api/v1/website/customer-applications`:

```json
{
  "pre_contract_information": {
    "shown": true,
    "sha256": "<pre_contract_information.sha256 från offerten>",
    "button_text": "Teckna elavtal med betalningsskyldighet",
    "shown_at": "2026-12-22T10:15:00+01:00"
  }
}
```

**Saknas intyget blir avtalet inte bindande.** Ansökan tas ändå emot. Svaret har `contract_signature.status: customer_signature_required` och `next_step: sign_contract`. Gridex mejlar kunden en länk där kunden läser och signerar avtalet. Länken gäller i 14 dagar. Inget leverantörsbyte startar innan kunden har signerat.

`contract_signature.reason` säger varför: `not_available` (offerten saknar informationen), `not_stated` (inget intyg skickades), `other_information` (fel `sha256`), `other_button` (fel knapptext), `invalid_time` (`shown_at` saknas eller ligger efter kundens godkännande) eller `identity_not_confirmed` (uppgifterna matchar en befintlig kund, men den som ansöker är inte inloggad som kunden; länken skickas då till e-postadressen som redan finns på kunden, aldrig till adressen i ansökan).

Är listan `missing_company_details` inte tom saknar elbolaget uppgifter om sig självt, till exempel telefonnummer. Elbolaget fyller i dem i Gridex under bolagets inställningar.

### Kunden vet inte sitt anläggnings-id

`site.facility_id`, `metering_point.metering_point_id` och `site.grid_area_code` är frivilliga. Skickar du varken anläggnings-id eller mätpunkts-id måste kunden signera en fullmakt (`powerOfAttorney`). Gridex hämtar då uppgifterna från nätägaren och ansökan går vidare. Utan fullmakt blir svaret `422 power_of_attorney_missing`. Skickar du ett id kontrolleras längd och kontrollsiffra: fel ger `422 invalid_facility_id` eller `422 invalid_metering_point_id` och `field` visar vilket fält det gäller. Rätta numret eller utelämna fältet.

Gridex behöver ändå kunna ta fram elområdet från adressen. Utan elområde går det inte att räkna ut ett pris.

### Ångerlänk på bolagets egen webbplats

Den som tecknar avtal på nätet ska kunna ångra avtalet på nätet. Lägg en tydlig länk med texten "Ångra avtalet här" på webbplatsen och låt den gå till Mina sidor, där kunden loggar in och ångrar under Avtal. Kunden får också en personlig ångerlänk i mejlet efter signeringen. Den länken gäller bara kundens eget avtal och kan inte skapas via API. Skriv aldrig in den på webbplatsen.

### Prisfält som är lätta att blanda ihop

- Priserna i avtalslistan (`price_options`) är alltid exklusive moms: `prices_include_vat: false`. `vat_rate` är momsen som decimaltal, `0.25` är 25 %.
- `notice_days` är uppsägningstiden i dagar när erbjudandet anger dagar. Annars är fältet `null` och `notice_months` gäller.
- `pricing.price_per_kwh_ore` i offerten är alltid exklusive moms. `price_per_kwh_scope` säger vad som ingår och `price_per_kwh_description` säger samma sak i klartext.

## Asynchronous processing

A successful customer-application response confirms what the response explicitly states; it does not imply that every downstream market operation has already completed.

Persist the public application reference and follow the documented `next_step`, `next_action`, checkout state and application-status endpoint. `automatic_processing` means Gridex has accepted responsibility for the continuation. Supplier-switch, facility-information, communication and settlement work can complete asynchronously.

Agreement state and message-delivery state are separate. A signed agreement can be valid while confirmation delivery or another downstream operation is still pending.

### Automatic POA replies, facility data and start dates

**Gridex platform** verifies and archives the accepted POA with a stable verification reference. Supply the original acceptance evidence described above. Separate authority is required to request network data and the customer's current electricity-supply contract terms.

After the receiving workflow is deployed, authenticated replies can update validated facility identifiers, annual consumption and contract information for the existing application and supply site. **Your integration** keeps the application reference and follows the existing status endpoint. Do not create another application while information is pending. No additional request fields, response version or client-side AI integration are required.

Commercial information includes contract end, an explicit earliest start, notice and binding periods, cancellation deadline/status and termination fee. A last contract day of `2027-03-31` can establish a floor of `2027-04-01`; a later confirmed supplier start, the customer's requested date and ordinary market lead time still apply. A notice period alone does not establish that cancellation has been served.

Clear partial replies can save confirmed facts while missing information is requested. An automatically complete commercial reply requires an explicit earliest supplier start and confirmed zero termination fee. A positive fee, ambiguous identity, contradictory or conditional information, rejected POA or unauthenticated source requires review. A new move-in follows its own process and does not require the previous occupant's contract terms.

Saved information and sent correspondence do not confirm that supply has started. Present the authoritative application state and documented `next_action` until the normal authorization and market process confirms the outcome. The [POA and incoming-mail runbook](manual-poa-mail-runbook.md) records deployment prerequisites, supported text formats and operational acceptance tests.

## Errors

Treat the documented error envelope as the source of truth. Use the error `code`, `message`, `retryable`, optional field information and blockers to decide whether to retry, correct input or surface a controlled customer message.

Never branch business logic on free-form error text when a structured code is available.

## Contract release verification

Before deploying an integration update, read:

`GET /api/v1/openapi/release-manifest.json`

The manifest's release version identifies the current documentation; it does not have to equal the revision used to generate an existing supported client. Verify the SHA-256 digest for the exact OpenAPI document you fetch and retain its immutable URL for audit and reproducible builds. The minimum and per-surface compatibility policy describe support; neither creates a new documentation-version header requirement.

For the stable response contract **2026-10-09.1**, an existing integration can keep its supported frozen specification, including the documented historical errata. Use verified request fields and business rules; updating the documentation copy is optional.

## Production checklist

- API credential is server-side only.
- Current release manifest and OpenAPI SHA-256 digests are verified during build or release.
- Public offer, quote and legal references are persisted exactly as returned.
- `Idempotency-Key` is stable for retries of the same logical write.
- Website price-area resolution is not reused as grid-owner routing authority.
- Customer identity and site input are validated before submission.
- Legal acceptance uses the authoritative published document versions.
- Application status is treated as asynchronous until the API reports the relevant downstream state.
- Structured error codes and `request_id` are retained for support and observability.
- No secrets or unnecessary personal data are written to logs.
