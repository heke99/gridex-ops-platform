I found 13 active Postgres functions that hardcode the PRODAT message-type tuple with `E2SE6A`, and about 18 more that hardcode BPI strings. Some of the `E2SE6A` hits are written into the function body by a generator from TS, so they are not hand-written. Method: I parsed all 1,712 migrations and kept the last `CREATE [OR REPLACE] FUNCTION … AS $tag$` for each function, checking a sample against later `DROP FUNCTION` statements (none of the three I checked were dropped). Functions built through dynamic `EXECUTE` would be missed. All paths below are under `supabase/migrations/`.

## 1. Active SQL functions with Ediel literals

`E2SE6A` appears in 29 migrations, which matches the review. Most of those hits are generated JSON written into `*.editions` / `source_editions` tables, not function code.

**A. Functions that hardcode `E2SE6A` (the APERAK type `96A`/`E2SE6A`, or the UNH tuple `["PRODAT","D","97A","UN","E2SE6A"]`)**

| Function | Latest definition | Extra literals | Role |
|---|---|---|---|
| `gridex_ack_authority.apply_v1` | `20261001140000_…physical_outcome_owner.sql:121` | `96A`, BGM `34` | ACK application and routing of the outcome |
| `gridex_ack_authority.apply_before_committed_replay_v1` | `20261202160020_…canonical_receipt_status.sql:7` | `96A` | ACK application |
| `gridex_ack_authority.source_match_v1` | `20260930203615_…first14_and_committed_replay.sql:4` | `96A` | Validation (matches ACK to source) |
| `gridex_ediel_ack_guide.prodat_outcomes_v1` | `20260930231746_…immutable_scope.sql:17` | `96A`, BGM `27`/`34`, ERC `100` | Validation and outcome projection |
| `gridex_ediel_ack_guide.require_prodat_scope_v1` | same file `:46` | `96A` | Validation |
| `gridex_ediel_ack_guide.lock_prodat_scope_before_insert` (trigger) | same file `:86` | `96A` | Validation |
| `gridex_ediel_ack_guide.prodat_wire_responses_v1` | `20260930235457_…planned_response_authority.sql:57` | `96A`, `27`/`34`, `Z07` | Validation |
| `gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2` | `20261001014735_…raw_scope_replay_v2.sql:4` | `96A` | Validation |
| `gridex_ediel_ack_guide.message_reference_profile_violation_v1` | `20261001044856_…message_reference_bounds.sql:7` | `cfg` jsonb, generated | Validation |
| `gridex_ediel_ack_guide.unused_unh_violation_v1` | `20261001053253_…unused_unh_elements.sql:8` | `cfg` jsonb, generated | Validation |
| `gridex_received_sources.correction_wire_exact_v1` | `20260923231731_…correction_concern_capture.sql:131` | UNH tuple | Validation |
| `gridex_received_sources.rejected_z04h_identity_scope_v1` | `20261010102411_…rejected_z04h_identity_scope.sql:28` | UNH tuple | Validation |
| `gridex_ediel_header_negative_birth.classify_v1` | `20261010102349_…header_negative_birth.sql:21` | UNH tuple, `'23-DDQ-PRODAT'`, `Z04`/`Z13`/`Z25`, `89` | Validation and classification |

