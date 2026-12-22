# Avtalsmallar (`lib/contract-documents`)

The company's own contract templates with merge fields. This is steps A and E of
`quality/audits/samlad-atgardsplan-20261219/avtalsmallar-plan.md`. Steps B
(admin editor), C (sending, signing, PDF integration) and D (data gaps) are not
built yet. They use the API below.

Owner decisions (2026-12-20):

1. Only the company owner edits and publishes. Each publish is audited and
   creates a new locked version.
2. Business templates have the fullmakt section (information and byte). The
   business representative signs without BankID or an ID check; the
   representative's personnummer is optional.
3. A sole trader (enskild firma) gets the business template plus withdrawal
   (ångerrätt) and the early-start checkbox. The text says the right applies to
   sole traders only.
4. The contract is issued automatically in the company's name with a time, with
   no signatory name or signature. It is concluded when the customer signs.

## Modules

| Module | Pure | What |
|---|---|---|
| `registry.ts` | yes | Products (`kvartspris`, `rorligt_manadspris`, `mixpris_fast`, `mixpris_forvaltat`, `fastpris`, `timpris`, `portfoljpris`), customer kinds (`private`, `business`), conditions, checkboxes and their evidence, signature roles. |
| `format.ts` | yes | Template text format and parser (`parseContractTemplate`, `extractContractTemplateKeys`). Errors carry line numbers ("Rad N: …"). |
| `fields.ts` | yes | Field registry, Swedish formatting, VAT, derived share, `resolveContractFields`. |
| `numbers.ts` | yes | Exact decimal arithmetic (one rounding, half away from zero). |
| `validate.ts` | yes | Publish validation and the validation hash (`validateContractTemplate`). |
| `render.ts` | yes | `renderContractDocument`: template + values + issue time → frozen JSON document with `documentSha256`. |
| `state.ts` | yes | Checkbox states and signing evidence (`resolveContractDocumentState`). |
| `html.ts` | yes | `renderContractDocumentHtml` (everything escaped). |
| `pdf.ts` | server | `renderContractDocumentPdf` (pdf-lib, Noto Sans, A4, deterministic bytes, certificate page only when signed). |
| `db.ts` | server | Reads (company-filtered) and the owner-only write functions. |
| `starterTemplates.ts` | server | The 14 starter templates in `starter-templates/` (see `starter-templates/DIFFERENCES.md`). |

## Template format

```
# Heading 1 / ## Heading 2 / ### Heading 3
Paragraph text with {{grupp.falt}} and **bold**.
- list item
|| **Header** | **Header** ||        (table header row)
| Label | {{kund.namn}} |            (two-column row)
{{#om villkor}}                      (condition, on its own line; rows inside tables too)
{{/om}}
[ ] villkor.accept: Text …           (checkbox, at the start of a line; never pre-ticked)
[[avsnitt:klagomal]]                 (marks the text below as a content the law requires; never printed)
[[underskrift:kund]]                 (customer signature block, on its own line)
[[underskrift:bolag]]                (company issue block: name and time, no person)
```

The validation (`validateContractTemplate`) refuses unknown fields, conditions and
checkboxes. It also refuses fields or checkboxes that do not apply to the product,
and optional fields outside their condition (for example `{{kund.telefon}}`
outside `{{#om kund_telefon}}`). A field with a `fallback` text in the registry is
optional without a condition: `anlaggning.id`, `anlaggning.omrades_id` and
`anlaggning.elomrade` print "Uppgiften hämtas från nätägaren med stöd av fullmakten."
when they have no value (owner decision 2026-12-20, plan §11.1). `avtal.leveransstart` must
be in every template but may lack a value: it then prints "Meddelas när leveransen är
bekräftad", like the ordinary agreement, and `avtal.slutdatum` says that the time is counted
from the delivery start. With a known start the end date is still required.
`avtal.uppsagningstid` prints its own unit ("14 kalenderdagar" or "1 månad", as the contract
froze it), so a template must not write a unit after it. `anlaggning.adress`
stays required. Every template needs `villkor.accept`, a
`[[underskrift:kund]]` block, a withdrawal section in `{{#om angerratt}}` and the
`anger.tidig_start` checkbox. `kvartspris`/`timpris` need their consent checkbox,
and business templates need both fullmakt checkboxes.

### Content the law requires

`CONTRACT_DOCUMENT_LEGAL_SECTIONS` in `registry.ts` lists the contents that no field, checkbox or
signature block guarantees (ellagen 9 kap. 17 § and others). The template marks each one with
`[[avsnitt:key]]` on its own line directly before the text. The validation evaluates the conditions
for every kind of contract the template can produce and refuses a content that is missing, empty or
shown only in some of them. It does not search for words: the company answers for what the text says.

The same validation runs when a contract is rendered. A template published before a requirement was
added stays published, but a new contract is refused with `mallen_behover_uppdateras` until the
owner updates it from the starter template and publishes again (`publishedStatus.ts` lets the pages
warn first). Documents already frozen are checked by hash only and are not affected. The tag
`gridex-contract-document-validation-v1` names the format of the hash input, not the set of rules, and
is unchanged. Migration `20261222910000` re-checks the phone, the website and the markers that every
contract needs in the publish function; `forlangning` and `fortida_uppsagning` depend on the
term and are checked in TypeScript only. Starter templates are read from disk, so nothing is seeded.

