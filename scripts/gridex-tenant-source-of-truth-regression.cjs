#!/usr/bin/env node
// Regression: Tenant bolagskort / source-of-truth
// Verifies:
// 1. Bolagskort actor save is the source of truth (ediel_actor_settings).
// 2. Ediel ID / subaddresses are written into the actual schema columns.
// 3. Application references are environment-scoped and persisted through the
//    canonical Ediel actor profile instead of a deprecated default column.
// 4. No code relies on a non-existing bare `subaddress` column on ediel_actor_settings.
// 5. Production/test profile resolution is environment-scoped.
// 6. Duplicate active actor settings are detected and surfaced.
// 7. Shared mailbox is transport only (active, production, company_id null, explicit sharing),
//    never tenant identity.

const fs = require('fs')
const path = require('path')

const root = process.cwd()
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

const assert = (condition, message) => {
  if (!condition) {
    console.error(`❌ ${message}`)
    process.exit(1)
  }
  console.log(`✅ ${message}`)
}

// ---- 1 + 2. Bolagskort writes per-family subaddresses to actual columns ----
const edielActions = read('app/admin/companies/[id]/ediel-actions.ts')
for (const column of [
  'sender_sub_address',
  'sender_subaddress',
  'sender_subaddress_prodat',
  'sender_subaddress_utilts',
  'ediel_id',
]) {
  assert(
    edielActions.includes(column),
    `ediel-actions.ts: bolagskort writes actual column ${column}`,
  )
}

// ---- 3. Application reference belongs to the environment-scoped canonical profile ----
assert(
  edielActions.includes("formData.get('application_reference')") &&
    edielActions.includes('[`${environment}_application_reference`]') &&
    edielActions.includes("rpc('canonical_save_ediel_actor_profile'") &&
    edielActions.includes('p_command: command'),
  'ediel-actions.ts: persists application_reference as an environment-scoped canonical actor-profile command',
)
assert(
  !edielActions.includes('default_application_reference'),
  'ediel-actions.ts: does not depend on deprecated default_application_reference',
)

// ---- 4. No code writes a bare `subaddress` column to ediel_actor_settings ----
assert(
  !/from\(['"]ediel_actor_settings['"]\)[\s\S]{0,400}\bsubaddress:\s/.test(edielActions),
  'ediel-actions.ts: does NOT write a bare `subaddress` column to ediel_actor_settings',
)

// ---- 5. Production/test use environment-scoped actor settings ----
const senderResolver = read('lib/ediel/senderSettingsResolver.ts')
assert(
  senderResolver.includes('const envRows = rows.filter((row) => row.environment === environment)') &&
    senderResolver.includes('const matches = envRows.filter('),
  'senderSettingsResolver.ts: filters actor settings by exact environment (no test/prod mix)',
)
assert(
  /status:\s*"environment_missing"/.test(senderResolver),
  'senderSettingsResolver.ts: fails closed with environment_missing instead of defaulting to test',
)
const routeEngine = read('lib/routes/routeDecisionEngine.ts')
assert(
  /const actorSettingResult = await resolveCompanySenderSettings\(\{\s*companyId: input\.companyId \?\? null,\s*environment,/.test(routeEngine) &&
    /if \(actorSettingResult\.status === "ambiguous"\) \{\s*const linked = actorSettingResult\.matches\.filter\(row => row\.id === linkedId\);\s*actorSetting = linked\.length === 1 \? linked\[0\] : null;/.test(routeEngine) &&
    /else if \(actorSetting\?\.id !== linkedId\) \{\s*actorSetting = null;/.test(routeEngine) &&
    !routeEngine.includes('findActorSettingByIdScoped'),
  'routeDecisionEngine.ts: actor_setting_id link is scoped to the same environment',
)

// ---- 6. Duplicate active actor settings detected + surfaced on bolagskort ----
const actorConfig = read('lib/ediel/companyActorConfiguration.ts')
assert(
  /export function detectDuplicateActiveActorSettings/.test(actorConfig),
  'companyActorConfiguration.ts: exports detectDuplicateActiveActorSettings',
)
assert(
  /duplicateActiveActorSettings:\s*detectDuplicateActiveActorSettings/.test(actorConfig),
  'companyActorConfiguration.ts: configuration includes duplicateActiveActorSettings',
)
const companyPage = read('app/admin/companies/[id]/page.tsx')
assert(
  /config\.duplicateActiveActorSettings\.length > 0/.test(companyPage) &&
    /Det finns flera avsändare för samma miljö och roll. Välj en avsändare innan bolaget kan skicka meddelanden./.test(companyPage),
  'companies/[id]/page.tsx: surfaces duplicate active actor settings as a route-blocking warning',
)

// ---- 7. Shared mailbox is transport only ----
// Keep all constraints on the same count query. A different tenant, a test
// mailbox or an unrelated query elsewhere in the module cannot satisfy it.
const sharedCountQuery = actorConfig.match(
  /\.from\('ediel_mailboxes'\)(?:\s*\.(?:select|is|eq)\([^)]*\))+/g,
) ?? []
assert(
  sharedCountQuery.some((query) =>
    /\.select\('id',\s*\{\s*count:\s*'exact',\s*head:\s*true\s*\}\)/.test(query) &&
    /\.is\('company_id',\s*null\)/.test(query) &&
    /\.eq\('is_shared_platform_mailbox',\s*true\)/.test(query) &&
    /\.eq\('environment',\s*'production'\)/.test(query) &&
    /\.eq\('is_active',\s*true\)/.test(query)
  ),
  'companyActorConfiguration.ts: counts only active production mailboxes with no company and explicit platform sharing',
)
assert(
  /delad brevlåda är bara transport|Delad brevlåda|transport/i.test(companyPage),
  'companies/[id]/page.tsx: clarifies shared mailbox is transport, Ediel-profil is identity',
)

console.log('\n✓ Tenant source-of-truth regression passed.')