**B. Functions with BPI strings only** (`'23-DDQ-PRODAT'` appears 45 times across migrations, `'23-DGI-PRODAT'` 12 times, plus several E66/S02/E73 variants)
- `public.gridex_materialize_company_operational_routes`, `20260622150000_…extended_materializer.sql:99`. Literals: `23-DDQ-PRODAT`, `23-DGI-PRODAT`, `23-DDQ-UTILTS`, plus `'smime'`. Role: routing (route and ACK-mode materialisation).
- `public.gridex_enforce_supplier_utilts_outbound_v1`, `20260822130000_…central_engine.sql:153`. Literals: `23-DDQ-UTILTS`, `23-DDQ-E66-S/T`, `23-DDQ-S02-S`. Role: outbound validation.
- PRODAT origin binding (`23-DDQ-PRODAT`, role: binding and validation):
  - `public.ediel_reserve_brp_change_origin_v1` and `gridex_brp_changes.bind_message_v1`, `20260930230653…:24` and `:116`.
  - `public.ediel_reserve_metering_method_change_origin_v1` and `gridex_metering_method_changes.bind_message_v1`, `20260930232802…:5` and `:135`.
  - `gridex_metering_method_changes.recovery_source_v1` and `require_recovery_message_v1`, `20261001121001…:28` and `:86`.
  - `gridex_ediel_duplicate_responses.source_for_execution_v1`, `20261001124000…:45`.
  - `gridex_ediel_header_negative_birth.reply_application_v1` and `require_fresh_reply_process_v1`, `20261010102349…:200` and `:215`.
- E66/E73 validation and intake:
  - `gridex_vh_history.request_binding_v1`, `20261012212000…:233`: `23-DGI-E66-S/T`.
  - `gridex_billing_source.bases_v1`, `20261123204310…:85`, and `observations_e66_quarter_v1`, `20261123204330…:8` (also `'15 minutes'`): `23-DDQ-E66-S/T`.
  - `gridex_utilts_binding.e73_request_wire_range_v1`, `20261123210700…:95`: prefixes `23-DDQ-E66-` / `23-DGI-E66-`.
  - `gridex_e66_intake.mixed_grid_area_reply_basis_v1` and `step_mixed_grid_area_reply_v1`, `20261130005000…:21` and `:90`: `23-DDQ-E66-T`.

**C. `'PRODAT:D:97A'`.** No migration contains this colon-separated string. SQL uses the JSON tuple form shown in A. In TS the string appears in `lib/ediel/rulebook/versionSelector.ts`, `lib/ediel/verification/rulePackVerification.ts` and seven `lib/inbound-mail/*BirthProfile.ts` files.

**D. S/MIME.** `gridex_transport_exception.stage_v1` is the current S/MIME rule. Its latest definition is `20261006205324_ediel_production_all_family_smime.sql:7`, and it requires `mimeMode='ediel-smime-enveloped'` for every production outbound message (transport). It is called from `gridex_ediel_transport.mutate_v1` and `gridex_outbound_dispatch.mutate_v1`.

**E. Deadline intervals.** No active function contains `'3 days'`. The Z01→Z02 30-minute rule appears in SQL only as one-off `UPDATE` statements in `20260904090000_z01_parallel_sla_watchdog.sql:37-66`, not in a function. The authority is TS: `deadlinePolicy.ts:76-77` and `canonicalZ01BusinessResponseDeadlineMinutes()` at line 178. The intervals that do appear in active functions are operational timings, not Ediel deadlines:
- `gridex_ediel_transport.transient_refusal_due_v1`: `1 hour` (`20261202080010…:59`).
- `gridex_transport_exception.publish_v1`: `24 hours`.
- Outbox claim/recovery functions: `10 minutes`.
- `gridex_vh_history.coverage_v1`: `15/30 minutes` and `1 hour`, which look like resolution steps (PT15M etc.).

## 2. TS-to-SQL generator scripts

There are eight `scripts/generate-ediel-*.cjs` and three `generate-ediel-*.mjs` generators. They share one pattern, shown here with `generate-ediel-common-header-source.cjs` (30 lines):
- **Loader.** A local `load()` transpiles TS with `ts.transpileModule`, runs it with `new Function`, resolves `@/` and relative imports, and rejects any dependency outside the repo.
- **Inputs.** `guideRegistry.ts`, `prodatRulebook.ts`, `prodat26AFieldMatrix.ts`, `prodatAperakText.ts`, `ackGuidePolicy.ts` and `docs/ediel/masterplan-v2/registers/source_manifest.json`. The script itself is also an input. The `technicalType` is built from the guide's `associationAssignedCode` rather than written as a literal.
- **Hashes.** Each input file's sha256 goes into `inputManifest`, and `sourceVersion = sha256(JSON{inputManifest, catalog})`.
- **Output.** The script replaces `-- COMMON HEADER SOURCE PLACEHOLDER` in a new migration (passed as argv) with `INSERT INTO gridex_ediel_common_header.source_editions … '<json>'::jsonb`. If the placeholder is missing it throws ("Never rewrite a published projection"), so published editions stay frozen.

