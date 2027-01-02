import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync, realpathSync} from 'node:fs'
import {isAbsolute, resolve} from 'node:path'
import {defineConfig} from 'vitest/config'

// Reconstructed historical composition: BASE source/default alias + snapshot
// repair + one committed ROOT AGT producer over fixed BASE canonical
// dependencies. The current kernel pair is separately pinned to delivered
// source231b9ef8, and its facade to the reviewed adoptedca892 source. None
// replaces the historical BASE aliases or their fixed canonical source bytes.
// Its BASE public creator alone receives a prospective legacy
// DTO hint. Two containment forwards and sixteen delivered current reader/guard
// forwards remain separately receipted phases before fresh ROOT owners. The
// OPS-04 forward is preceded only by the exact DB-05 TRUNCATE guard callback.
const root = realpathSync(resolve(__dirname, '..'))
const phase = process.env.GRIDEX_DB01_NATIVE_PHASE
const receiptPath = process.env.GRIDEX_DB01_NATIVE_RECEIPT
const statusPath = process.env.GRIDEX_NATIVE_STATUS
const sourcePath = process.env.GRIDEX_DB01_SOURCE_ROOT
if (!receiptPath || !statusPath || !sourcePath || !isAbsolute(sourcePath) || !['historical', 'current'].includes(phase ?? '')) {
  throw new Error('db01_owned_native_phase_inputs_required')
}
type GitInput = {mode: string; git_blob_oid: string; sha256: string}
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as {
  root_path: string; base_path: string; checkout_sha: string; base_sha: string
  required_input_paths: string[]; required_base_input_paths: string[]
  root_source: {blobs: Record<string, GitInput>}; base_source: {blobs: Record<string, GitInput>}
  historical_source_basis: {kind: string; default_alias: string;
    module_overrides: Array<GitInput & {specifier: string; path: string; source: string; revision: string}>;
    canonical_dependency_identity: Record<string, {base: GitInput; root: GitInput}>;
    kernel_basis: {source_revision: string; path: string; historical_alias: string; current_alias: string; base: GitInput; root: GitInput};
    kernel_legacy_basis: {source_revision: string; path: string; historical_alias: string; current_alias: string; base: GitInput; root: GitInput};
    canonical_facade_basis: {source_revision: string; path: string; historical_alias: string; current_alias: string; base: GitInput; root: GitInput};
    public_creator_input: Record<string, string>}
  current_database_basis: {kind: string; forwards: Array<GitInput & {path: string}>; schema_path: string}
  current_dependency_executions?: Array<GitInput & {path: string; status: string; exit_code: number}>
  current_s01_source_install?: {status: string; exit_code: number; donor_path: string; donor_sha256: string; source_schema_sha256: string; predecessor_definition_sha256: string; sql_sha256: string}
  current_guard_result?: {source_qualified_dependency_extensions?: Array<{name: string; identity: string[]; body_sha256: string}>; status: string; source_sha: string; source_schema_sha256: string; reader_function_names: number; helper_function_names: number; function_definitions: number; delivered_relation_objects: number; selected_logical_objects: number; mismatches: unknown[]; supplemental_donor_mismatches: unknown[]}
  current_api_schema_result?: {status: string; source_sha: string; rpc_paths: string[]}
  phases?: Record<string, {status: string; exit_code: number | null}>
  current_source_basis: string
}
const sourceRoot = realpathSync(sourcePath)
const head = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim()
if (receipt.root_path !== root || receipt.checkout_sha !== head || receipt.base_sha !== '56e58b95518ec4d5eef210ba16ba46228afb40ac' ||
    sourceRoot !== realpathSync(phase === 'historical' ? receipt.base_path : root)) {
  throw new Error('db01_native_source_identity_mismatch')
}
const producerPath = 'lib/ediel/testing/agtEngine.ts'
const producerHash = '88667a8e52f7ddee04ad5ccf81838a8c85e1567e73c48d9ada68f51c399cbfea'
const producerOid = 'f6043cabcabed22abc5f68a103fa873dc65e6a95'
const dependencies = ['lib/ediel/core/kernel.ts', 'lib/ediel/core/kernelLegacy.ts', 'lib/ediel/core/outboundOwnerWitness.ts',
  'lib/ediel/rulebook/canonicalEdielFacade.ts', 'lib/ediel/testing/tgtCanonicalDraftRoute.ts',
  'lib/ediel/testing/agtRuntime.ts', 'lib/ediel/testing/agtRegistry.ts',
  'lib/ediel/testing/positiveFixtureAuthority.ts', 'lib/ediel/production/lifeEventCertificationSource.ts']
