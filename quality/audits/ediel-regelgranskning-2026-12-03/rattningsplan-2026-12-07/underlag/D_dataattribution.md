I read the code only and changed nothing. Paths are under `$WT = <WT>`. I did not repeat the known ACK defect or the NAD+DO / NAD+MR tenant resolution.

**Bottom line:** PRODAT messages (Z04, Z05, Z06) are tied tightly to the right customer, point and period. Metering values are not. They are tied to whoever currently owns the point, and the supply period is only checked when billing. No path was found where another company's data reaches an invoice.

## 1. Power of attorney (fullmakt)

**Storage**
- `powers_of_attorney` is defined at `supabase/schema.sql:98356-98403`.
- `company_id` can be null (`:98358`).
- Composite foreign keys tie company, customer and site together (`:218306`, `:218313`, `:218334`).
- `metering_point_id` has no foreign key at all.
- `contract_id` points to `customer_contracts(id)` without the company (`:218327`).
- `power_of_attorney_scopes` is filled only for `source='website_api'` (`:106367-106371`), with one row per scope type (`:192024`). So one fullmakt covers one site.

**Website intake**
- The company comes only from the API client's credential (`lib/integrations/apiAuth.ts:481`, `app/api/v1/website/customer-applications/route.ts:121,208`).
- White-label platforms only group companies (`supabase/migrations/20261207400000_capture_white_label_tables.sql`). No company is derived from domain or brand.
- A fullmakt becomes `status:'signed'` as soon as the website sends signer name, identity number and method (`lib/website/customerApplicationLegal.ts:1111-1130`). The evidence records `signature_verification_status:'not_verified'` (`:1095`).
- `signerIdentityNumber` is free text (`lib/website/customerApplicationSchemas.ts:187,343`). It is never checked for a valid checksum and never compared with the customer's personnummer or orgnr.
- BankID runs on the tenant's own site; OPS only stores what the site claims.

**Scope and use as a prerequisite**
- `supplier_switch` is read as covering both `grid_owner_data` and `current_supplier_contract` (`lib/operations/powerOfAttorneyWorkflow.ts:22-34`).
- **Z03:** the app check requires a site-specific `supplier_switch` fullmakt (`lib/operations/readiness.ts:39-57`) plus scope coverage (`lib/customer-operations/switchReadiness.ts:243-285`). The database check at send time (`supabase/schema.sql:156651`) checks company, customer, contract, site, signed status and `valid_to`. It ignores scope, `expires_at` and the metering point.
- **E73:** calendar requests need `authorization_document_id`. All E73 requests need a qualified supply basis for the period (`lib/ediel/flows/utiltsSupplierRequest.ts:60-100,321`, `lib/ediel/sources/qualifiedCustomerStructure.ts:60-62`).
- **Z13:** permission comes from `ediel_service_assignments` and their evidence, not from `powers_of_attorney` (`lib/ediel/flows/prodatServicePermission.ts:17-39`, `supabase/schema.sql:67139-67175`).
- **Customer info requests:** the fullmakt chain is re-checked strictly — status, revocation, site, point, dates and document link (`lib/onboarding/infoRequestAuthorization.ts:46-106`).

**Revocation and expiry**
- `revokePowerOfAttorney` sets only the status. It does not set `revoked_at` and does not revoke `authorization_scopes` (`lib/operations/db.part-1.ts:305-337`).
- The heal path rewrites `authorization_scopes.valid_to` to null (`lib/operations/powerOfAttorneyWorkflow.ts:195-196`).
- `verifyAuthorizationScopeCoverage` never checks `valid_from` (`lib/legal/authorizationChain.ts:382-384`).
- Both are softened because the readiness steps re-check the fullmakt's own status.

**Identity numbers**
- The validator is correct: date check, Luhn, orgnr third digit ≥ 2, canonical 12-digit personnummer (`lib/validation/customerFields.ts:47-116`).
- The stored format differs by path:
  - website: 12 digits (`lib/website/customerApplicationSchemas.ts:38-48`)
  - identity change: `YYYYMMDD-NNNN` and `NNNNNN-NNNN` (`lib/customer-service/identityChange.ts:49-63`)
  - database normaliser: digits only (`supabase/schema.sql:23801-23817`)
- Effects:
  - The 10-digit and 12-digit forms of the same person pass the unique index (`:192666`).
  - Z03 sends the stored value as-is (`lib/ediel/prodat/customerIdentity.ts:34-55`).
  - Z04 compares the raw text (`supabase/schema.sql:4171-4172`).

