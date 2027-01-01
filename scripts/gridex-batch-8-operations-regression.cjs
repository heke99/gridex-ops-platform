/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs')
const path = require('path')

const root = process.cwd()
// TypeScript sources are formatter-dependent (single vs double quotes); the
// static assertions below are structural, so quotes are normalized for
// .ts/.tsx haystacks to keep the checks meaningful across formatter runs.
function read(file) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  return /\.(ts|tsx)$/.test(file) ? source.replace(/"/g, "'") : source
}
function assert(cond, msg) { if (!cond) { console.error('FAIL:', msg); process.exitCode = 1 } }

function compact(file) { return read(file).replace(/\s+/g, ' ') }

const facade = read('lib/website/customerApplications.ts')
const application = compact('lib/website/customerApplicationProcess.ts')
const commit = compact('lib/website/customerApplicationCommit.ts')
const persistence = compact('lib/website/customerApplicationPersistence.ts')
const continuation = compact('lib/website/customerApplicationRepair.ts')
const mail = compact('lib/website/customerApplicationCommunication.ts')
const status = compact('lib/website/customerApplicationStatus.ts')
const checkout = compact('lib/website/publicCheckoutResult.ts')
assert(facade.includes("export { processWebsiteCustomerApplication } from './customerApplicationProcess'") &&
  facade.includes("continueWebsiteCustomerApplication, repairWebsiteCustomerApplication } from './customerApplicationRepair'"),
  'the public facade must select the checked application and continuation modules')

const resendWebhookEvents = read('lib/email/resendWebhookEvents.ts')
assert(!resendWebhookEvents.includes(`log.event_key === 'contract.application_received'
    ? ['contract.confirmation_sent', 'contract.cooling_off_sent']`), 'application_received provider webhook must not infer legal sent events')
assert(resendWebhookEvents.includes("emitCommunicationSentDomainEvents(sentLog)"), 'Resend sent webhook must emit only actual sent communication domain events')
const emailDomainEvents = read('lib/email/emailDomainEvents.ts')
assert(emailDomainEvents.includes("'contract.confirmation_sent'") && emailDomainEvents.includes("'contract.cooling_off_sent'"), 'email sent domain events must be tied to canonical legal mail event keys')
assert(!emailDomainEvents.includes("'contract.application_received'"), 'application_received must not emit confirmation/cooling legal sent events')
assert(application.includes('agreementConfirmationEligible = Boolean( email && contract?.status === WEBSITE_APPLICATION_SIGNED_CONTRACT_STATUS && contract?.signed_at && publicOffer && selectedOfferReference && contractLegalMailEvidenceReady({ acceptanceIds: legalAcceptanceIds, legalVersions: legalAcceptanceVersions, }), );') &&
  application.includes('responsePayload.can_send_agreement_confirmation = agreementConfirmationEligible;'),
  'website application must separate legal-mail readiness from switch readiness')

// The initial request commits a continuation, not a notification of delivery.
assert(application.includes('await commitWebsiteApplication(commit)') &&
  commit.includes('if (!workflow.continuationJobId)') &&
  commit.includes("communication: { triggered: [], queued: [], sent: [], failed: [], pending: true, source_of_truth: 'communication_logs'") &&
  ![application, commit, continuation].some(source => /contract\.(confirmation_sent|cooling_off_sent)|emitCommunicationSentDomainEvents/.test(source)),
  'website application must not emit confirmation/cooling sent webhooks before actual mail send')
assert(continuation.includes('await dispatchInitialWebsiteApplicationEmails({') &&
  mail.includes("const events = [ 'contract.application_received', ...(legalMailReady ? ['contract.confirmation_sent', 'contract.cooling_off_sent'] : []), ];") &&
  mail.includes('for (const eventKey of events) { const result = await triggerEmailEvent({') &&
  !mail.includes('emitDomainEvent(') &&
  /if \(eventType === 'email\.sent'\) \{[^}]*await emitCommunicationSentDomainEvents\(sentLog\)/.test(resendWebhookEvents),
  'legal messages are queued only after legal checks and the sent event requires the provider receipt')
assert(application.includes('const normalizedRaw = normalizeRawApplication(input.rawBody)') &&
  application.includes('ApplicationSchema.safeParse(normalizedRaw)'), 'customer applications must normalize simplified payloads')
assert(application.includes("status: 422, code: 'validation_error', stage: 'validation'") &&
  persistence.includes('status: error.status'), 'validation errors must return 422')
assert(application.includes('error_stage: appError.stage') && persistence.includes('error_stage: error.stage'),
  'customer applications must expose error_stage')
for (const winner of ['existingIdempotent', 'reservation.application']) {
  assert(application.includes(`...(${winner}.response_payload ?? {}), idempotent: true, application_id: ${winner}.id`) &&
    application.includes(`${winner}.warnings ?? []`), 'idempotency response must include full data for ' + winner)
}

// The initial response must expose the pending state and retain all warnings.
// Delivery outcomes only exist after the worker runs. Check all three on the
// status endpoint as well as the separate contract for the initial receipt.
assert(status.includes('const checkout = buildTenantCheckoutResult({') &&
  checkout.includes("hasEvent(communication.failed, 'contract.confirmation_sent')") &&
  checkout.includes("if (failed) return 'failed'") && checkout.includes("return 'pending'") &&
  checkout.includes('confirmation_email: { expected: expectedConfirmation, status: emailStatus'),
  'checkout must distinguish pending and failed agreement email')
