import 'server-only'
import type { PermissionRequirement } from '@/lib/admin/accessModel'
import { protectedCustomerAccess } from '@/lib/customers/protectedIdentity'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { finishReviewedWebsiteApplication, isWebsiteApplicationUnfinished, loadReviewedWebsiteSubmission } from '@/lib/website/customerApplicationReview'

/**
 * Operator decisions on customer match review cases: a public contract form whose
 * personnummer or organisationsnummer already belongs to a customer (it never
 * links automatically), or a website application that matches several customers.
 * A person decides here, and the decision re-runs the stored onboarding command in
 * the database (gridex_decide_customer_match_review_case_v1, 20261231120000, and
 * gridex_decide_website_customer_match_review_case_v1, 20261231832000). A website
 * application is then finished like any other: signature, portal identity and
 * continuation job (lib/website/customerApplicationReview.ts).
 *
 * Linking attaches a new application, site and contract to an existing customer.
 * It carries the same weight as a customer merge, so it uses the same permission
 * (H33): customers.write together with masterdata.read — company_admin, admin,
 * operations_manager, operations_agent and customer_service_manager. Read-only
 * roles and sales lack it.
 */
export const CUSTOMER_MATCH_REVIEW_DECISION_ACCESS: PermissionRequirement = {
  allOf: ['customers.write', 'masterdata.read'],
}

export const CUSTOMER_MATCH_REVIEW_DECISIONS = ['link_customer', 'create_separate', 'reject'] as const
export type CustomerMatchReviewDecision = (typeof CUSTOMER_MATCH_REVIEW_DECISIONS)[number]

export const CUSTOMER_MATCH_REVIEW_DECIDED_ACTION = 'customer_match_review_case.decided'
const REASON_MAX_LENGTH = 1000

// Database refusals with a plain Swedish explanation for the operator. A refusal
// outside this list is unexpected and is rethrown unchanged.
const ERROR_MESSAGES = {
  customer_match_review_case_not_found: 'Ärendet hittades inte i ert bolag.',
  customer_match_review_case_already_decided: 'Ärendet har redan fått ett annat beslut. Ladda om sidan för att se beslutet.',
  customer_match_review_case_already_resolved: 'Ärendet har redan fått ett annat beslut. Ladda om sidan för att se beslutet.',
  customer_match_review_intake_not_waiting: 'Ansökan väntar inte längre på kontroll. Ladda om sidan.',
  customer_match_review_operation_not_waiting: 'Ansökan väntar inte längre på kontroll. Ladda om sidan.',
  customer_match_review_source_not_supported: 'Ärendet kommer inte från en webbansökan och kan inte avgöras här.',
  customer_match_review_intake_not_found: 'Ansökan som hör till ärendet hittades inte.',
  match_review_reason_required: 'Skriv en kort motivering till beslutet.',
  match_review_reason_too_long: 'Motiveringen är för lång. Korta ner den.',
  match_review_identity_verification_required: 'Bekräfta att du har kontrollerat kundens identitet innan ansökan kopplas till kunden.',
  match_review_customer_required: 'Välj vilken kund ansökan ska kopplas till.',
  selected_customer_not_in_tenant_candidate_set: 'Välj en av de föreslagna kunderna.',
  selected_customer_only_for_link: 'Välj en av de föreslagna kunderna.',
  selected_customer_must_be_null_for_create_separate: 'Välj en av de föreslagna kunderna.',
  selected_customer_merged: 'Den valda kunden har slagits ihop med en annan kund. Öppna kundkortet och välj rätt kund.',
  selected_customer_legal_identity_mismatch: 'Den valda kunden har andra identitetsuppgifter än ansökan. Kontrollera kundkortet.',
  customer_legal_identity_already_registered:
    'Det finns redan en kund med samma personnummer eller organisationsnummer. Koppla ansökan till den kunden, eller rätta uppgifterna på den befintliga kunden först.',
  facility_id_owned_by_another_customer: 'Anläggningen i ansökan finns hos en annan kund. Flyttar den sökande in eller tar över: registrera utflytt eller avslut på den andra kunden och avgör sedan ärendet igen.',
  metering_point_owned_by_another_customer: 'Mätpunkten i ansökan finns hos en annan kund. Flyttar den sökande in eller tar över: registrera utflytt eller avslut på den andra kunden och avgör sedan ärendet igen.',
  website_quote_offer_no_longer_available: 'Erbjudandet i ansökan är inte längre publicerat, så ansökan kan inte slutföras. Publicera erbjudandet igen eller avvisa ansökan.',
  website_quote_not_active: 'Prisofferten i ansökan gäller inte längre, så ansökan kan inte slutföras. Avvisa ansökan och be kunden ansöka igen.',
  website_application_submission_missing: 'Uppgifter som behövs för att slutföra ansökan saknas. Ingenting ändrades.',
  website_application_not_finished: 'Beslutet är sparat, men ansökan kunde inte slutföras. Orsaken står på ansökan under Webbansökningar. Välj Slutför ansökan för att försöka igen.',
  website_application_in_progress: 'Ansökan slutförs redan. Vänta några minuter och ladda om sidan.',
  customer_match_review_rerun_not_committed: 'Ansökan kunde inte slutföras och ingenting ändrades. Försök igen.',
  match_review_protected_customer: 'En av kunderna som matchar hanteras av behörig handläggare. Bara den som har behörigheten för särskild hantering kan avgöra ärendet. Ingenting ändrades.',
  unsupported_match_review_decision: 'Välj ett av besluten.',
  invalid_match_review_reference: 'Ärendet hittades inte i ert bolag.',
} as const