## Data model (migration `supabase/migrations/20261222730000_contract_document_templates.sql`)

`20261222780000_contract_document_templates_portfoljpris.sql` adds `portfoljpris` to the
`product_key` CHECK constraint and to the product list in `save_draft` (owner request
2026-12-20: 100 % portfolio contracts).

- `contract_document_templates`: one per company, product and kind.
- `contract_document_template_versions`: `draft` / `published` / `superseded`,
  with `source_text`, `body_sha256`, `field_keys`, `checkbox_keys` and
  `validation_sha256`. There is at most one draft and one published version per
  template. A published version is immutable (trigger); the only change is
  published → superseded by the publish function.
- RLS: company members can read (`gridex_can_read_company`). There are no write
  grants. Writes go through SECURITY DEFINER functions that only `service_role`
  can call:
  - `gridex_contract_document_template_save_draft_v1(p_company_id, p_actor_user_id, p_product_key, p_customer_kind, p_title, p_source_text, p_field_keys, p_checkbox_keys, p_expected_draft_version_id)`
  - `gridex_contract_document_template_publish_v1(p_company_id, p_actor_user_id, p_version_id, p_validation_sha256)`
  - `gridex_contract_document_template_get_published_v1(p_company_id, p_product_key, p_customer_kind)`
- Audit rows in `audit_logs`: `contract_document_template.draft_saved`,
  `.published` and `.superseded`.

### How "owner" is determined

`gridex_contract_document_template_require_owner_v1` requires all of these:

- `company_memberships.membership_role = 'owner'`, `status = 'active'` and
  `is_active` true;
- `disabled_at`, `removed_at` and `suspended_at` all null;
- the company's `status` is `active` or `onboarding`.

Admins, `company_admin` and other roles are refused. The caller passes the
authenticated user as `p_actor_user_id`; the database checks it on every write.
`isContractDocumentTemplateOwner` in `db.ts` applies the same membership rule, so
step B can show or hide the editor. It does not check company status; the
database does.

### How a sole trader (enskild firma) is detected

`render.ts` sets the `angerratt` and `enskild_firma` conditions for a business
customer when `kund.orgnr` normalises to a personnummer with a valid check digit.
It uses `normalizeSwedishIdentityNumber(orgnr, 'organization')` in
`lib/validation/customerFields.ts`. The same rule exists today in:

- `customerWithdrawalRight`, `lib/customer-legal/portalWithdrawal.ts`;
- `isSoleTraderOrganizationNumber` (third digit below 2), `lib/customers/poaSigningLinkModel.ts`;
- `readSigningWithdrawalRight`, `lib/customer-contracts/onlineSigning.ts`;
- `ContractWithdrawalRight`, `lib/customer-contracts/contractDocumentTerms.ts`;
- SQL: `gridex_customer_withdrawal_right_v1` and `supabase/migrations/20261222190000_poa_signing_links.sql`.

A template cannot switch `angerratt` on or off: it follows from the customer.

## API for step B (admin editor)

From `db.ts` (`server-only`):

- `listContractDocumentTemplates(companyId): Promise<ContractDocumentTemplateSummary[]>`
  returns the company's templates with their published version, draft and history.
  It does not include the texts.
- `loadContractDocumentTemplateVersion(companyId, versionId): Promise<ContractDocumentTemplateVersion | null>`
  returns one version with its text, from the company only.
- `saveContractDocumentTemplateDraft({ companyId, actorUserId, productKey, customerKind, title, sourceText, expectedDraftVersionId })`
  saves the one draft and returns `{ templateId, versionId, versionNumber, bodySha256, unchanged, validation }`.
  A draft may have errors; `validation.errors` carries line numbers for the editor.
  Pass the draft id the editor opened as `expectedDraftVersionId`; a stale save is
  refused with `contract_document_template_draft_conflict`.
- `publishContractDocumentTemplateVersion({ companyId, actorUserId, versionId })`
  validates the stored text in TypeScript and publishes it. On success it returns
  `{ templateId, versionId, versionNumber, bodySha256, publishedAt, supersededVersionId, alreadyPublished }`.
  An invalid text is refused with `code = 'contract_document_template_invalid'`
  and the errors in `issues`. The database recomputes the hash, re-checks the
  required content and refuses non-owners.
- `isContractDocumentTemplateOwner(companyId, userId)` shows or hides the editor.
- Errors are `ContractDocumentTemplateError` with a stable `code` and a Swedish
  `message`. Raw database text is never shown.
- Starter texts: `loadStarterContractTemplate(productKey, customerKind)` and
  `loadStarterContractTemplates()` from `starterTemplates.ts`. Fastpris, timpris and
  portfoljpris have `newlyWritten: true` and must be marked "granskas av ägaren".