assert(continuation.includes('initial_customer_communication_failed:') &&
  status.includes("failed: entries.filter((entry) => ['failed', 'bounced', 'complained'") &&
  status.includes('clean(log.error_message) ?? clean(queued?.last_error)'),
  'the continuation and status must report failed communications')
assert(status.includes('const failed = failedDeliveries.length + failedFanout.length') &&
  status.includes("failed > 0 ? 'failed' : pending ? 'pending'") &&
  status.includes('next_retry_at: earliestOf([') && status.includes('...(webhook ? { webhook } : {})'),
  'webhook failures, pending delivery and retry time must be reported')
assert(application.includes('return successResponse(committedPayload, commit.warnings)') &&
  application.includes('warnings: [...readiness.warnings, ...poaWarnings]') &&
  commit.includes("workflow_state: 'canonical_data_committed', continuation_job_id: workflow.continuationJobId, status: 'accepted'") &&
  commit.includes('return processingResponsePayload;') &&
  commit.includes('warnings: input.warnings') && commit.includes('response_payload: processingResponsePayload'),
  'the acceptance receipt must persist and return warnings, a pending communication and the continuation job')
assert(mail.includes("failed: items.filter((item) => item.status === 'failed')") &&
  mail.includes("pending: items.some((item) => item.status === 'queued')") &&
  status.includes("pending: ['queued', 'processing', 'delivery_uncertain'].some") &&
  status.includes("const failedFanout = fanoutJobs.filter") &&
  status.includes('const failedDeliveries = deliveries.filter'),
  'queued and failed legal mail, communication and webhook attempts must stay observable after commit')

const route = read('app/api/v1/website/customer-applications/route.ts')
assert(route.includes("from '@/lib/website/customerApplications'") && route.includes('await processWebsiteCustomerApplication({'),
  'the application route must use the checked public entry point')
assert(route.includes('error_stage'), 'route audit metadata must log error_stage')
assert(route.includes('error_code'), 'route audit metadata must log error_code')

const migration = read('supabase/migrations/20260609183000_batch_8_admin_operations_website_email_webhooks.sql')
assert(migration.includes('raw_payload'), 'migration must add raw_payload')
assert(migration.includes('sender_mode'), 'migration must add sender_mode')
assert(migration.includes('fallback_allowed'), 'migration must add fallback_allowed')
assert(migration.includes('manual_status'), 'migration must add webhook manual_status')

const websitePage = read('app/admin/website-applications/page.tsx')
assert(websitePage.includes('/admin/website-applications'), 'website applications page missing')
assert(websitePage.includes('error_stage'), 'website applications page must show error stage')

const webhookPage = read('app/admin/webhooks/deliveries/page.tsx')
assert(webhookPage.includes('resendWebhookDeliveryAction'), 'webhook deliveries page must support resend')
assert(webhookPage.includes('sendWebhookTestEventAction'), 'webhook deliveries page must support test events')

const companyPage = read('app/admin/companies/[id]/page.tsx')
assert(companyPage.includes('tenantReadiness'), 'company page must include tenant readiness')
assert(companyPage.includes('Skickas via {effectiveSender.mode'), 'company page must show sender mode')

const customerPage = read('app/admin/customers/[id]/page.tsx')
const customerDetail = compact('app/admin/customers/[id]/page.part-4.tsx')
const customerCard = compact('app/admin/customers/[id]/page.part-2.tsx')
assert(customerPage.includes("export { CustomerAdminDetailPage as default } from './page.part-4'") &&
  /import \{[^}]*CustomerWebsiteTraceabilityCard[^}]*\} from '\.\/page\.part-2'/.test(customerDetail) &&
  customerDetail.includes('<CustomerWebsiteTraceabilityCard customer={customer} applications={websiteApplications') &&
  customerCard.includes('export function CustomerWebsiteTraceabilityCard('), 'customer page must include website traceability card')
assert(customerCard.includes('const capwayReference = latestBillingPartner?.provider_debtor_id ?? latestBillingPartner?.provider_customer_id') &&
  /Capway\/debtor <\/div> <div [^>]+> \{capwayReference\}/.test(customerCard),
  'customer page must show Capway/debtor reference')

const docs = read('app/developers/customer-portal-api/page.tsx')
assert(docs.includes('422'), 'developer docs must document 422 validation errors')
const example = JSON.parse(read('docs/fixtures/website-application-status-response.json')).data
assert(docs.includes("import websiteApplicationStatusResponse from '@/docs/fixtures/website-application-status-response.json'") &&
  docs.includes('JSON.stringify(withContractVersion(websiteApplicationStatusResponse), null, 2)') &&
  docs.includes('<CopyCodeBlock code={statusResponse}') &&
  example.communication.sent.some(item => item.event_type === 'contract.confirmation_sent' && item.status === 'delivered') &&
  example.checkout.confirmation_email.status === 'delivered', 'developer docs must document communication events')
// The docs were rewritten in Swedish: the duplicate policy is now the
// documented 409 duplicate_application semantics for committed applications.
assert(docs.includes('duplicate_application'), 'developer docs must warn about duplicate legal emails')

if (process.exitCode) process.exit(process.exitCode)
console.log('OK: Batch 8 operations regression passed')