Variations:
- `generate-ediel-unused-unh-projection.cjs` also has a `--check` mode, which re-hashes the published edition and compares its projection with the current TS. It writes the edition as a comment block between `-- BEGIN/END …` markers and substitutes a `__UNUSED_UNH_PROJECTION__` token inside the function body. That is how `E2SE6A` ends up inside `unused_unh_violation_v1`.
- `generate-ediel-native-ack-guide-projection.cjs` uses `--migration`/`--repo-root`, the marker `-- CANONICAL ACK GUIDE PROJECTION PLACEHOLDER`, and `--check`. It stubs a runtime-only module with a throwing `Proxy`.
- `generate-ediel-ai-native-profile.mjs` loads TS through Vite `ssrLoadModule` instead.

**Can the pattern generate SQL from a registry?** Yes. A registry generator could emit:
1. a forward migration that inserts a hashed registry edition into a table, which SQL functions read at runtime (as the `ack_guide.editions` readers already do); or
2. inlined `cfg` constants via token substitution.

Option 1 is the only one that lets the 27.A switch on 2027-04-01 happen without a new function definition per literal. The A/B functions would each need one rewrite to read from the edition table.

## 3. Typecheck, lint and test entry points

- **package.json** (295 scripts): `typecheck` (tsc on `tsconfig.app.json`), `typecheck:scripts`, `typecheck:tests`, `typecheck:ediel-consolidation`, `test` (`vitest run`), `lint` (`eslint`), `ediel:rule-regression`, `ediel:canonical-consolidation-verify`, `ediel:masterplan-v2:integrity`, `ediel:masterplan-v2:test-coverage`, `gridex:ediel-route-matrix-regression`, `quality:large-file-budget`.
- **CI:**
  - `.github/workflows/ops-hardening.yml` runs typecheck (line 37), lint, `typecheck:scripts` and `typecheck:tests` (lines 73-75), Ediel UTILTS vitest (line 53), and `quality:large-file-budget` (line 92).
  - `ediel-masterplan-v2.yml:63-114` runs integrity, the test-coverage check, and the PRODAT/APERAK vitest suites.
  - About 35 `ediel-*-native.yml` workflows run native vitest against a database.
- **`scripts/check-large-source-file-budget.cjs`** (65 lines) reads `quality/large-source-file-budget.json`: `defaultMaximumLines: 1800`, with 0 grandfathered files. It scans `app/`, `lib/` and `scripts/` for `.ts/.tsx/.js/.mjs/.cjs`. **SQL and JSON are not counted**, so a generated JSON registry is exempt, but per-rule TS files are capped at 1,800 lines.
- **`scripts/ediel-normative-authority-guard.cjs`** (327 lines) scans `lib/`, `app/` and `components/`, skipping tests and `testing/`. It forbids:
  - the dead profile files (lines 7-13);
  - `const *UNH|VERSION|ASSOCIATION|GUIDE* = '…E2SE6A|E5SE5A…'` outside `NORMATIVE_LITERAL_ALLOWLIST` (line ~284);
  - `const *PRODAT|UTILTS*(CODES|MATRIX|PROFILES|RULES) = [`/`{` with 4 or more code literals outside `MATRIX_AUTHORITY_ALLOWLIST` (line ~291);
  - `guideVersion|guideRevision|associationAssignedCode|effectiveFrom|effectiveTo: '…'` outside the validity allowlist (line ~304);
  - imports of normative modules (`deadlinePolicy`, `guideRegistry`, `prodat26AFieldMatrix`, …) from operational code;
  - `.from('ediel_business_deadline_rules' | 'market_process_policies')`;
  - the legacy `ackModeForProcess` and `applicationReferenceForProcess`.

  **It does not scan SQL or `scripts/`, and it is not in CI.** It only runs through `gridex-ediel-route-matrix-regression.cjs:77` and `ediel-company-route-materialization-core-regression.cjs:4`, which are package.json-only.

