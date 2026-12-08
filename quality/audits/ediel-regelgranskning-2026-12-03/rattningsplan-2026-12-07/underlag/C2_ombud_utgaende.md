I traced the full path on `origin/main` (f7d0e58) without changing anything. The ombud model works at the wire level: the UNB sender comes from a per-company relation, NAD carries the supplier's own Ediel-id, the receiver's certificate is resolved per company, and returning CONTRL/APERAK are matched by the original references. The weak spots are the PRODAT NAD+FR fallback to 21660, the lack of any admin path to set up the ombud relation, and some company-wide configuration that is global or untested for more than one supplier.

## 1. Data model

**Tables in `supabase/migrations/20260713100000_ediel_completion_and_platform_contract.sql`**

- **Shared shape.** Every table has `company_id` (FK to companies), `environment` (`test` or `production`), `valid_from timestamptz default now()` and `valid_to`, which may be null.
- **RLS.** All of them are service-role only: RLS is forced and anon/authenticated have no grants (`:1083-1090`).
- **`tenant_ediel_profiles`** (`:352`): `market='electricity'`, `is_enabled`. An exclusion constraint stops enabled periods from overlapping (`20261004223219…interval_guard.sql:46-53`).
- **`tenant_actor_identifiers`** (`:364`): `actor_id`, `identifier_type='EdielId'`, `identifier_value`, `qualifier`, `subaddress`. The unique index does not include validity (`:376`), so the same id cannot be added again after it has been closed. The subaddress is never used by the identity resolver.
- **`tenant_actor_roles`** (`:379`): `role_code` (`electricity_supplier` or `energy_service_company`).
- **`tenant_message_capabilities`** (`:390`): family, code, subtype, direction, `bilateral` flag. Only one active row is allowed when `valid_to is null` (`:407`).
- **`tenant_counterparty_relations`** (`:473`): `counterparty_actor_id`, `relation_type`, `is_enabled`.

**Validity** is checked at runtime in `lib/ediel/tenant/tenantEdielIdentity.ts:28-32`, and point-in-time evaluation goes through `tenantEdielIdentityEvidence`.

**How a company resolves** (`resolveIdentity`, `:145-194`):
1. Exactly one enabled profile.
2. Exactly one legal actor and Ediel-id.
3. At least one role.
4. At most one active `ediel_transport_agent` relation (it throws if there are more, `:99`).
5. With no relation, the transport identity equals the legal identity (`:162-174`).
6. With a relation, `transportEdielId` comes from `platform_actor_identifiers` and must be unique (`:103-119`), and it must differ from the legal id (`:179`).

**How companies get configured today:** only through a one-off backfill (`20260827193000…tenant_identity….sql:31-166`) that builds profiles, identifiers and roles from `ediel_actor_settings` and `platform_actor_identifiers`. No admin action or RPC writes the `tenant_*` tables (`canonical_save_ediel_actor_profile` only writes `ediel_actor_settings` and `companies`). **Nothing creates `ediel_transport_agent` rows outside the test scripts.**

**Other tables**