- Preview: `renderContractDocument` with sample values, then `renderContractDocumentHtml`.
- Field and checkbox help: `CONTRACT_DOCUMENT_FIELDS`, `CONTRACT_DOCUMENT_CHECKBOXES`,
  `CONTRACT_DOCUMENT_CONDITIONS`.

The step B route authenticates the user, takes `companyId` from the user's own
scope (never from the request body), and passes the user id as `actorUserId`.
Because templates are read from disk via `process.cwd()`, `next.config.ts`
needs `outputFileTracingIncludes` for the route:
`'./lib/contract-documents/starter-templates/*.md'`. That change is not made
here (the file is outside this package).

## API for step C (sending, signing, PDF)

1. `getPublishedContractDocumentTemplate(companyId, productKey, customerKind)` returns
   the published version or `null`. On `null`, keep using the existing contract
   document. The result can be passed directly as `template` below. It refuses
   (`contract_document_template_integrity_failed`) a row from another company or a
   text whose hash does not match.
2. `renderContractDocument({ template, values, issuedAt })` returns a
   `RenderedContractDocument`. Freeze it with the contract, together with
   `templateVersionId`, `bodySha256` and `documentSha256`.
   `verifyRenderedContractDocument(doc)` re-checks the hash. A missing required
   value is refused with `ContractDocumentRenderError` (`issues[].code`
   `falt_saknar_varde` and others). Nothing is ever printed empty or as "XXX".
3. Signing form: `renderContractDocumentHtml(doc, { checkboxes: {} }, { interactive: true })`.
   The required checkboxes are `doc.checkboxes.filter((c) => c.required)`. Each
   checkbox's `evidence` (`terms_acceptance`, `dynamic_price_consent`,
   `poa_information`, `poa_switch`, `early_start_request`, `product_confirmation`)
   names the record step C must store.
4. After signing: `renderContractDocumentPdf(doc, { checkboxes, signature })` with
   `ContractSigningEvidence { signerName, signedAt, method: 'bankid' | 'email_link' | 'imported_signed_document', personalNumber?, verificationNumber? }`.
   A business representative signs with `email_link` and no personnummer
   (owner decision 2). The PDF and HTML show a masked personnummer only when one
   is given. The certificate page appears only when signed. The same input gives
   the same bytes.
5. `lib/customer-contracts/agreementPdf.ts` and `documents.ts` (hashed inputs)
   are untouched. Step C decides where the new document replaces them.

## API for step D (data gaps)

Step D builds `ContractDocumentValues` from the contract, customer, site and
company. Notes:

- Prices are **net** (excluding VAT). Private templates add VAT once with exact
  arithmetic. `vatRatePercent` is a percent (25), not a fraction; contracts store
  0.25, so normalise with `normaliseVatRatePercent`, which refuses 0 < x < 1.
- `fullmakt.giltighet` is the frozen sentence from `poaValidityPeriodText`
  (`lib/customers/poaValidity.ts`), so the contract and the fullmakt match.
- `bolag.kortnamn` should default to `bolag.namn`. `avtal.avtalsdatum` is the
  issue date. `avtal.nummer` is required (it is printed in the PDF footer).
- `pris.rorlig_andel` is derived (100 − fixed or managed share) and cannot be set.
- `bolag.telefon` and `bolag.webb` are required by law (ellagen 9 kap. 17 §). Without them the
  contract is not created; staff are told to fill in Telefon or Webbplats under Bolagsinställningar.
- `kund.foretradare` is required for business customers.
  `kund.foretradare_personnummer` is optional; no check against it is made.
- A time-limited contract needs `avtal.bindning_manader` and `avtal.slutdatum`
  together. `fastpris` requires a term.
- For a contract that runs on after its binding, `avtal.slutdatum` is the last bound day
  (the day before the new price applies); for a fixed term it is the contract's stored last day.
- `avtal.upphor_vid_slut` is not printed. With a term it says whether the contract ends on
  `avtal.slutdatum` (`upphor_vid_slutdatum`) or runs on (`loper_vidare`). A template that uses
  either section is refused when it is not given, and a `fastpris` or `mixpris_fast` template
  without `{{#om upphor_vid_slutdatum}}` is refused for a contract that ends.
- A campaign needs `pris.kampanj` and `pris.kampanjperiod` together. The render
  refuses a campaign or a term when the template has no section to show it (the
  business templates other than fastpris have no campaign section).
- Values the system lacks today (for example tingsrätt, ångerrätt web address,
  betalningssätt) are company settings for step D. `hasContractFieldValue` and
  `resolveContractFields` report every missing value in one error.

## Known limits

- `@pdf-lib/fontkit` subsetting corrupts glyphs of this Noto Sans file. `pdf.ts`
  embeds the whole font (about 470 KB per PDF). The existing
  `lib/customer-contracts/agreementPdf.ts`, `lib/billing/invoiceCopyPdf.ts` and
  `lib/email/fullmaktPdf.ts` subset the same font and are affected (reported, not
  changed here).
- The six new templates (fastpris, timpris and portfoljpris) are newly written text
  and need the owner's review before use.