export type CustomerMatchReviewErrorCode = keyof typeof ERROR_MESSAGES

export function isCustomerMatchReviewErrorCode(value: unknown): value is CustomerMatchReviewErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_MESSAGES, value)
}

export function customerMatchReviewErrorMessage(code: CustomerMatchReviewErrorCode): string {
  return ERROR_MESSAGES[code]
}

export class CustomerMatchReviewError extends Error {
  constructor(readonly code: CustomerMatchReviewErrorCode, readonly cause?: unknown) {
    super(ERROR_MESSAGES[code])
    this.name = 'CustomerMatchReviewError'
  }
}

export type MatchReviewSource = 'external_contract' | 'website'

export type CustomerMatchReviewDecisionInput = {
  companyId: string
  caseId: string
  decision: string
  selectedCustomerId: string | null
  actorUserId: string
  reason: string
  identityVerified: boolean
}

export type CustomerMatchReviewDecisionOutcome = {
  caseId: string
  decision: CustomerMatchReviewDecision
  caseStatus: 'resolved' | 'rejected'
  replayed: boolean
  source: MatchReviewSource
  /** The public contract intake or the website application, depending on source. */
  sourceId: string
  sourceStatus: string
  operationId: string
  customerId: string | null
  customerNumber: string | null
  createdNewCustomer: boolean
  applicationId: string | null
  taskId: string | null
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

function isDecision(value: string): value is CustomerMatchReviewDecision {
  return (CUSTOMER_MATCH_REVIEW_DECISIONS as readonly string[]).includes(value)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function refusal(error: unknown): CustomerMatchReviewError | null {
  const message = String((error as { message?: unknown } | null)?.message ?? '').trim()
  return isCustomerMatchReviewErrorCode(message) ? new CustomerMatchReviewError(message, error) : null
}

function parseOutcome(data: unknown, input: { caseId: string; decision: CustomerMatchReviewDecision; source: MatchReviewSource }): CustomerMatchReviewDecisionOutcome {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
  const expectedStatus = input.decision === 'reject' ? 'rejected' : 'resolved'
  const sourceId = input.source === 'website' ? row?.website_application_id : row?.intake_id
  const sourceStatus = input.source === 'website' ? row?.website_application_status : row?.intake_status
  if (
    !row || row.ok !== true || row.case_id !== input.caseId || row.decision !== input.decision ||
    row.case_status !== expectedStatus || !isUuid(sourceId) || !isUuid(row.operation_id) ||
    (input.decision !== 'reject' && !isUuid(row.customer_id))
  ) {
    throw new CustomerMatchReviewError('customer_match_review_rerun_not_committed', data)
  }
  return {
    caseId: input.caseId,
    decision: input.decision,
    caseStatus: expectedStatus,
    replayed: row.replayed === true,
    source: input.source,
    sourceId,
    sourceStatus: String(sourceStatus ?? ''),
    operationId: row.operation_id,
    customerId: isUuid(row.customer_id) ? row.customer_id : null,
    customerNumber: text(row.customer_number),
    createdNewCustomer: row.created_new_customer === true,
    applicationId: isUuid(row.application_id) ? row.application_id : null,
    taskId: isUuid(row.task_id) ? row.task_id : null,
  }
}

/** Where the case comes from; an unknown case is left to the database to refuse. */
async function caseOperation(companyId: string, caseId: string, actorUserId: string): Promise<{ id: string; channel: string; source_record_id: string | null } | null> {
  const reviewCase = await tenantSelect(companyId, 'customer_match_review_cases', 'onboarding_operation_id,candidate_customer_ids').eq('id', caseId).maybeSingle()
  if (reviewCase.error) throw reviewCase.error
  const found = reviewCase.data as unknown as { onboarding_operation_id: string; candidate_customer_ids: string[] | null } | null
  if (!found) return null
  // R19. Every decision needs the matched customers' data. The answer is logged; the database refuses too.
  for (const customerId of found.candidate_customer_ids ?? []) {
    if (await protectedCustomerAccess({ companyId, actorUserId, customerId }) === 'denied') throw new CustomerMatchReviewError('match_review_protected_customer')
  }
  const operationId = found.onboarding_operation_id
  const operation = await tenantSelect(companyId, 'customer_onboarding_operations', 'id,channel,source_record_id:command_snapshot->application->>source_record_id')
    .eq('id', operationId).maybeSingle()
  if (operation.error) throw operation.error
  return operation.data as unknown as { id: string; channel: string; source_record_id: string | null } | null
}

/**
 * Applies one operator decision. The database binds the case to the company,
 * checks the candidate, re-runs onboarding and updates the intake in one
 * transaction; a repeated identical decision (double submit, a second operator)
 * returns the stored outcome without changes, and a different decision on a
 * decided case is refused.
 *
 * Every accepted submission gets an operator audit entry (who, company, case,
 * decision, reason); `replayed` tells whether it changed anything. It is written
 * here after the commit, because the audit source registry only admits listed
 * database writers of audit_logs (link and create also get the registered
 * resolver's entry inside the transaction). If the entry cannot be written the
 * call throws, and resubmitting the same decision records it without repeating
 * the change.
 *
 * A website application is finished after that. If this fails the decision
 * stands, the call throws website_application_not_finished, and the same
 * decision can be submitted again to finish it.
 */
export async function decideCustomerMatchReviewCase(input: CustomerMatchReviewDecisionInput): Promise<CustomerMatchReviewDecisionOutcome> {
  if (!isUuid(input.companyId) || !isUuid(input.caseId) || !isUuid(input.actorUserId)) {
    throw new CustomerMatchReviewError('invalid_match_review_reference')
  }
  if (!isDecision(input.decision)) throw new CustomerMatchReviewError('unsupported_match_review_decision')
  const decision = input.decision
  const reason = input.reason.trim()
  if (!reason) throw new CustomerMatchReviewError('match_review_reason_required')
  if (reason.length > REASON_MAX_LENGTH) throw new CustomerMatchReviewError('match_review_reason_too_long')
  let selectedCustomerId: string | null = null
  if (decision === 'link_customer') {
    if (!input.selectedCustomerId) throw new CustomerMatchReviewError('match_review_customer_required')
    if (!isUuid(input.selectedCustomerId)) throw new CustomerMatchReviewError('selected_customer_not_in_tenant_candidate_set')
    if (!input.identityVerified) throw new CustomerMatchReviewError('match_review_identity_verification_required')
    selectedCustomerId = input.selectedCustomerId
  }

  const operation = await caseOperation(input.companyId, input.caseId, input.actorUserId)
  const source: MatchReviewSource = operation?.channel === 'website' ? 'website' : 'external_contract'
  // Read first: without the stored submission the application could not be finished.
  const submission = source === 'website' && decision !== 'reject' && operation && isUuid(operation.source_record_id)
    ? await loadReviewedWebsiteSubmission({ companyId: input.companyId, applicationId: operation.source_record_id, operationId: operation.id })
    : null
  if (source === 'website' && decision !== 'reject' && !submission) throw new CustomerMatchReviewError('website_application_submission_missing')

  const rpc = source === 'website' ? 'gridex_decide_website_customer_match_review_case_v1' : 'gridex_decide_customer_match_review_case_v1'
  const { data, error } = await supabaseService.rpc(rpc, {
    p_company_id: input.companyId,
    p_case_id: input.caseId,
    p_decision: decision,
    p_selected_customer_id: selectedCustomerId,
    p_actor_user_id: input.actorUserId,
    p_reason: reason,
    p_identity_verified: decision === 'link_customer' && input.identityVerified,
  })
  if (error) throw refusal(error) ?? error
  const outcome = parseOutcome(data, { caseId: input.caseId, decision, source })

  await logAdminActionAndUsage({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    customerId: outcome.customerId,
    entityType: 'customer_match_review_case',
    entityId: input.caseId,
    action: CUSTOMER_MATCH_REVIEW_DECIDED_ACTION,
    label: 'Kontroll av kunduppgifter avgjord',
    newValues: {
      decision,
      case_status: outcome.caseStatus,
      customer_id: outcome.customerId,
      ...(source === 'website' ? { website_application_status: outcome.sourceStatus } : { intake_status: outcome.sourceStatus }),
    },
    metadata: {
      decision,
      reason,
      identity_verified: decision === 'link_customer' && input.identityVerified,
      selected_customer_id: selectedCustomerId,
      created_new_customer: outcome.createdNewCustomer,
      ...(source === 'website' ? { website_application_id: outcome.sourceId } : { intake_id: outcome.sourceId }),
      operation_id: outcome.operationId,
      application_id: outcome.applicationId,
      task_id: outcome.taskId,
      replayed: outcome.replayed,
    },
  })

  if (submission) {
    const finished = await finishReviewedWebsiteApplication({ companyId: input.companyId, submission, decidedNow: !outcome.replayed })
    if (finished === 'in_progress') throw new CustomerMatchReviewError('website_application_in_progress')
    if (finished === 'failed') throw new CustomerMatchReviewError('website_application_not_finished')
  }
  return outcome
}

// ---------------------------------------------------------------------------
// Open cases for one company, and decided website applications left to finish.
// ---------------------------------------------------------------------------

export type MatchReviewCandidate = {
  id: string
  customerNumber: string | null
  name: string
  email: string | null
  phone: string | null
  maskedPersonalNumber: string | null
  orgNumber: string | null
  status: string | null
  merged: boolean
  sameIdentityAsApplication: boolean
}

export type MatchReviewApplication = {
  id: string
  status: string
  submittedAt: string
  customerType: string | null
  name: string
  email: string | null
  phone: string | null
  maskedPersonalNumber: string | null
  orgNumber: string | null
  facilityId: string | null
  address: string | null
  offerReference: string | null
  requestedStartDate: string | null
  moveInDate: string | null
}

export type OpenMatchReviewCase = {
  id: string
  createdAt: string
  source: MatchReviewSource | null
  /** True when the case can be decided on this page (a waiting form or website application). */
  decidable: boolean
  /** The website application was closed elsewhere: the case can only be rejected. */
  rejectOnly: boolean
  /** Set on a website application that is decided but not finished: submit the same decision again. */
  unfinished: { decision: Exclude<CustomerMatchReviewDecision, 'reject'>; selectedCustomerId: string | null; reason: string } | null
  application: MatchReviewApplication | null
  candidates: MatchReviewCandidate[]
}

type CaseRow = {
  id: string
  onboarding_operation_id: string
  candidate_customer_ids: string[] | null
  created_at: string
  status: string
  resolution_type: string | null
  resolved_customer_id: string | null
  resolution_note: string | null
}
type WebsiteApplicationRow = {
  id: string
  status: string
  created_at: string
  customer_id: string | null
  payload: unknown
  response_payload: Record<string, unknown> | null
}
type OperationRow = {
  id: string
  channel: string
  status: string
  idempotency_key: string
  source_record_type: string | null
  source_record_id: string | null
}
type IntakeRow = {
  id: string
  status: string
  created_at: string
  customer_type: string | null
  first_name: string | null
  last_name: string | null
  company_name: string | null
  email: string | null
  phone: string | null
  personal_number: string | null
  org_number: string | null
  facility_id: string | null
  street: string | null
  postal_code: string | null
  city: string | null
  offer_reference: string | null
  requested_start_date: string | null
  move_in_date: string | null
  created_customer_id?: string | null
}
type CustomerRow = {
  id: string
  customer_number: string | null
  full_name: string | null
  first_name: string | null
  last_name: string | null
  company_name: string | null
  email: string | null
  phone: string | null
  personal_number: string | null
  org_number: string | null
  status: string | null
  merged_into_customer_id: string | null
}

const OPEN_CASE_LIMIT = 100

/** Personnummer are never shown in full; the last four digits are enough to compare. */
export function maskPersonalNumber(value: string | null | undefined): string | null {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (digits.length < 4) return null
  return `••••••••-${digits.slice(-4)}`
}

function identityDigits(value: string | null | undefined): string | null {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.length >= 10 ? digits.slice(-10) : null
}

function displayName(row: { full_name?: string | null; first_name: string | null; last_name: string | null; company_name: string | null; email: string | null }): string {
  return text(row.full_name) ?? ([row.first_name, row.last_name].filter(Boolean).join(' ').trim() || text(row.company_name) || text(row.email) || 'Namn saknas')
}

async function rows<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await query
  if (error) throw error
  return (Array.isArray(data) ? data : []) as T[]
}

/** The stored website submission, read like an intake row. */
function websiteApplicationAsIntake(row: WebsiteApplicationRow): IntakeRow {
  const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
  const payload = record(row.payload)
  const customer = record(payload.customer)
  const site = record(payload.site)
  const meter = record(payload.metering_point)
  const contract = record(payload.contract)
  return {
    id: row.id,
    status: row.status,
    created_at: row.created_at,
    customer_type: text(customer.customer_type),
    first_name: text(customer.first_name),
    last_name: text(customer.last_name),
    company_name: text(customer.company_name),
    email: text(customer.email),
    phone: text(customer.phone),
    personal_number: text(customer.personal_number),
    org_number: text(customer.org_number),
    facility_id: text(site.facility_id) ?? text(meter.site_facility_id) ?? text(meter.anlage_id),
    street: text(site.street),
    postal_code: text(site.postal_code),
    city: text(site.city),
    offer_reference: text(payload.offer_reference) ?? text(contract.offer_reference),
    requested_start_date: text(payload.requested_start_date) ?? text(contract.requested_start_date),
    move_in_date: text(site.move_in_date),
  }
}

const CASE_COLUMNS = 'id,onboarding_operation_id,candidate_customer_ids,created_at,status,resolution_type,resolved_customer_id,resolution_note'

/**
 * Open cases, oldest first, preceded by website applications whose decision is
 * saved but which are not finished (the last OPEN_CASE_LIMIT decisions).
 */
export async function listOpenCustomerMatchReviewCases(companyId: string): Promise<OpenMatchReviewCase[]> {
  const [open, resolved] = await Promise.all([
    rows<CaseRow>(
      tenantSelect(companyId, 'customer_match_review_cases', CASE_COLUMNS)
        .eq('status', 'open')
        .order('created_at', { ascending: true })
        .limit(OPEN_CASE_LIMIT),
    ),
    rows<CaseRow>(
      tenantSelect(companyId, 'customer_match_review_cases', CASE_COLUMNS)
        .eq('status', 'resolved')
        .order('resolved_at', { ascending: false })
        .limit(OPEN_CASE_LIMIT),
    ),
  ])
  if (!open.length && !resolved.length) return []

  const operations = await rows<OperationRow>(
    tenantSelect(
      companyId,
      'customer_onboarding_operations',
      'id,channel,status,idempotency_key,source_record_type:command_snapshot->application->>source_record_type,source_record_id:command_snapshot->application->>source_record_id',
    ).in('id', [...new Set([...open, ...resolved].map((row) => row.onboarding_operation_id))]),
  )
  const operationById = new Map(operations.map((row) => [row.id, row]))
  const isWebsite = (operation: OperationRow) =>
    operation.channel === 'website' && operation.source_record_type === 'website_customer_application' && operation.idempotency_key === `website:${operation.source_record_id}`
  const openOperationIds = new Set(open.map((row) => row.onboarding_operation_id))
  const intakeIds = [...new Set(operations.filter((row) => openOperationIds.has(row.id) && !isWebsite(row)).map((row) => row.source_record_id).filter(isUuid))]
  const websiteIds = [...new Set(operations.filter(isWebsite).map((row) => row.source_record_id).filter(isUuid))]

  const [intakes, websiteApplications] = await Promise.all([
    intakeIds.length
      ? rows<IntakeRow>(
          tenantSelect(
            companyId,
            'external_contract_intakes',
            'id,status,created_at,customer_type,first_name,last_name,company_name,email,phone,personal_number,org_number,facility_id,street,postal_code,city,offer_reference,requested_start_date,move_in_date,created_customer_id',
          ).in('id', intakeIds),
        )
      : Promise.resolve([]),
    websiteIds.length
      ? rows<WebsiteApplicationRow>(
          tenantSelect(companyId, 'website_customer_applications', 'id,status,created_at,customer_id,payload,response_payload').in('id', websiteIds),
        )
      : Promise.resolve([]),
  ])
  const intakeById = new Map(intakes.map((row) => [row.id, row]))
  const websiteById = new Map(websiteApplications.map((row) => [row.id, row]))
  const websiteApplicationFor = (reviewCase: CaseRow) => {
    const operation = operationById.get(reviewCase.onboarding_operation_id)
    return operation && isWebsite(operation) ? websiteById.get(String(operation.source_record_id)) : undefined
  }
  const unfinished = resolved.filter((reviewCase) => {
    const application = websiteApplicationFor(reviewCase)
    return application && operationById.get(reviewCase.onboarding_operation_id)?.status === 'completed' && isWebsiteApplicationUnfinished(application)
  })
  const cases = [...unfinished, ...open]
  const candidateIds = [...new Set(cases.flatMap((row) => row.candidate_customer_ids ?? []).filter(isUuid))]
  const customers = candidateIds.length
    ? await rows<CustomerRow>(
        tenantSelect(
          companyId,
          'customers',
          'id,customer_number,full_name,first_name,last_name,company_name,email,phone,personal_number,org_number,status,merged_into_customer_id',
        ).in('id', candidateIds),
      )
    : []
  const customerById = new Map(customers.map((row) => [row.id, row]))

  return cases.map((reviewCase) => {
    const operation = operationById.get(reviewCase.onboarding_operation_id)
    const website = websiteApplicationFor(reviewCase)
    const intakeId = operation?.source_record_id
    const intake = website ? websiteApplicationAsIntake(website) : isUuid(intakeId) ? intakeById.get(intakeId) : undefined
    const waiting = reviewCase.status === 'open' && operation?.status === 'ambiguous_customer_match'
    const decidable = Boolean(
      waiting && intake && (website
        ? !website.customer_id && website.status !== 'processing'
        : operation?.channel === 'external_contract' &&
          operation.source_record_type === 'external_contract_intake' &&
          operation.idempotency_key === `external_contract:${intake.id}` &&
          intake.status === 'needs_review' && !intake.created_customer_id),
    )
    const applicationPersonal = identityDigits(intake?.personal_number)
    const applicationOrg = identityDigits(intake?.org_number)
    const candidates = (reviewCase.candidate_customer_ids ?? []).flatMap((id) => {
      const customer = customerById.get(id)
      if (!customer) return []
      const personal = identityDigits(customer.personal_number)
      const org = identityDigits(customer.org_number)
      return [{
        id: customer.id,
        customerNumber: text(customer.customer_number),
        name: displayName(customer),
        email: text(customer.email),
        phone: text(customer.phone),
        maskedPersonalNumber: maskPersonalNumber(customer.personal_number),
        orgNumber: text(customer.org_number),
        status: text(customer.status),
        merged: Boolean(customer.merged_into_customer_id),
        sameIdentityAsApplication: Boolean((personal && personal === applicationPersonal) || (org && org === applicationOrg)),
      }]
    })
    return {
      id: reviewCase.id,
      createdAt: reviewCase.created_at,
      source: website ? 'website' : operation?.channel === 'external_contract' ? 'external_contract' : null,
      decidable,
      rejectOnly: Boolean(website && ['rejected', 'cancelled'].includes(website.status)),
      unfinished: reviewCase.status === 'resolved'
        ? {
            decision: reviewCase.resolution_type === 'create_separate' ? 'create_separate' : 'link_customer',
            selectedCustomerId: reviewCase.resolution_type === 'link_customer' ? reviewCase.resolved_customer_id : null,
            reason: text(reviewCase.resolution_note) ?? 'Ansökan slutförs enligt tidigare beslut.',
          }
        : null,
      candidates,
      application: intake
        ? {
            id: intake.id,
            status: intake.status,
            submittedAt: intake.created_at,
            customerType: text(intake.customer_type),
            name: displayName(intake),
            email: text(intake.email),
            phone: text(intake.phone),
            maskedPersonalNumber: maskPersonalNumber(intake.personal_number),
            orgNumber: text(intake.org_number),
            facilityId: text(intake.facility_id),
            address: [intake.street, [intake.postal_code, intake.city].filter(Boolean).join(' ')].filter((part) => text(part)).join(', ') || null,
            offerReference: text(intake.offer_reference),
            requestedStartDate: text(intake.requested_start_date),
            moveInDate: text(intake.move_in_date),
          }
        : null,
    }
  })
}

/** True while a website application waits for a decision on this page. */
export async function hasOpenWebsiteMatchReviewCase(companyId: string, applicationId: string): Promise<boolean> {
  const operations = await rows<{ id: string }>(
    tenantSelect(companyId, 'customer_onboarding_operations', 'id').eq('channel', 'website').eq('idempotency_key', `website:${applicationId}`).limit(1),
  )
  if (!operations.length) return false
  const open = await rows<{ id: string }>(
    tenantSelect(companyId, 'customer_match_review_cases', 'id').eq('onboarding_operation_id', operations[0].id).eq('status', 'open').limit(1),
  )
  return open.length > 0
}