| Table | Key columns | RLS / validity |
|---|---|---|
| `platform_actor_identifiers` | `actor_id`, `identifier_type`, `identifier_value`, `is_verified`, `valid_from/to` (DATE) | Platform admin or service role (`schema.sql:228311+`) |
| `ediel_actor_settings` | `company_id`, `environment`, `actor_role`, `ediel_id`/`actor_ediel_id`, sender subaddresses, `mailbox`, `smtp_from_email`, `brp_*`, `is_active` | Company read/write policies (`schema.sql:226953+`). `valid_*` is ignored: selection uses `is_active` and one row per role (`lib/ediel/config.ts:245-262`) |
| `ediel_brp_settings` | `company_id`, `environment`, `brp_ediel_id`, `is_default`, `valid_*` | **SELECT `using (true)` for every authenticated user** (`schema.sql:232340`), a cross-tenant read |
| `communication_routes` | `company_id`, `route_scope`, `grid_owner_id`, `counterparty_ediel_id`, `target_email`, `environment_type` | Company policies (`schema.sql:226647+`) |
| `ediel_route_profiles` | `receiver_ediel_id`, receiver subaddresses, `receiver_certificate_id`, `application_reference`, `own_ediel_id`/`sender_ediel_id`, `encryption_mode`, `smtp_from` | Company policies |
| `ediel_certificates` | `company_id` (nullable, plus `scope='platform_shared'`), `owner_ediel_id`, `owner_subaddress`, `usage`, `purpose`, PEM, secret refs | Company policies (`schema.sql:224799+`) |
| Trust registry: `gridex_certificate_trust.authority_versions` | company, environment, receiver id, `register_version`, `recipient_fingerprints`, anchors, CRLs, `valid_from/to` | Immutable. Can only be published by the database role `gridex_ediel_certificate_authority_owner`; there is no app path. Read through `gridex_ediel_certificate_trust_read_v1`, with overlapping versions rejected (`20260930163734…:9-101`) |
| `ediel_mailboxes` | `company_id` (nullable), `is_shared_platform_mailbox`, `certificate_id`, `smtp_from`, `secret_reference` | Restrictive lifecycle guards only |

These configuration tables exist in the schema but nothing in `lib/` or `app/` reads them: `tenant_mailboxes`, `tenant_certificate_profiles`, `tenant_counterparty_routes`, `tenant_communication_profiles` and `tenant_application_reference_profiles`.

**Bilateral agreements per company and counterparty**
- The schema supports them in `tenant_bilateral_agreements` (`:506-518`): `counterparty_actor_id`, a free-text `capability_code`, `terms jsonb`, validity, `source_reference`.
- Only a few codes are read, all by source pages: `PRODAT:BILATERAL:*` and `prodat_z09e_requested_customer_change`. No admin action writes them.
- E73 is gated per company only, not per counterparty, through `tenant_message_capabilities.bilateral` (`lib/ediel/flows/utiltsSupplierRequest.ts:167-198`).
- Z03 H / Z25 uses a separate bilateral preparation (`lib/ediel/prodat/compatAdapter.ts:509-511`).
- I found no stored S02, E74, S07 or Z04H agreement codes.

## 2. Outbound flow

**Intent to envelope**
- The renderer calls `resolveCanonicalRouteContext` (`lib/ediel/core/routeRegistry.ts:129`), which calls `resolveCanonicalActorContext` (`lib/ediel/core/actorRegistry.ts:46`).
- The renderer then calls `renderProdat` or `renderUtiltsSegments` and encodes with `EdifactEnvelopeCodec.encode`.
- `createEdielMessage` follows, then the outbox (`lib/ediel/outbox/createOutboxItem.ts`, `claimOutboxItems.ts`), then `sendOutboxItem.ts:317`, then `sendEdielMessageViaSmtp` (`lib/ediel/transport/index.part-2.ts:342`).

**UNB sender**
- `actorRegistry.ts:68` requires `ediel_actor_settings.ediel_id` to equal `legalEdielId`.
- `:78` sets `senderEdielId = transportEdielId`.
- `outboundExecutionContext.ts:15-24` rejects a PRODAT/UTILTS draft whose sender is not that transport id.
- **Sender subaddress:** route profile `sender_subaddress`, else the actor setting (`routeRegistry.ts:181-184`).

**NAD (party segments)**
- **UTILTS NAD+MS/MR:** comes from `payload.legalSenderEdielId` and `legalReceiverEdielId`, which must be five digits (`lib/ediel/utilts.ts:421-425, 453-454`).
- **PRODAT NAD+FR/DO:** `lib/ediel/prodat/builders/profileRenderer.ts:226-227` uses `context.legalSenderId ?? context.senderEdielId`.
  - Z01 is protected by `requireZ01LegalSender` (`lib/ediel/prodat/z01LegalParties.ts:6-10`).
  - The intent renderers (lifeEvent, brpChange and others) pass `b.legalSenderId`.
  - **The switch path** passes only `requestedMethodSource?.legalSenderId` (`compatAdapter.ts:522`). Without it, NAD+FR falls back to the UNB sender, which is 21660 for a supplier behind the ombud.