const declaredInput = {source: 'BASE56', port: 'createEdielMessage', field: 'partyAddressId', when: 'historical_AGT_Z09_L7_before_INSERT',
  value_origin: 'existing_prospective_legacy_fixture_UUID', mutation: 'ONLY_partyAddressId',
  scope: 'one_exact_company_actor_profile_route_birth', restore: 'finally', authority: 'NO_authority_or_accepted_fact'}
const fileHash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
const sameInput = (a: GitInput | undefined, b: GitInput | undefined) => !!a && !!b && a.mode === b.mode &&
  a.git_blob_oid === b.git_blob_oid && a.sha256 === b.sha256
const basis = receipt.historical_source_basis, overlay = basis?.module_overrides?.[0]
if (receipt.required_input_paths?.length !== 60 || new Set(receipt.required_input_paths).size !== 60 ||
    receipt.required_base_input_paths?.length !== 35 || new Set(receipt.required_base_input_paths).size !== 35 ||
    basis?.kind !== 'reconstructed_public_births' || basis.default_alias !== 'BASE56' || basis.module_overrides?.length !== 1 ||
    overlay?.specifier !== '@/lib/ediel/testing/agtEngine' || overlay.path !== producerPath || overlay.source !== 'ROOT' ||
    overlay.revision !== head || overlay.mode !== '100644' || overlay.git_blob_oid !== producerOid || overlay.sha256 !== producerHash ||
    !sameInput(overlay, receipt.root_source?.blobs?.[producerPath]) || fileHash(resolve(root, producerPath)) !== producerHash ||
    execFileSync('git', ['rev-parse', `HEAD:${producerPath}`], {cwd: root, encoding: 'utf8'}).trim() !== producerOid ||
    receipt.current_source_basis !== 'ROOT_only_no_legacy_hint_wrapper' ||
    Object.keys(basis.public_creator_input ?? {}).length !== Object.keys(declaredInput).length ||
    Object.entries(declaredInput).some(([key, value]) => basis.public_creator_input?.[key] !== value) ||
    Object.keys(basis.canonical_dependency_identity ?? {}).length !== dependencies.length) {
  throw new Error('db01_native_reconstructed_birth_basis_required')
}
// The replay repair changed only inbound responses. Keep the prior producer
// auditable and reject a matching file copied onto an unrelated revision.
const agtRevision = 'fec78f7bedd652fb00e58f929806d91c94593b63'
const replyRevision = '9b36513071c82f6f645f496a45e9fb53637da212'
execFileSync('git', ['merge-base', '--is-ancestor', agtRevision, replyRevision + '^'], {cwd: root})
execFileSync('git', ['merge-base', '--is-ancestor', replyRevision, head], {cwd: root})
for (const [revision, oid, digest] of [
  [agtRevision + '^', 'eaf3f28312e2d90131c4edaae5ed2cb70823194e', '3bcda79a6daf7da078484dd814e939dea85e1f3f7cab9292ff0a1efc5e875cc6'],
  [agtRevision, '0877d54985f0c06a8461e63c252a4658fb18174e', 'e6565dd17fc6668974e1acf2305c894bff358ef3650bc97123246cad4d50f316'],
  [replyRevision + '^', '0877d54985f0c06a8461e63c252a4658fb18174e', 'e6565dd17fc6668974e1acf2305c894bff358ef3650bc97123246cad4d50f316'],
  [replyRevision, '9b8488da0a2e5a38f25948529e5a092e0aa416ce', '4e6583ad2e18be4e368a5087dd9fa368fc54378ef6505938468a0aba11bad67b'],
]) {
  const entry = execFileSync('git', ['ls-tree', revision, '--', producerPath], {cwd: root, encoding: 'utf8'}).trim()
  const bytes = execFileSync('git', ['show', revision + ':' + producerPath], {cwd: root})
  if (entry !== '100644 blob ' + oid + '\t' + producerPath || createHash('sha256').update(bytes).digest('hex') !== digest) {
    throw Error('db01_agt_producer_lineage_mismatch')
  }
  const outbound = bytes.toString('utf8').split('\n').slice(0, 910).join('\n') + '\n'
  if (createHash('sha256').update(outbound).digest('hex') !== '38c25e4496d00bf6c4fbe1e47af3c015f87349523d31eaea505166be57191c51') {
    throw Error('db01_agt_outbound_source_changed')
  }
}
// Keep all historical checks above and bind the successor to the same outbound command.
const outboundCommand = execFileSync('git', ['show', replyRevision + ':' + producerPath], {cwd: root, encoding: 'utf8'})
  .split('\n').slice(630, 910).join('\n') + '\n'