**Evidence**
- PDFs are archived with a SHA-256 hash under `companies/{company}/customers/{customer}/…` (`lib/customers/poaDocuments.ts:178-200`).
- The material handed to the grid owner (`lib/legal/gridOwnerLegalPayload.ts:42-93`):
  - ignores `valid_to` and `revoked_at`
  - accepts a document with `customer_site_id IS NULL`
  - is satisfied by a document alone.

## 2. Ediel messages after tenant resolution

**Mail intake** stamps the message with customer, site and point taken from the matched outbound request, or else from the first `LOC+172` (`lib/inbound-mail/inboundStatusUpdater.ts:493-503`, `lib/inbound-mail/inboundMatcher.ts:270-300`). These match by identifier within the company only, with no period.

**Canonical PRODAT handling is strict and period-bound:**
- **Z04:** must match the exact sent Z03 via RFF+LI, with the same customer identity, point, grid owner and signed contract. It is rejected if an active supply period conflicts (`supabase/schema.sql:4149-4186`).
- **Z05:** must match the original Z04 relationship (`:3887-3910`).
- **Z06:** needs exactly one supply period owned at the effective date, the same end-user identity, and a manual classification (`:11186-11212`).
- **Unknown points:** the result is `applied:false` and the message is held.
- **Same point at two companies:** isolated by the company filter.

**Two gaps:**
- If a message carries several objects, the canonical step requires `m.customer_id` / `m.metering_point_id` to equal each object's own (`:4166`, `:3906`). Objects after the first fail, so the whole message is held.
- For non-E66 UTILTS, point matching does not require uniqueness and takes the first of up to five rows (`lib/ediel/matching.ts:66`, `lib/ediel/flows/utiltsDataRequest.part-1.ts:927`). Request matching falls back to the newest request for that point with no status or period filter (`lib/ediel/matching.ts:306-317`).

## 3. Metering values

**Canonical path:** `lib/ediel/utilts/transactionPersistence.ts` calls `gridex_persist_utilts_consumption_v1`, then `meter_reading_series`, then `metering_values` / `normalized_metering_values`.
- A series is identified by company, code, external point, grid area, period, resolution and product (`supabase/schema.sql:49755`).
- Corrections use `version_no` / `supersedes` and must carry a strictly newer 532/512 time (`:14768-14870`).

**Who owns a value**
- The customer is the point's current owner: attribution type `tenant-match-v1` (`lib/ediel/utilts/consumptionPreparation.ts:111-120,168`).
- The lock requires `point.customer_id = customer` (`supabase/schema.sql:49493-49500`). So does `lib/metering/normalizeMeteringValues.ts:65-129`.
- For DDQ there is **no supply-period check when values are stored.**
- For DGI, E66 is checked against the current service grant per point, product and period (`supabase/schema.sql:50472-50525`).

**Billing**
- The gate picks a supply period that covers the value (`lib/billing/meterValueBillingMatcher.ts:178-198`).
- The database refuses the gate unless supply period, contract and value have the same customer (`supabase/schema.sql:131452`).
- The underlay engine groups by supply period (`lib/billing/underlayEngine.ts:217-227,999-1066`).
- Values outside the period are stored but blocked (`supply_period_missing`).
- **No path from another company's period into an invoice was found.**

**Portal**
- Monthly portal figures and `consumption-v1` are cut to supply windows (`supabase/schema.sql:35163+`, `lib/customer-portal/consumptionAccess.ts:69-104`).
- `portal-bundle` lists values by `customer_id` only (`lib/customer-portal/apiData.ts:367-381`).

**Quarter-hour vs hour, and DST**
- Times use the fixed offset from DTM+735 (`lib/ediel/utilts/resolution.ts`).
- The number of intervals is checked against period and resolution (`lib/ediel/utilts/profiles.ts:170-185`, `lib/ediel/utiltsEngine.part-1.ts:1299-1304`).
- The dedupe key leaves out resolution (`lib/metering/normalizeMeteringValues.ts:133-144`). Overlapping series are flagged `reading_overlap` rather than added up.

**Old mail-path writer still reachable**
- E66 skips it (`lib/inbound-mail/inboundStatusUpdater.ts:1135`). Other UTILTS that match an outbound request (for example S02 in reply to an E73 asking for S02) reach `importUtiltsMeteringValue` (`:890-992`).
- It writes only the first QTY, as `is_current`, for the point's current owner.
- The period comes from the first DTM, read as UTC (`:292-305,932-934`), so it is one hour off and often zero-length.
- The QTY qualifier is used as `reading_type`.
- These rows appear in `gridex_portal_current_metering_values_v1` (`supabase/schema.sql:165403-165427`).