- **Receiver subaddress:** route profile `receiver_message_subaddress`, else `receiver_subaddress` (`routeRegistry.ts:198-202`).

**Receiver route and certificate**
- The route is chosen per company: `findBestCommunicationRoute` filters on `company_id` (`lib/cis/db-routes.ts:122-145`), and `routeRegistry.ts:224` re-checks the company.
- `receiver_email` comes from `communication_routes.target_email` (`:279`).
- The certificate is `route_profile.receiver_certificate_id ?? certificate_id` (`index.part-2.ts:482`).
- `resolveOutboundRecipientCertificate` (`lib/ediel/security/outboundRecipientCertificate.ts:267`):
  - It only accepts the company's own certificates or rows marked `platform_shared` (`:181-186, 294`).
  - It requires `usage=outbound_recipient`, owner equal to the receiver, and a matching subaddress.
  - It reads the trust authority for that company, environment and receiver (`:463-466`).
  - It requires the SMTP To address to be bound in the X.509 Subject or SAN (`:254-260`).
- The message is encrypted with the receiver's certificate only (`index.part-2.ts:678`).

**From address and mailbox**
- `From` and `Reply-To` are always the global `EDIEL_SMTP_FROM` and `EDIEL_SMTP_REPLY_TO` (`index.part-2.ts:502-504`, `lib/ediel/mailReadiness.ts:107-120`).
- `ediel_actor_settings.smtp_from_email` and `ediel_mailboxes` / `route_profiles.smtp_from` are ignored on send.
- The Message-ID domain is also taken from `EDIEL_SMTP_FROM` (`index.part-1.ts:408-409`).

**Correlating a returning CONTRL/APERAK**
- `ediel_reserve_wire_reference_namespace_v1` (`index.part-2.ts:448`) reserves UNB/UNH/BGM/IDE/DM references per technical sender (21660) across all companies and records `company_id` (`20260930171116…:6-16, 31-60`). This means UNB references cannot collide between suppliers.
- `ediel_business_references` is written with `company_id` (`lib/ediel/db.ts:384-429`). It is only written when the message links to a switch, data request, outbound request or partner export; otherwise nothing is stored.
- **Inbound:** for an ACK family, `lib/ediel/core/tenantResolver.ts:346-382` uses only the reference evidence. It searches globally (`:107-142`), qualifies the UCI/ACW/NAD mirror physically (`lib/ediel/ack/sourceCorrelation.ts:162-200`), and confirms the transport and legal sender against the identity (`tenantResolver.ts:155-156`).
- A pre-set `message.company_id` acts as `expectedCompanyId` (`sourceCorrelation.ts:217`). The shared mailbox must therefore have `company_id = null`, otherwise CONTRLs for other suppliers are rejected.

## 3. Ombud administration

- **There is no supported onboarding path** for a supplier behind the ombud. Existing admin screens:
  - `/admin/ediel/settings` and `/admin/companies/[id]` (`saveCompanyEdielActorAction`, `saveCompanyBrpAction`) write `ediel_actor_settings`, `companies` and `ediel_brp_settings` via `canonical_save_ediel_actor_profile`.
  - `/admin/ediel/actors` handles platform registry import.
  - `/admin/platform/go-live/[companyId]/route-wizard` handles routes.
  - `/admin/ediel/certificates` handles certificates.