if (!readFileSync(resolve(root, producerPath), 'utf8').includes(outboundCommand)) throw Error('db01_agt_outbound_command_changed')
const agtSupport: Record<string, GitInput> = {
  "lib/ediel/systemTestPackages.ts": {
    "mode": "100644",
    "git_blob_oid": "e762427582cc644378dcc544589b94fd55261236",
    "sha256": "07c40f145f1db31fc1075c04ad6bc4441490ebc5a123a460e9edcd29d7185209"
  },
  "lib/time/instantMicros.ts": {
    "mode": "100644",
    "git_blob_oid": "330902bfff25237ec1db0581e2cbbd29b987388f",
    "sha256": "3db18ee4c5428b0f5f3c47ee433492e0c2d5f703755ae79926276aa47c910794"
  }
}
for (const [path, expected] of Object.entries(agtSupport)) {
  const entry = execFileSync('git', ['ls-tree', head, '--', path], {cwd: root, encoding: 'utf8'}).trim()
  if (entry !== '100644 blob ' + expected.git_blob_oid + '\t' + path ||
      !sameInput(receipt.root_source.blobs[path], expected) || fileHash(resolve(root, path)) !== expected.sha256) {
    throw Error('db01_agt_support_source_changed')
  }
}
const kernelPath = 'lib/ediel/core/kernel.ts'
const kernelRevision = '231b9ef84e5a9c5e737c44dc9d72dd33edb0b56c'
const expectedBaseKernel: GitInput = {mode: '100644', git_blob_oid: 'e768195621f24838e59274ea09b50031d00a978f',
  sha256: 'e375037eccec1bd140faeee524b86cc5ff9eec8b165e63c0cc9e8f4dcd5cc7b1'}
const expectedCurrentKernel: GitInput = {mode: '100644', git_blob_oid: '45d5bcb94a157e3723537cbd98558ff8b4fcb2f8',
  sha256: '3f4d40467c98f154b7110d788fcea2d3eca41b7ee8e61bfe796312955222db25'}
const kernelLegacyPath = 'lib/ediel/core/kernelLegacy.ts'
const expectedBaseKernelLegacy: GitInput = {mode: '100644', git_blob_oid: '7310ae00ef55e89ea85ef785a7f2540a7baf871d',
  sha256: 'b6680e10b8b743678b895804661a6e497740893bf778b274b871bfa34c3bab21'}
const expectedCurrentKernelLegacy: GitInput = {mode: '100644', git_blob_oid: '7364bf6244ce3c50eabf9f7b940e19f3aa8f57c2',
  sha256: 'acd94ba7b48801f72de4dcb556d7d20ae1700f97a663eac80c01716f6126e506'}
const kernelBasis = basis.kernel_basis
if (!kernelBasis || Object.keys(kernelBasis).length !== 6 || kernelBasis.source_revision !== kernelRevision ||
    kernelBasis.path !== kernelPath || kernelBasis.historical_alias !== 'BASE56' || kernelBasis.current_alias !== 'ROOT' ||
    !sameInput(kernelBasis.base, expectedBaseKernel) || !sameInput(kernelBasis.root, expectedCurrentKernel)) {
  throw new Error('db01_native_exact_kernel_basis_required')
}
const kernelLegacyBasis = basis.kernel_legacy_basis
if (!kernelLegacyBasis || Object.keys(kernelLegacyBasis).length !== 6 || kernelLegacyBasis.source_revision !== kernelRevision ||
    kernelLegacyBasis.path !== kernelLegacyPath || kernelLegacyBasis.historical_alias !== 'BASE56' || kernelLegacyBasis.current_alias !== 'ROOT' ||
    !sameInput(kernelLegacyBasis.base, expectedBaseKernelLegacy) || !sameInput(kernelLegacyBasis.root, expectedCurrentKernelLegacy)) {
  throw new Error('db01_native_exact_kernel_legacy_basis_required')
}
execFileSync('git', ['merge-base', '--is-ancestor', kernelRevision, head], {cwd: root})
const canonicalFacadePath = 'lib/ediel/rulebook/canonicalEdielFacade.ts'
const canonicalFacadeRevision = 'ca892c14643181656e842bf4d8ffa8b6d829dec2'
const expectedBaseFacade: GitInput = {mode: '100644', git_blob_oid: 'a170889bc7a9463e757302989cb596e30f527c6f',
  sha256: 'd395ebef617da8181879605aaf486cae889950316af7e1967d83525ece6a2d8f'}
