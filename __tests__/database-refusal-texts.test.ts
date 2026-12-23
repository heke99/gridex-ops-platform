// A database refusal (RAISE EXCEPTION) carries an error code, and userFacingMessage hides every text
// that does. Each refusal in the 20261231* migrations that staff or a customer can trigger must have a
// Swedish text on its stable code, either in the shared table or where it is handled.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({ insert: async () => ({ error: null }) }) } }))

import { databaseRefusal, databaseRefusalLink, databaseRefusalText, DatabaseRefusalError } from '@/lib/errors/databaseRefusals'
import { rpcError } from '@/lib/billing/providers/registry'
import { userFacingMessage } from '@/lib/http/userMessage'
import { toSafeContractError } from '@/lib/errors/safeActionErrors'
import { intakeErrorText } from '@/lib/customers/intakeErrorText'
import { portalCompletionRefusalMessage, sanitizePortalCompletionBlockedFlash, PORTAL_COMPLETION_FAILED_MESSAGE } from '@/lib/customer-portal/completionFlash'
import { salesChannelErrorFrom } from '@/lib/customer-contracts/salesChannel'
import { signingRefusalReason, signingRefusalText } from '@/lib/customer-contracts/signingRefusal'

const options = { context: 't', fallback: 'Det gick inte.' }
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('one text per stable code', () => {
  it.each([
    ['company_email_sender_outside_verified_domain', '23514', /domänen/],
    ['online_signature_tenant_legal_email_not_ready', '55000', /Avsändare och F-skatt/],
    ['contract_price_change_notice_required', '23514', /Villkorsändring/],
    ['ends_at cannot be earlier than starts_at', 'P0001', /slutdatum/],
    ['legal_template_version_required', '22023', /version/],
    ['website_portal_account_customer_conflict', '23505', /Kontrollera kund/],
    ['invoice_file_selection_invalid', '22023', /Ingen fil skapades/],
    ['single_invoice_lines_source_missing', '23514', /Bered fakturan på nytt/],
    ['preliminary_reconciliation_invoice_already_credited', '23505', /redan krediterad/],
    ['billing_meter_value_scope_mismatch', '23514', /annan kund eller mätpunkt/],
  ])('%s is explained in Swedish', (message, code, text) => {
    // supabase-js returns a plain object; our own wrappers throw an Error. Both must be explained.
    for (const error of [{ message, code, details: null }, Object.assign(new Error(message), { code })]) {
      const shown = userFacingMessage(error, options)
      expect(shown).toMatch(text)
      expect(shown).not.toContain(message)
    }
  })

  it('matches the code in DETAIL, never a part of another text', () => {
    expect(databaseRefusal({ message: 'En mening.', details: 'company_payment_methods_two_required' })?.code).toBe('company_payment_methods_two_required')
    expect(databaseRefusal({ message: 'column company_payment_methods_two_required does not exist', details: 'x company_payment_methods_two_required' })).toBeNull()
    for (const error of [null, undefined, 'contract_permission_denied', {}, { message: 'constructor' }, { message: 'duplicate key value' }]) expect(databaseRefusal(error)).toBeNull()
    expect(userFacingMessage({ code: '23505', message: 'duplicate key value violates "x"', details: 'Key (id)=(1)' }, options)).toBe('Det gick inte.')
  })

  it('the caller keeps its own, more specific text', () => {
    expect(userFacingMessage({ code: '42501', message: 'contract_permission_denied' }, { ...options, known: { contract_permission_denied: 'Egen text.' } })).toBe('Egen text.')
  })

  it('a wrapped refusal keeps its text and code', () => {
    const error = new DatabaseRefusalError(databaseRefusal({ message: 'signature_request_contract_already_finalized' })!)
    expect(userFacingMessage(error, options)).toBe('Avtalet är redan signerat. Ingen ny länk behövs.')
    expect(databaseRefusalLink('company_payment_methods_two_required')?.href).toBe('/admin/company-settings/betalsatt')
    expect(databaseRefusalLink('toString')).toBeNull()
  })
})

describe('where the texts were lost', () => {
  it('contract offers', () => {
    expect(toSafeContractError({ code: '23514', message: 'contract_offer_notice_days_invalid' }, { action: 't' })).toMatch(/uppsägningstid är felaktig.*Referens/)
  })
  it('customer registration', () => {
    expect(intakeErrorText({ code: 'P0001', message: 'ends_at cannot be earlier than starts_at' }, 'REF')).toMatchObject({ technical: false, message: expect.stringMatching(/slutdatum/) })
  })
  it('invoice files', () => {
    expect(rpcError({ message: 'invoice_file_credit_deduction_changed' })).toMatchObject({ code: 'invoice_file_credit_deduction_changed', message: expect.stringMatching(/Skapa filen igen/) })
    expect(rpcError({ message: 'invoice_file_invoice_mirror_missing' }).message).toMatch(/saknas eller är återkallad/)
  })
  it('stored manual e-mail errors', () => {
    expect(databaseRefusalText('manual_outbox_requires_case_fullmakt')).toMatch(/saknar fullmakt/)
    expect(databaseRefusalText('delivery failed')).toBeNull()
  })
  it('the customer completion form', () => {
    const conflict = portalCompletionRefusalMessage({ message: 'portal_intake_attempt_conflict', code: '23505' })
    expect(conflict).toMatch(/redan skickats/)
    expect(sanitizePortalCompletionBlockedFlash(conflict)).toBe(conflict)
    expect(portalCompletionRefusalMessage({ message: 'relation "x"' })).toBe(PORTAL_COMPLETION_FAILED_MESSAGE)
  })
  it('the customer signing page', () => {
    for (const [message, text] of [['signature_contract_end_date_passed', /slutdatum/], ['dynamic_price_consent_required', /Kryssa/], ['sales_channel_link_outdated', /ny länk/], ['signature_tenant_not_operational', /Kontakta din elhandlare/]] as const) {
      expect(signingRefusalText(signingRefusalReason({ code: '23514', message }))).toMatch(text)
    }
    expect(signingRefusalReason(new TypeError('fetch failed'))).toBeNull()
    expect(signingRefusalText('constructor')).toBeNull()
  })
})