- The certificates page describes the ombud model (`app/admin/ediel/certificates/page.tsx:237-245`), but `ombudEdielId` (default 21660, `actions.ts:720`) is only saved in certificate metadata. The identity resolver never reads it.
- **Checklist:** `lib/ediel/platformGoLive.ts:274-291, 576-598` covers Ediel-id, BRP (as a warning only), PRODAT route, shared mailbox, application reference and legal texts. It does **not** cover the `tenant_*` identity, the transport-agent relation, the trust authority, the Svk notification or ombud-specific AGT. I found nothing on Svk notification anywhere in the code.
- **AGT:** the UNB sender is the legal `actor_ediel_id`, not the transport id (`lib/ediel/testing/agtEngine.ts:174, 434, 498`), so AGT does not exercise the ombud model.

## 4. Weaknesses with more than one supplier

**Global singletons**
- `EDIEL_SMTP_FROM`: one From address for every company and both environments (`mailReadiness.ts:107-120`).
- **One shared mailbox:** bootstrapped from environment variables (`lib/inbound-mail/edielMailboxPoller.part-1.ts:258-356`), and "shared" only means `company_id null` (`:228-233`). Go-live assumes it (`platformGoLive.ts:266-284`).
- **Trust authority:** must be published per company *and* counterparty by a database role, which means N suppliers × each counterparty, with no admin UI.
- **Routes:** stored per company, so every counterparty route has to be copied for each supplier. `routeMaterializer.ts:603-607` hardcodes the supplier role (ESCO/DGI routes are not materialised) and sets `own_ediel_id`/`sender_ediel_id` to the legal id (`:294-296, 373-374`).

**Hardcoded 21660 / 92825**
- 21660 appears as the default ombud on the certificates page and action (`page.tsx:315`, `actions.ts:720`).
- A certificate backfill defaults `owner_ediel_id` to 21660 (`20260603123000…:325`).
- `20260623090000…:19` is pinned to 21660.
- 92825: `GRIDEX_TGT_EDIEL_ID` / `GRIDEX_EDIEL_ID` (`lib/ediel/fileEngineConstants.ts:2-5`), `lib/ediel/portalTestCustomer.ts:607` (writes 92825 into route profiles), the AGT guard (`agtEngine.ts:227`), and a backfill keyed on `test_ediel_id='92825'` (`20260809181141…:12`).

**Service-role queries without a `company_id` filter, riskiest first**
1. `findRelatedOutboundForInboundAck` (`lib/ediel/transport/index.part-1.ts:1026-1089`) does an unscoped lookup by reference, application reference or sender. With the ombud, sender is always 21660, so it would return another supplier's message. Its only caller, `buildInboundAckMessageInput` (`index.part-2.ts:189`), has no callers, so this is dormant but dangerous if revived.
2. `resolveMailboxSecurityDefaults` (`index.part-1.ts:604-631`) picks a mailbox certificate by address with no company filter. I found no callers.
3. `syncExistingEdielCertificatesForRoutes` (`lib/ediel/operations/actorAutoReadiness.ts:179-192`) reads certificates by owner across all companies.
4. These take an *optional* company filter, so they are unscoped when it is missing:
   - `getEdielRouteProfileByCommunicationRouteId` (`db.ts:1515`), which uses `maybeSingle`.
   - `getCommunicationRouteById` (`routeRegistry.ts:68-84`); the company is re-checked later at `:224`.
5. `refreshProductionRouteProfileReadiness` (`lib/ediel/routeProfileProductionReadiness.ts:414`) is a batch job across all companies.
6. Inbound evidence reads (`lib/ediel/tenant/resolveInboundTenant.ts:186-190, 251-258`; `tenantResolver.ts:118`) scan across companies on purpose and act as routing hints only.

**Logic risks**
- PRODAT NAD+FR falls back to 21660 when no legal sender is passed (`profileRenderer.ts:226`, `compatAdapter.ts:522`). This is the most concrete error for a supplier behind the ombud.
- There is no write path for `tenant_counterparty_relations`. Without it every supplier gets transport = legal id, so 21660 is never used for them.

If useful, I can next sketch an onboarding RPC plus checklist (identity, relation, roles, BRP, routes, certificate and trust authority, AGT, Svk) and a fix for the NAD+FR fallback.