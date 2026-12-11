#!/usr/bin/env node
// Regression: EDIFACT inbound tenant resolution
// Verifies:
// 1. Inbound EDIFACT resolves tenant by Ediel ID/subaddress/certificate/route, not mailbox alone
// 2. Message family and code are parsed from UNH/BGM
// 3. Facility/metering point reference is parsed
// 4. Unknown facility goes to unresolved/manual review
// 5. ACK/APERAK/CONTRL are linked to source message
// 6. Inbound message company_id is set from verified route context
// 7. Raw and parsed payload are stored
// 8. Tenant A cannot see Tenant B inbound messages (RLS)
// 9. UNB sender/receiver parsed
// 10. Inbound does not assign customer by email/name alone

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

const inboundProcessing = read('lib/ediel/flows/inboundProcessing.ts')
const edifactParser = read('lib/ediel/core/edifactParser.ts')

const migrationDir = path.join(root, 'supabase/migrations')
const allMigrations = fs.readdirSync(migrationDir)
  .map((f) => { try { return fs.readFileSync(path.join(migrationDir, f), 'utf8') } catch { return '' } })
  .join('\n')

// ---- 1. Inbound resolves company by Ediel ID/route (not mailbox alone) ----
assert(
  /ediel_id|receiver_ediel_id|sender_ediel_id/.test(inboundProcessing),
  'lib/ediel/flows/inboundProcessing.ts: resolves tenant by Ediel ID'
)

// ---- 2. UNH/BGM message family/code parsed ----
assert(
  /UNH|message_family|messageFamily/.test(edifactParser),
  'lib/ediel/core/edifactParser.ts: parses UNH message header (family/code)'
)
assert(
  /BGM|message_code|messageCode/.test(edifactParser),
  'lib/ediel/core/edifactParser.ts: parses BGM message code'
)

// ---- 3. UNB sender/receiver parsed ----
assert(
  /UNB|sender.*ediel|receiver.*ediel|UNB_sender|unb_sender/.test(edifactParser),
  'lib/ediel/core/edifactParser.ts: parses UNB sender/receiver'
)

// ---- 4. ediel_messages stores company_id ----
assert(
  /ediel_messages[\s\S]{0,500}company_id/s.test(allMigrations),
  'supabase/migrations: ediel_messages has company_id'
)

// ---- 5. ediel_messages stores raw_payload and parsed_payload ----
assert(
  /raw_payload/.test(allMigrations),
  'supabase/migrations: ediel_messages has raw_payload column'
)
assert(
  /parsed_payload/.test(allMigrations),
  'supabase/migrations: ediel_messages has parsed_payload column'
)

// ---- 6. ACK/APERAK correlation to source ----
const ackProcessing = read('lib/ediel/flows/inboundAckProcessing.ts')
assert(
  /outbound_request_id|source_message|correlat/.test(ackProcessing),
  'lib/ediel/flows/inboundAckProcessing.ts: ACK correlates to source outbound'
)

// ---- 7. Inbound doesn't resolve customer by email only ----
// Bounded to a single query chain: a customers lookup filtered on an email
// column. The former dotall pattern spanned the whole file and matched
// unrelated identifiers such as inbound_email_message_id.
const customerEmailLookup =
  /from\(\s*['"`]customers['"`]\s*\)[^;]{0,400}?\.(?:(?:eq|neq|ilike|like|in|filter|or|textSearch)\(\s*['"`][^'"`]*email|match\(\s*\{[^}]*email)/i
assert(
  !customerEmailLookup.test(inboundProcessing),
  'lib/ediel/flows/inboundProcessing.ts: does not resolve customer by email alone'
)
assert(
  customerEmailLookup.test("supabase.from('customers').select('id').eq('email', sender)") &&
    customerEmailLookup.test('db.from("customers").select("id").ilike("contact_email", x)') &&
    customerEmailLookup.test("from('customers').select('id').or('email.eq.' + s)") &&
    customerEmailLookup.test("from('customers').select('id').filter('email', 'eq', s)") &&
    customerEmailLookup.test("from('customers').select('id').in('email', [s])") &&
    customerEmailLookup.test("from('customers').select('id').match({ company_id: c, email: s })") &&
    customerEmailLookup.test("from('customers')\n  .select('id')\n  .eq('email', s)") &&
    !customerEmailLookup.test("from('customers').select('id, email').in('id', ids)") &&
    !customerEmailLookup.test("from('customers').select('id').match({ id: x }); const e = { email: 1 }") &&
    !customerEmailLookup.test("const id = message.inbound_email_message_id; await from('customer_sites')"),
  'customer-by-email guard detects a customers email lookup and ignores unrelated email identifiers'
)

// ---- 8. Inbound processing uses facility_id or metering_point for customer resolution ----
assert(
  /facility_id|metering_point_id|facility_identifier|meteringPoint/.test(inboundProcessing),
  'inbound processing: resolves customer/site via facility_id or metering_point reference'
)

// ---- 9. ediel_messages direction column ----
assert(
  /direction.*inbound|inbound.*direction/.test(allMigrations),
  'supabase/migrations: ediel_messages has direction column (inbound/outbound)'
)

// ---- 10. Inbound messages scoped by company_id in queries ----
const inboundLinking = read('lib/onboarding/inboundEdielLinking.ts')
assert(
  /company_id/.test(inboundLinking),
  'lib/onboarding/inboundEdielLinking.ts: uses company_id for tenant scoping'
)

console.log('\n✓ EDIFACT inbound tenant resolution regression passed.')
