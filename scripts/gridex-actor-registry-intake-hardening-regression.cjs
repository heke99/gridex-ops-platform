#!/usr/bin/env node
const fs = require('node:fs')

function read(file) {
  return fs.readFileSync(file, 'utf8')
}
function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`)
    process.exitCode = 1
  } else {
    console.log(`OK: ${message}`)
  }
}

const intakeForm = read('components/admin/customers/CustomerIntakeForm.tsx')
// actions.ts is a facade over split implementation parts; scan all of them.
const intakeActions = ['actions.ts', 'actions.part-1.ts', 'actions.part-2.ts', 'actions.part-3.ts', 'actions.part-4.ts']
  .map((file) => read(`app/admin/customers/${file}`)).join('\n')
const actorPage = read('app/admin/ediel/actors/page.tsx')
const actorActions = read('app/admin/ediel/actors/actions.ts')
const masterdataDb = read('lib/masterdata/db.ts')

assert(!intakeForm.includes('+ Lägg till ny nätägare'), 'tenant customer intake no longer offers add-new grid owner')
assert(!intakeForm.includes('+ Lägg till ny leverantör'), 'tenant customer intake no longer offers add-new supplier')
assert(!intakeForm.includes('newGridOwnerName'), 'grid owner free-text creation fields removed from intake UI')
assert(!intakeForm.includes('newCurrentSupplierName'), 'supplier free-text creation fields removed from intake UI')
assert(intakeForm.includes('Ingen verifierad nätägare kan väljas för bolaget') &&
  intakeForm.includes('kontrollera nätägarregistret, Ediel-id och rutten') &&
  intakeForm.includes('Lämna fältet tomt och spara kunden') && intakeForm.includes('disabled={gridOwners.length === 0}'),
  'intake explains verified grid-owner masterdata and permits an unknown network')
assert(intakeForm.includes('Leverantörer skapas inte från kundintaget'), 'intake explains supplier masterdata lock')
assert(intakeForm.includes('name="gridInvoiceFile"'), 'intake supports grid invoice upload as suggested data')

assert(!/\.from\("grid_owners"\)[\s\S]{0,600}\.insert\(/.test(intakeActions), 'customer intake action does not insert grid_owners')
assert(!/\.from\("electricity_suppliers"\)[\s\S]{0,600}\.insert\(/.test(intakeActions), 'customer intake action does not insert electricity_suppliers')
assert(intakeActions.includes('verified_for_customer_flow') && intakeActions.includes('actor_registry_status'), 'backend requires verified actor masterdata for intake selections')
assert(intakeActions.includes('grid_invoice_uploaded_suggested_data'), 'grid invoice creates data-quality issue as suggested data')
assert(intakeActions.includes('verificationLevel: "suggested"'), 'grid invoice is explicitly suggested, not verified')

assert(actorPage.includes('actorImportFile'), 'superadmin actor UI has XML/CSV upload')
assert(actorPage.includes('Importdiff och verifiering'), 'superadmin actor UI has importdiff/approval section')
assert(actorPage.includes('Verifiera för kundflöde'), 'superadmin actor UI can verify actor for customer flow')
assert(actorActions.includes('importPlatformActorsAction'), 'server action supports actor import')
assert(actorActions.includes('parseCompaniesXml'), 'server action parses companies.xml')
assert(actorActions.includes('parseActorCsv'), 'server action parses actor CSV')
const registry = read('lib/actor-registry/registryMarketSource.ts')
const ownerMigration = read('supabase/migrations/20270120679087_verified_grid_owner_link.sql')
const owner = ownerMigration.slice(ownerMigration.indexOf('CREATE FUNCTION public.ediel_verify_registry_grid_owner_v1('))
const group = read('supabase/migrations/20270120679089_verify_imported_grid_owners.sql')
assert(registry.includes("rpc('ediel_verify_registry_el_actor_v1'") && /data\.autoSendAllowed\s*!==\s*false/.test(registry) &&
  actorActions.includes('data.autoSendAllowed !== false') && owner.includes("'autoSendAllowed',false") &&
  owner.includes('WHERE NOT id=ANY(retained)') && group.includes("outcome->>'autoSendAllowed' IS DISTINCT FROM 'false'") &&
  !/auto_send_allowed\s*[:=]\s*true/i.test([actorActions, registry, owner, group].join('\n')),
  'actor route verification never grants automatic sending and retains existing approvals')
assert(actorActions.includes("rpc('ediel_verify_registry_grid_owner_v1'") &&
  actorActions.includes("rpc('ediel_verify_imported_grid_owners_v1'") &&
  group.includes('public.ediel_verify_registry_grid_owner_v1(p_actor_user_id,candidate.actor)') &&
  owner.includes('INSERT INTO public.grid_owners(company_id,environment,platform_market_actor_id') &&
  owner.includes("VALUES (NULL,'production',a.id") && owner.includes('UPDATE public.grid_owners SET platform_market_actor_id=a.id') &&
  owner.includes("WHERE id=g.id AND company_id IS NULL AND environment='production' AND ediel_id=legal") &&
  owner.includes('gridex_registry_import.refresh_grid_owners_v1(a.id)') &&
  actorActions.includes('await syncVerifiedSupplierToCustomerMasterdata(actorId, context.userId)') &&
  actorActions.includes(".eq('id', existing.data.id).is('company_id', null)") &&
  actorActions.includes('.insert({ ...payload, company_id: null, created_by: userId })'),
  'verified network and supplier actors bind to shared customer masterdata only')

assert(!masterdataDb.includes('return verifiedRows.length > 0 ? verifiedRows : rows.filter'), 'customer-flow masterdata list has no unsafe active-row fallback')
assert(masterdataDb.includes('return verifiedRows;'), 'customer-flow masterdata returns only verified rows')

if (process.exitCode) process.exit(process.exitCode)
console.log('Actor registry + intake hardening regression passed')
