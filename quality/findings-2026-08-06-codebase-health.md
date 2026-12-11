# Codebase health findings — 2026-08-06

Branch: `cursor/codebase-health-and-stability-fb8e`  
Based on `main` after GRIDEX-OPS-BL-002 (`bb877506`) plus the PHASE-45 health package from `6531`.

## Fixed (verified)

| ID | Severity | Finding | Fix |
| --- | --- | --- | --- |
| H-001 | High | Quote hash diverged for PostgREST `+00:00` vs JS `Z` on top-level timestamptz | `canonicalQuoteTimestamptz` for `valid_until` and `market_data_timestamp` |
| H-002 | High | Nullable/case-sensitive `grid_area_code` quote compares | shared `canonicalQuoteGridAreaCode` |
| H-003 | High | Local `verify-openapi-release` green without immutable artifacts/registry | fail-closed immutable JSON/route/registry checks |
| H-004 | Medium | Quote response example missing required `offer` | finalize seed + rematerialized release bytes |
| H-005 | Medium | Application merge compared grid areas case-sensitively | `normaliseGridAreaCode` on claims and compares |
| H-006 | Medium | Metering-point patch compared grid/price areas case-sensitively | shared normalizers before conflict detection |
| H-007 | Medium | Current market-price example missing required resolution fields | seeded `selected_resolution`, `available_resolutions`, `fallback_used` |
| H-008 | Low | Developer guide pinned `2026-08-05.1` | examples/prose bumped to `2026-08-05.2` |
| H-009 | High | Quote create accepted mixed-case `price_area` against resolution, then validate compared case-sensitively to uppercase resolution area | persist uppercase `price_area`; validate/snapshot compares are case-insensitive |
| H-010 | Medium | AI/BI import discrepancy used case-sensitive `grid_area_code` compare | local uppercase/whitespace normalize before mismatch |
| H-011 | High | Base-component parse treated lowercase `se3` as global (`null`) and underlay filter compared areas case-sensitively | shared `canonicalSwedishPriceArea` in parse + `filterBaseComponentsForUnderlay` |
| H-012 | High | Public fixed-offer completeness compared `price_areas` / area rows case-sensitively | canonicalize offer areas and area-price rows via `canonicalSwedishPriceArea` |
| H-013 | Medium | Portfolio monthly history filter compared `price_area_code` case-sensitively to uppercased query | canonicalize projection and route filter |
| H-014 | Medium | Application site/metering writers persisted raw `clean()` grid codes while merge used `normaliseGridAreaCode` | route explicit writers through `normaliseGridAreaCode` |
| H-015 | Low | Quote create uppercased `price_area` but not `grid_area_code` | persist + hash `canonicalQuoteGridAreaCode` (hash uses the same persisted value) |

## Open / blocked

| ID | Status | Note |
| --- | --- | --- |
| O-001 | BLOCKED | Full npm typecheck/test/lint/build — `node_modules` absent in this sandbox |
| O-002 | PENDING | Live quote create → validate E2E after deploy |
| O-003 | PENDING | Private/business legal-bundle → POA → supplier-switch E2E (PHASE-44) |
| O-004 | OPEN | Prefer one health merge onto main; close overlapping siblings `#75`–`#81` / `#83` |
| O-005 | FIXED_FORWARD | BL-002 variant (`platform_actor_contacts` broad authenticated SELECT) closed by `20260809123000_gridex_ops_bl_006_contacts_and_lookup_cache_read_isolation.sql`. Live check 2026-12-11: prod `platform_actor_contacts` has only `platform_admin_read` (authenticated, `gridex_user_is_platform_admin()`) and `service_role_read`. |
| O-006 | FIXED_FORWARD | BL-002 variant (`platform_address_lookup_cache` / `platform_energy_lookup_cache` broad authenticated SELECT) closed by the same migration `20260809123000_gridex_ops_bl_006_contacts_and_lookup_cache_read_isolation.sql` (2026-12-11 status update). |
| O-007 | FIXED_FORWARD | Fixed in code by commit `7bdebeab9` (`app/admin/network-owners/page.tsx:112`, `requirePlatformAdminAccess()` aligned with `gridex_user_is_platform_admin()`). Browser verification of import history still pending (2026-12-11). |
| O-008 | FIXED_FORWARD | Base conflict-count visibility landed via `#95` (`20260809131500`). PUBLIC grant residual closed post-`#108` by `20260811114500_post_108_health_security_residuals.sql` (supersedes unmerged `#106` / stale `20260810230000`). Authenticated SELECT on `actor_readiness_status` retained for `gridex_verified_grid_owners_v`; dashboard readiness views are service-role only. |

## Unverified / out of scope this pass

- Full quality-playbook / threat-model analyst suite against entire repository
- Nested JSONB timestamp rewriting (intentionally frozen at write)
- Production deploy of OPS source
- Changing `fullQuoteIntegrityPayload` to auto-uppercase `price_area` (would break existing lowercase quote hashes)
- Next database/RLS remediation workstream (program: one overlapping RLS branch at a time; BL-002 just merged)

## Verification executed

- `gridex:price-area-case-normalization-regression`
- `gridex:quote-null-grid-area-regression`
- `gridex:website-quote-integrity-regression`
- `gridex:aibi-grid-area-case-regression`
- `api:release:verify` (local)
- `api:docs-examples` / `api:docs-version`
- `api:compatibility`
- `gridex:explicit-input-preservation-regression`