const expectedCurrentFacade: GitInput = {mode: '100644', git_blob_oid: 'e72d39b2fbc285ad6048909fe764e3e690763a7d',
  sha256: 'aa0a693d950f5eb7e8efed5b4185bf626b9fcf6abebd8fb500c3f333a7ee7bbc'}
const canonicalFacadeBasis = basis.canonical_facade_basis
if (!canonicalFacadeBasis || Object.keys(canonicalFacadeBasis).length !== 6 || canonicalFacadeBasis.source_revision !== canonicalFacadeRevision ||
    canonicalFacadeBasis.path !== canonicalFacadePath || canonicalFacadeBasis.historical_alias !== 'BASE56' || canonicalFacadeBasis.current_alias !== 'ROOT' ||
    !sameInput(canonicalFacadeBasis.base, expectedBaseFacade) || !sameInput(canonicalFacadeBasis.root, expectedCurrentFacade)) {
  throw new Error('db01_native_exact_canonical_facade_basis_required')
}
execFileSync('git', ['merge-base', '--is-ancestor', canonicalFacadeRevision, head], {cwd: root})
for (const path of dependencies) {
  const input = basis.canonical_dependency_identity[path], baseInput = receipt.base_source?.blobs?.[path], rootInput = receipt.root_source?.blobs?.[path]
  const exactPair = path === kernelPath ? sameInput(baseInput, expectedBaseKernel) && sameInput(rootInput, expectedCurrentKernel)
    : path === kernelLegacyPath ? sameInput(baseInput, expectedBaseKernelLegacy) && sameInput(rootInput, expectedCurrentKernelLegacy)
    : path === canonicalFacadePath ? sameInput(baseInput, expectedBaseFacade) && sameInput(rootInput, expectedCurrentFacade)
    : path === 'lib/ediel/testing/agtRegistry.ts' ? sameInput(baseInput, {'mode': '100644', 'git_blob_oid': 'cda67118a91ae5910b93ce9935341668a596671b', 'sha256': '08f9eb2894eccafe751ce2d332fd9fbc685ac66dbf6f0a442d0cbd4b83017996'}) && sameInput(rootInput, {'mode': '100644', 'git_blob_oid': '14eaa44a57c6b3f69cdda4aa0920382f01523587', 'sha256': 'b201ea1263b77346d16ad8b5fd68840e682f00f765cf990f07776df5fa9c114a'})
    : sameInput(baseInput, rootInput)
  if (!input || !sameInput(input.base, baseInput) || !sameInput(input.root, rootInput) || !exactPair ||
      baseInput?.mode !== '100644' || !receipt.required_input_paths.includes(path) || !receipt.required_base_input_paths.includes(path) ||
      fileHash(resolve(receipt.base_path, path)) !== baseInput.sha256 || fileHash(resolve(root, path)) !== rootInput?.sha256) {
    throw new Error(`db01_native_BASE_canonical_dependency_mismatch:${path}`)
  }
}
// Pin delivered SQL independently of self-consistent receipt fields. A current
// TS caller over BASE SQL is insufficient: actual functions, surrounding guard
// relations/ACL/triggers and PostgREST visibility must qualify before admission.
export const currentReaderForwards: Array<GitInput & {path: string}> = [
  {
    "path": "supabase/migrations/20261006173100_ediel_customer_wire_partition_headers_arrays.sql",
    "mode": "100644",
    "git_blob_oid": "cda02a8b4998e001bf89291caf48ec6b90e637d4",
    "sha256": "c55df843fa1275d2ee2899e57866c85520f36d8ace1ac65da671b118bd79b7d3"
  },
  {
    "path": "supabase/migrations/20261006231000_ediel_confirmed_death_final_response.sql",
    "mode": "100644",
    "git_blob_oid": "9ba1b75ede091e2440218e872e7e149c39a4e686",
    "sha256": "8075ab1d97959b9a74df61a1d6bb83a9c157090494c0bcc0f5958588b3fbd47e"
  },
  {
    "path": "supabase/migrations/20261006235000_ediel_confirmed_death_application_scope.sql",
    "mode": "100644",
    "git_blob_oid": "3b6300acfaeab51d4d699b88c8cb1cd9b775daa4",
    "sha256": "59dc29a939be1351f45581361076599e09619b09b1fc8510fcda17e03dbc91bd"
  },
  {
    "path": "supabase/migrations/20261007000503_ediel_technical_ack_long_reference_prefix.sql",
    "mode": "100644",
    "git_blob_oid": "20a12d8ef68fb804b3b1c909bf50c6e1e56b721e",
    "sha256": "2800d3c35da6edf5ef4f3715b2876bd96fe8d05fd55e921f8c7ca4704316d22e"
  },
  {
    "path": "supabase/migrations/20261007132500_ediel_switch_cancellation_original_method.sql",
    "mode": "100644",
    "git_blob_oid": "e6a631ccbd666851a8c0a876095ea8815a39484a",
    "sha256": "9f64ac10d037d5084520d22706fa3d351621d091f5ece54ad8896105223e4086"
  },
  {
    "path": "supabase/migrations/20261009082553_ediel_switch_cancellation_customer_masterdata_preparation.sql",
    "mode": "100644",
    "git_blob_oid": "aab9565e638c6025c8db76c99fafed59486b28ad",
    "sha256": "d1d5ed8a3731f281826de39e4ebd4868a3090016dfef4544d6964352242cf351"
  },
  {
    "path": "supabase/migrations/20261010102349_ediel_assigned_prodat_header_negative_birth.sql",
    "mode": "100644",
    "git_blob_oid": "7bba19fa06cef4d8c60abb4349ed3c4f5a7a1320",
    "sha256": "0c745ddeef89c0ca3021ad73354bc0cc16b32b2ae4cb99b171003538bf26c372"
  },
  {
    "path": "supabase/migrations/20261010102455_ediel_prodat_customer_masterdata_original_read.sql",
    "mode": "100644",
    "git_blob_oid": "730afffea8c8d3f06e1ea88c16b752ddd3dffd3d",
    "sha256": "3e22786c3c3c7ea329ecba218bbfa7ec70dfd7b8124f8db867e639e8e9e7b91f"
  },
  {
    "path": "supabase/migrations/20261010120209_ediel_consumed_header_update_and_ack_scope_replay.sql",
    "mode": "100644",
    "git_blob_oid": "f2df4c8a99fbdda30e715dcc008f0f132dabdaf2",
    "sha256": "a4d898895b04153e463712272e7d6dff525f312784fdce86e9fa2482d2f29191"
  },
  {
    "path": "supabase/migrations/20261010124755_ediel_assigned_negative_ack_arrival_date_scope.sql",
    "mode": "100644",
    "git_blob_oid": "5947d86893b3104468f62440b61f7ba7873ef432",
    "sha256": "8a12e539c58ede63b61105bcff6c94ae63c6d22927362f53cc1c823a02267158"
  },
  {
    "path": "supabase/migrations/20261010140411_ediel_common_header_negative_domain_owner_scope.sql",
    "mode": "100644",
    "git_blob_oid": "a38e12fe74d831ad5f79ae8ed5b563d28e9a2fdb",
    "sha256": "e615bbf4d0c4a46628284a6dcdb84d973b6732c9d0662f7e20fa52925df51457"
  },
  {
    "path": "supabase/migrations/20261012120000_ediel_utilts_source_quantity_quality_v2.sql",
    "mode": "100644",
    "git_blob_oid": "b6ba2018eafe08a6ba67c7ff307ba51c33a2b604",
    "sha256": "6646ea2bd9f819736ece5c943148c575238e55702a201fcc9b26f46e0f998af9"
  },
  {
    "path": "supabase/migrations/20261019043000_ediel_retained_contrl_source_prefilter.sql",
    "mode": "100644",
    "git_blob_oid": "cc00cae05dad948b1680ef83c55b356cd12b702a",
    "sha256": "f248ec8dab18e1b4b4c2cd6f8da73f538d15030ccabb6bf0281080797d586b02"
  },
  {
    "path": "supabase/migrations/20261019140000_ediel_ops04_controlled_live_evidence.sql",
    "mode": "100644",
    "git_blob_oid": "6ddf94077699971f13dba1498b20583bde5164af",
    "sha256": "5691b79a523a4db6b3335f52661b0f76ac124cbf61bfcde36b618f2cac3b4954"
  },
  {
    "path": "supabase/migrations/20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql",
    "mode": "100644",
    "git_blob_oid": "a7eefc681e30e07ed40be689e046a39e0d4c7bff",
    "sha256": "cc514c291e2b8f91c2b5ec1a591a4731bd3c586210941ab8c28f5d7c5f3b2734"
  },
  {
    "path": "supabase/migrations/20261021094313_ediel_swedish_utilts25a5_inbound_profile_supersession.sql",
    "mode": "100644",
    "git_blob_oid": "5ca331bd6970a50eae108234c8cab44bf18f43f0",
    "sha256": "8b51a7dfea2eec7019775f6cfccb0ce4692af517f8e1919794ea65c796155fb1"
  }
]
const currentDatabase = receipt.current_database_basis
if (!currentDatabase || Object.keys(currentDatabase).length !== 3 || currentDatabase.kind !== 'BASE56_repair_two_forwards_plus_delivered_reader_guard_closure' ||
    currentDatabase.schema_path !== 'supabase/schema.sql' || currentDatabase.forwards?.length !== currentReaderForwards.length ||
    currentReaderForwards.some((expected, index) => {
      const declared = currentDatabase.forwards[index]
      return !declared || Object.keys(declared).length !== 4 || declared.path !== expected.path || !sameInput(declared, expected) ||
        !sameInput(receipt.root_source?.blobs?.[expected.path], expected) || !receipt.required_input_paths.includes(expected.path) ||
        fileHash(resolve(root, expected.path)) !== expected.sha256 ||
        execFileSync('git', ['rev-parse', `HEAD:${expected.path}`], {cwd: root, encoding: 'utf8'}).trim() !== expected.git_blob_oid
    })) {
  throw new Error('db01_native_current_reader_guard_basis_required')
}
// Same exact source-qualified extension identities required by the workflow.
const s01DependencyExtensions = [
  {
    "name": "gridex_utilts_binding.esco_local_time_v1",
    "identity": [
      "gridex_utilts_binding",
      "FUNCTION",
      "esco_local_time_v1(text, text)"
    ],
    "body_sha256": "45b07776f975f4285e0691642071da7c722862577f9dd2872f13e8bc80350ed1"
  },
  {
    "name": "gridex_utilts_binding.require_s01_l359_basis_v1",
    "identity": [
      "gridex_utilts_binding",
      "FUNCTION",
      "require_s01_l359_basis_v1(uuid, uuid)"
    ],
    "body_sha256": "7e0f5b2674a1c6a9b23eac66f3e16873e76f00eb2057617458e5ecc954377269"
  },
  {
    "name": "gridex_utilts_binding.s01_l359_area_identity_v1",
    "identity": [
      "gridex_utilts_binding",
      "FUNCTION",
      "s01_l359_area_identity_v1(jsonb, text)"
    ],
    "body_sha256": "2a435fae6a521b93e327c2931af685a1527b6f2e360d75d1b92472665e702651"
  },
  {
    "name": "gridex_utilts_binding.s01_l359_item_matches_v1",
    "identity": [
      "gridex_utilts_binding",
      "FUNCTION",
      "s01_l359_item_matches_v1(jsonb, jsonb)"
    ],
    "body_sha256": "0c16b7b82ae38b73eed6c81f9249d1ec485bab4401885e2f00f1c632769f55c8"
  }
]
const currentSchemaSha = fileHash(resolve(root, currentDatabase.schema_path))
const isDeclarationGuardCapture = [
  '406ea36e9c8b3c0ef403925ebf050f1aa3d7e6483d7a6cb7a225b69ecef883ac',
  '66c01e5981ed81eef35e3e7e408cec0b16a991ba9298bd53314ee435069edbae',
  '14ee8db3cd2782ffb60ffe509c08f809821bc038e22900eddff4d269e509a19a',
  'f38815b254f76906d016f83a600a3d6bddc05ed75567e77022b4d594905b9ad2',
  '549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f',
  '6ce5e81801d0609cc88552e9ff136ae252b5c52157b8dbffbeb10bf8d13f11e8','9bf7c28741b4f094c55c30901e7c311b199cfffe41255e27d39d09615ddb51a3','836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd','800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28','4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365','a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef','52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff','74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6','f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55','c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add','57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f','d7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d','42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0','92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb','b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99','f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7','ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f','b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25','77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2','025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9','bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd',
].includes(currentSchemaSha)
// The genuine CI capture adds the reviewed UTILTS missing-BGM reader (20261202030001).
const isUtiltsMissingBgmCapture = ['549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f', '6ce5e81801d0609cc88552e9ff136ae252b5c52157b8dbffbeb10bf8d13f11e8','9bf7c28741b4f094c55c30901e7c311b199cfffe41255e27d39d09615ddb51a3','836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd','800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28','4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365','a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef','52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff','74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6','f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55','c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add', '57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f','d7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d','42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0','92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb','b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99','f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7','ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f','b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25','77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2','025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9','bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 025b4f3c (step-1 schema batch PR #1336, S1-E PR #1331) adds the normalised Swedish identity functions to the reader
// closure and changes customer_masterdata.basis_v1, regulated_supply.scope_v1 and supply_rescission.scope_v1.
// bdd7df35 (step-2 train PR #1349) and 81fd49fe (step-3 train PR #1354) keep the 025b4f3c reader and guard profile.
const isS1IdentityCapture = ['025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9', 'bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// efefef38 (20261226300000) adds z02_readable_wire_v1 with its ACL to the reader and guard closures.
const isZ02ReadableCapture = ['efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 1dffd96a (20261227000000, 20261227800000) adds five guard functions with their ACLs, one of them a reader.
const isSupplyReceptionCapture = ['1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 86d9716a (20261226700000, 20261227100000) adds fifteen guard functions, all of them readers, and releases
// header_company_basis_v1. Two of the fifteen existed before, registry_snapshot_v1 and registry_basis_v1.
const isRegisteredBasisCapture = ['86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 2c968466 (20261227200000, 20261227300000) adds five guard functions, four of them readers. One of the five existed
// before, gridex_normalize_org_number.
const isWrongRecipientCapture = ['2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 1017ed72 (20261230000000, 20261231000000) adds six guard functions, three of them readers.
const isCorrectedSourcesCapture = ['1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// e21ac3ce (20270102213000) adds three guard functions, all of them readers.
const isReplyRoutesCapture = ['e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// ec059ee5 (20261229000000 to 20270120540091) brings 55 guard functions into the scope, seventeen of them readers, and releases two.
const isCollection11Capture = ['ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 3ebb69f0 (20270120500000 to 20270120596000) brings sixteen guard functions into the scope, seven of them readers, and releases one.
const isCollection12Capture = ['3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 256f9fae (20270120593001 to 20270120631001) brings twenty-four guard functions into the scope, eleven of them readers.
const isCollection13Capture = ['256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 46c086d9 (20270120632001 to 20270120640001) brings two guard functions into the scope, one of them a reader.
const isCollection14Capture = ['46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 2e273fc7 (20270120641001 to 20270120679071) brings 35 guard functions into the scope, 11 of them readers.
const isCollection15Capture = ['2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 2cc69f70 (20270120679278 to 20270120680052) brings 11 guard functions into the scope, 11 of them readers.
const isCollection16Capture = ['2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// cc63930d (20270120680220 to 20270120680627) brings 3 guard functions into the scope, 2 of them readers.
const isCollection17Capture = ['cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
// 539369de (20270120680650 to 20270120680694) brings three guard functions into the scope, two of them readers.
const isCollection20Capture = ['539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'].includes(currentSchemaSha)
const expectedGuardCounts = isCollection20Capture
  ? {functions: 566, relations: 22, objects: 1263, readers: 327}
  : isCollection17Capture
  ? {functions: 563, relations: 22, objects: 1257, readers: 325}
  : isCollection16Capture
  ? {functions: 560, relations: 22, objects: 1247, readers: 323}
  : isCollection15Capture
  ? {functions: 549, relations: 22, objects: 1223, readers: 312}
  : isCollection14Capture
  ? {functions: 517, relations: 22, objects: 1151, readers: 301}
  : isCollection13Capture
  ? {functions: 515, relations: 22, objects: 1145, readers: 300}
  : isCollection12Capture
  ? {functions: 491, relations: 22, objects: 1097, readers: 289}
  : isCollection11Capture
  ? {functions: 476, relations: 22, objects: 1065, readers: 282}
  : isReplyRoutesCapture
  ? {functions: 423, relations: 22, objects: 953, readers: 265}
  : isCorrectedSourcesCapture
  ? {functions: 420, relations: 22, objects: 947, readers: 262}
  : isWrongRecipientCapture
  ? {functions: 414, relations: 22, objects: 935, readers: 259}
  : isRegisteredBasisCapture
  ? {functions: 409, relations: 22, objects: 925, readers: 255}
  : isSupplyReceptionCapture
  ? {functions: 395, relations: 22, objects: 893, readers: 241}
  : isZ02ReadableCapture
  ? {functions: 390, relations: 22, objects: 883, readers: 240}
  : isS1IdentityCapture
  ? {functions: 389, relations: 22, objects: 881, readers: 239}
  : isUtiltsMissingBgmCapture
  ? {functions: 386, relations: 22, objects: 875, readers: 236}
  : isDeclarationGuardCapture
  ? {functions: 384, relations: 22, objects: 871, readers: 235}
  : {functions: 383, relations: 18, objects: 864, readers: 235}
const declarationGuardPath = 'supabase/migrations/20261129215100_reject_overlapping_ediel_customer_declarations.sql'
const declarationGuardInput: GitInput = {
  mode: '100644',
  git_blob_oid: 'f2b6e40612fddcd4ec6ed684d78c95335b48ef2d',
  sha256: '8840ebac0380b37528d6757592849cf2293f89dec655284d8b4dd1cc6d3cbe56',
}
const declarationGuardRecords = receipt.current_dependency_executions?.filter(row => row.path === declarationGuardPath) ?? []
if (phase === 'current' && (
    isDeclarationGuardCapture
      ? declarationGuardRecords.length !== 1 || declarationGuardRecords[0].status !== 'PASS' ||
        declarationGuardRecords[0].exit_code !== 0 || !sameInput(declarationGuardRecords[0], declarationGuardInput) ||
        !sameInput(receipt.root_source.blobs[declarationGuardPath], declarationGuardInput) ||
        fileHash(resolve(root, declarationGuardPath)) !== declarationGuardInput.sha256
      : declarationGuardRecords.length !== 0)) {
  throw new Error('db01_native_exact_declaration_guard_forward_required')
}
if (phase === 'current' && (['current_guard_preparation', 'current_read_forwards', 'current_guard_qualification', 'current_api_schema'].some(name =>
    receipt.phases?.[name]?.status !== 'PASS' || receipt.phases[name].exit_code !== 0) ||
    receipt.current_s01_source_install?.status !== 'PASS' || receipt.current_s01_source_install.exit_code !== 0 ||
    receipt.current_s01_source_install.donor_path !== 'supabase/migrations/20261023201053_ediel_s01_area_aggregate_identity.sql' ||
    receipt.current_s01_source_install.donor_sha256 !== 'ae647d1d240a2e3cfa202906766eed3b13f6d5d15a0afd14885fe36b63da4a5d' ||
    receipt.current_s01_source_install.predecessor_definition_sha256 !== '11de04c3af4dd571693cfe8b249d3a30fc163848a78d1e7aee287ab3c093a7b6' ||
    receipt.current_s01_source_install.sql_sha256 !== 'deafe7916db6e2c82f7c66cacc9560f1fd44d539e6a9129e115dce658864580b' ||
    receipt.current_s01_source_install.source_schema_sha256 !== currentSchemaSha ||
    receipt.current_guard_result?.status !== 'PASS' || receipt.current_guard_result.source_sha !== head ||
    receipt.current_guard_result.reader_function_names !== expectedGuardCounts.readers ||
    receipt.current_guard_result.helper_function_names !== expectedGuardCounts.functions ||
    receipt.current_guard_result.function_definitions !== expectedGuardCounts.functions + (isCollection15Capture ? 4 : isCollection12Capture ? 1 : 0) ||
    receipt.current_guard_result.delivered_relation_objects !== expectedGuardCounts.relations ||
    receipt.current_guard_result.selected_logical_objects !== expectedGuardCounts.objects ||
    !Array.isArray(receipt.current_guard_result.supplemental_donor_mismatches) || receipt.current_guard_result.supplemental_donor_mismatches.length !== 0 ||
    JSON.stringify(receipt.current_guard_result.source_qualified_dependency_extensions) !== JSON.stringify(s01DependencyExtensions) ||
    !Array.isArray(receipt.current_guard_result.mismatches) || receipt.current_guard_result.mismatches.length !== 0 ||
    receipt.current_api_schema_result?.status !== 'PASS' || receipt.current_api_schema_result.source_sha !== head ||
    JSON.stringify(receipt.current_api_schema_result.rpc_paths) !== JSON.stringify([
      '/rpc/ediel_read_prodat_h_accepted_original_v1', '/rpc/ediel_read_prodat_customer_masterdata_original_v1']) ||
    receipt.current_guard_result.source_schema_sha256 !== currentSchemaSha)) {
  throw new Error('db01_native_actual_current_guard_qualification_required')
}

const status = JSON.parse(readFileSync(statusPath, 'utf8')) as Record<string, string>
if (status.API_URL !== 'http://127.0.0.1:54321' || !status.SERVICE_ROLE_KEY || !status.ANON_KEY) throw new Error('owned_local_supabase_required')
process.env.NEXT_PUBLIC_SUPABASE_URL = status.API_URL
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = status.ANON_KEY
process.env.SUPABASE_SERVICE_ROLE_KEY = status.SERVICE_ROLE_KEY

export default defineConfig({
  resolve: {alias: [...(phase === 'historical' ? [{find: /^@\/lib\/ediel\/testing\/agtEngine$/, replacement: resolve(root, producerPath)}] : []),
    {find: '@', replacement: sourceRoot},
    {find: /^server-only$/, replacement: resolve(root, 'node_modules/next/dist/compiled/server-only/empty.js')}]},
  test: {environment: 'node', include: ['scripts/ediel-db01-legacy-address-containment-native.test.ts'],
    setupFiles: [resolve(sourceRoot, 'scripts/helpers/ediel-native-permission-catalog.setup.ts')],
    testTimeout: 240000, hookTimeout: 240000, fileParallelism: false},
})