**Point ownership has no time dimension**
- `metering_points` is unique per company and point id (`supabase/schema.sql:191364,191370,192768,192774`).
- A supply period requires `mp.customer_id = customer` when it is written (`gridex_enforce_customer_contract_chain_v1`, `:91542`).
- A new customer on the same point at the same company:
  - is silently dropped on duplicate (`23505`) in `lib/facility/facilityMeteringPointSync.ts:150-151`
  - throws in `lib/customer-portal/tenantSync.ts:1399-1402` and `lib/customer-operations/automation.part-2.ts:411-415`
- No flow re-points the row. If one ever does, old corrections will follow the new owner.

## 4. Other inbound information

- **Customer data from Z06:** see section 2. It is bound per period and needs manual classification.
- **AI/BI lists:** company-scoped and tied to a sealed source message (`lib/ediel/aiBiImportEngine.ts:11-25`).
- **Actor registry import:** only changes global grid owners (`company_id IS NULL`) (`lib/actor-registry/gridOwnerReconciliation.ts:197-199`).
- **BRP settings:** company-scoped (`supabase/schema.sql:159138`).
- **Manual (non-Ediel) mail:** looks up point ids across all companies but holds the message if more than one company could match (`lib/inbound-mail/manualInboundRouting.ts:328-345,382-386`).
- **Admin grid-owner file import:** takes `grid_owner_id`, `source_request_id` and period strings from the file unchecked (`app/admin/customers/[id]/grid-owner-import-actions.ts:262-284`).

## 5. Leakage across companies

- No lookup by metering point id without a company filter was found on the Ediel, metering or billing paths.
- Some reads filter only on a row UUID with no company filter: `listMeteringPointsForSite` / `findCustomerSiteById` (`lib/operations/db.part-2.ts:440-464`) and `listPowersOfAttorneyByCustomerId` called without a company (`lib/customer-operations/automation.part-3.ts:43`). Low risk.
- PostgREST `.or()` filters are built from raw inbound EDIFACT values (`lib/inbound-mail/inboundMatcher.ts:282-293`). The company filter still applies, and the worst case is an ambiguous match.
- `metering_values` has no foreign key on `metering_point_id`, `supply_period_id` or `permission_id` (`supabase/schema.sql:217717-217738`).
- Unused writers: `lib/ediel/metering/meteringValueStorage.ts` (stores no customer) and `lib/metering/imports/brpMeteringImport.ts`.

## Ranked defects and gaps

1. **MEDEL – confirmed.** Metering values are attributed to the point's current owner, and DDQ storage has no supply-period check. `metering_points` allows only one customer per point per company, so a new customer on the same point cannot be created. `portal-bundle` shows values without supply windows. Billing is protected (`schema.sql:131452`).
2. **MEDEL – confirmed.** A website fullmakt is `signed` on the site's claim alone. The signer's identity number is not validated and not compared with the customer, yet it unlocks Z03.
3. **MEDEL – likely.** The old `importUtiltsMeteringValue` is still reachable for non-E66 UTILTS. It writes a wrong-time, single-value, current row to the current owner, and the row is visible in the portal view.
4. **MEDEL – likely.** Identity numbers are stored in different formats (12 digits, with hyphen, or digits only). This creates duplicate customers inside one company, sends the stored value as-is in Z03, and Z04's raw text comparison can fail so the Z04 is not applied.
5. **MEDEL – likely.** On PRODAT messages with several objects, the stamp from the first object causes the database step to reject the remaining objects, so the whole message is held.
6. **LÅG – confirmed.** The database Z03 check ignores scope, `expires_at` and the metering point.
7. **LÅG – confirmed.** Revoking a fullmakt does not set `revoked_at` or revoke `authorization_scopes`. The heal path sets `valid_to` to null, and `valid_from` is never checked.
8. **LÅG – confirmed.** The grid-owner evidence package can pick a fullmakt or document from another site, or one that is expired.
9. **LÅG – likely.** Non-E66 UTILTS point matching does not require uniqueness, and request matching falls back to the newest request with no status or period filter.
10. **LÅG – confirmed.** Schema gaps: `powers_of_attorney.company_id` can be null; `metering_point_id` has no foreign key; `contract_id` is not company-bound; scope rows only for `website_api`, one site each. Anläggnings-id is only checked against `[A-Za-z0-9-]{6,35}` (`lib/validation/customerFields.ts:145-148`).
11. **LÅG – confirmed.** The admin file import and unused writers bypass the canonical attribution checks.