## 4. Current central catalogues

Importer counts are rough `grep -rl` counts: all of app/lib/components/scripts/`__tests__`, and in brackets runtime only (app/lib/components).

| Catalogue | Lines | Importers | Content |
|---|---|---|---|
| `lib/ediel/rulebook/*` | 64 files | — | Also `canonicalEdielPolicy` (144 / [38]), `prodatRulebook` (23/[19]), `utiltsRulebook` (19/[14]), `ackGuidePolicy` (19/[8]) |
| `canonicalEdielFacade.ts` | 252 | 45 [36] | Functions only; delegates to the rulebooks |
| `deadlinePolicy.ts` | 417 | 6 [2] | `CANONICAL_EDIEL_DEADLINE_RULES` (line 76), pure data with source references |
| `guideRegistry.ts` | 349 | 20 [8] | `AUTHORITATIVE_EDIEL_GUIDES` (line 82), validity and `E2SE6A` (lines 131, 145) |
| `prodat26AFieldMatrix.ts` | 165 | 77 [39] | `PRODAT_26A_*` matrix (line 38); the version is in the identifier names |
| `fieldMatrix.ts` | 794 | 51 [28] | Mostly evaluator logic; `STATIC_FIELD_RULES` (line 417) |
| `utiltsFieldMatrix.ts` | 196 | 13 [8] | `UTILTS_25_A_3_FIELD_RULES` (line 46) |
| `mapEdielError.ts` | 48 | 8 [6] | `CANONICAL_EDIEL_ERRORS` (9 ERC/field rows) |

**Least disruptive to replace with a generated registry:**
1. `deadlinePolicy.ts`: few importers, pure rows, and already matrix-shaped.
2. `mapEdielError.ts`: small, and owns the ERC codes.
3. `utiltsFieldMatrix.ts` and `guideRegistry.ts`: data arrays with few importers, and the guide's validity is what drives the 27.A switch.

In each case, keep the existing exports as thin re-exports over the generated data. Keep `canonicalEdielFacade.ts` as the read API, since it is already the sanctioned consumer entry point. Leave `prodat26AFieldMatrix.ts` (77 importers, version-named exports) and the `fieldMatrix.ts` evaluator until last.

## 5. The TS loader used by scripts

There is no shared loader. Each script inlines its own:
- **`require.extensions['.ts']` hook plus `Module._resolveFilename` alias.** Used in `scripts/ediel-rule-regression.cjs:21-48` and `ediel-production-readiness-regression.cjs:21-46` (`transpileModule`, CommonJS, `esModuleInterop`). **It can read JSON:** the resolver falls back to the exact path and Node's native `.json` loader handles it, so default imports work.
- **Generator `load()` functions:**
  - `generate-ediel-native-ack-guide-projection.cjs` handles `.json` explicitly (`{__esModule:true, default: JSON.parse}`).
  - `generate-ediel-unused-unh-projection.cjs` also does, but only through `@/` paths; relative imports get `.ts` appended.
  - **`generate-ediel-common-header-source.cjs` cannot read JSON**: a JSON file would be passed to `transpileModule`.
- **Others:** Vite `ssrLoadModule` (`generate-ediel-ai-native-profile.mjs`) and `node --experimental-strip-types` (several package.json scripts) both support JSON. `jiti` is also installed.

`scripts/lib/read-source-module.cjs` only concatenates `*.part-N` source text; it does not execute anything. `tsconfig.json:16` has `resolveJsonModule: true`.