// Deployment checks, calls the application itself makes wrongly (missing ids, wrong database role) and tamper protection.
const TECHNICAL = [
  /_(preimage|postimage|anchor|predecessor|profile|postflight)_/, /predecessor_required$|_function_missing$/, /_(service_role|service|scope|actor)_required$/,
  /_input_invalid$|_invalid_input$|_payload_invalid$|_invalid_command$|_readback_mismatch$/, /immutable|append_only|_unchangeable$|_frozen$|_final$/,
]
// Codes no form can cause: the server builds the value, a job runs it, or the page reports it under another code.
const NOT_FOR_USERS = new Set(`
  capway_credit_deduction_forbidden capway_purchase_credit_release_forbidden credit_note_email_forbidden customer_credit_balance_forbidden
  invoice_copy_forbidden invoice_evidence_retention_forbidden invoice_file_credit_deduction_forbidden
  contract_metering_point_link_failed contract_document_checkboxes_required contract_document_invalid contract_document_scope_conflict contract_document_template_publish_requires_rpc contract_document_template_version_must_start_as_draft
  contract_old_price_customer_notified contract_old_price_later_version_exists contract_old_price_not_in_contract contract_old_price_unknown
  contract_renewal_notice_details_invalid contract_renewal_notice_kind_invalid contract_renewal_notice_sent_evidence_required contract_renewal_notice_status_invalid contract_renewal_price_snapshot_origin_required
  manual_invoice_line_law_reference_invalid contract_signature_failed_transition_failed customer_legal_details_not_minimal customer_match_review_company_mismatch
  partner_api_company_required partner_poa_facility_lookup_requires_switch partner_poa_move_out_scope_mismatch partner_poa_scope_declaration_invalid partner_poa_scope_snapshot_mismatch partner_poa_switch_scope_mismatch
  poa_explicit_scopes_invalid poa_revocation_actor_invalid poa_signer_ip_invalid poa_signer_ip_required poa_validity_mismatch
  poa_signing_link_archive_binding_invalid poa_signing_link_archive_document_invalid poa_signing_link_archive_pdf_invalid poa_signing_link_archive_scope_invalid poa_signing_link_delivery_outcome_invalid
  portal_withdrawal_last_day_mismatch portal_withdrawal_receipt_day_mismatch sales_channel_api_client_not_active sales_channel_notice_required
  signature_command_api_client_not_active signature_command_api_contract_channel_mismatch signature_command_invalid signature_request_channel_invalid signature_request_company_customer_contract_required
  signature_request_expiry_invalid signature_request_retry_transition_failed signature_request_token_hash_invalid
  supplier_termination_assessment_case_mismatch supplier_termination_assessment_invalid supplier_termination_contract_not_in_company
  website_portal_access_customer_missing website_portal_identity_pair_required withdrawal_link_not_valid
  manual_invoice_line_law_reference_invalid
`.trim().split(/\s+/))
// Owned by the parallel price work: reported to the coordinator, not changed here.
const OWNED_ELSEWHERE = /^contract_old_price_/

it('no user-triggered refusal in the 20261231* migrations lacks a text', () => {
  const root = join(__dirname, '..')
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : []
  })
  const source = ['app', 'lib', 'components'].flatMap((dir) => files(join(root, dir))).map((path) => readFileSync(path, 'utf8')).join('\n')
  const migrations = join(root, 'supabase/migrations')
  const missing = new Set<string>()
  let checked = 0
  const ours = readdirSync(migrations).filter((file) => /^20261231\d{6}_.*\.sql$/.test(file))
  expect(ours.length, 'numreringen har ändrats: inga migreringar prövas').toBeGreaterThan(200)
  for (const name of ours) {
    const sql = readFileSync(join(migrations, name), 'utf8').replace(/--.*$/gm, '')
    for (const [, body] of sql.matchAll(/create\s+(?:or\s+replace\s+)?function[^;]*?\bas\s+(\$\w*\$[\s\S]*?\$\w*\$)/gi)) {
      for (const [, statement] of body.matchAll(/raise\s+exception\s+([^;]*)/gi)) {
        const message = /message\s*=\s*'([^']+)'/i.exec(statement)?.[1] ?? /^'([^']+)'/.exec(statement)?.[1]
        if (!message || message.includes('%')) continue
        checked += 1
        const detail = /detail\s*=\s*'([^']+)'/i.exec(statement)?.[1] ?? null
        const salesChannel = salesChannelErrorFrom({ message })
        if (salesChannel && salesChannel.key !== 'failed') continue
        if (databaseRefusal({ message, details: detail }) || OWNED_ELSEWHERE.test(message) || TECHNICAL.some((pattern) => pattern.test(message)) || NOT_FOR_USERS.has(message)) continue
        missing.add(message)
      }
    }
  }
  expect(checked).toBeGreaterThan(300)
  // Handled where it is raised: the code is named in the application's own source.
  // A rewritten older function repeats its own refusals: those that are already in the schema are not new here.
  const schema = readFileSync(join(root, 'supabase/schema.sql'), 'utf8')
  expect([...missing].filter((code) => !source.includes(code) && !schema.includes(code)).sort()).toEqual([])
}, 60_000)
