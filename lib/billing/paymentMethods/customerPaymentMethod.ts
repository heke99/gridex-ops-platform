/**
 * The customer's payment method: the one read model and the one command used by the customer card,
 * Mina sidor and the staff API (20261231941000). The database checks the actor, the company's list,
 * the version and the idempotency key; its refusals become Swedish messages here.
 *
 * The invoice provider has no confirmed payment method field (providerQuestions.ts), so a change
 * waits until staff have changed it at the provider and acknowledged it.
 */
import 'server-only'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import {
  isPaymentMethod,
  type PaymentMethod,
  type PaymentMethodChangeStatus,
  type PaymentMethodSyncStatus,
} from './catalog'
import { loadCompanyPaymentMethods } from './companySettings'

type DbError = { message?: string | null }
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError | null }>
// The functions are newer than the generated database types.
const rpc = (name: string, args: Record<string, unknown>) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

const ERRORS: Readonly<Record<string, { status: number; message: string }>> = Object.freeze({
  payment_method_not_offered: { status: 422, message: 'Bolaget erbjuder inte det betalsättet.' },
  payment_method_version_conflict: { status: 409, message: 'Betalsättet har ändrats sedan sidan lästes. Läs om och försök igen.' },
  payment_method_idempotency_conflict: { status: 409, message: 'Samma begäran har redan använts för ett annat val.' },
  payment_method_state_conflict: { status: 409, message: 'Valet har redan hanterats eller avbrutits. Läs om sidan.' },
  payment_method_customer_archived: { status: 409, message: 'Kunden är arkiverad. Betalsättet kan inte ändras.' },
  payment_method_customer_not_found: { status: 404, message: 'Kunden hittades inte.' },
  payment_method_change_not_found: { status: 404, message: 'Valet av betalsätt hittades inte för kunden.' },
  payment_method_company_not_operational: { status: 409, message: 'Bolaget är inte aktivt. Betalsättet kan inte ändras.' },
  payment_method_not_authorized: { status: 403, message: 'Du saknar behörighet att ändra kundens betalsätt.' },
  staff_api_actor_not_authorized: { status: 403, message: 'Du saknar behörighet att ändra kundens betalsätt.' },
  staff_api_actor_inactive: { status: 403, message: 'Användaren är inte aktiv i bolaget.' },
  staff_api_client_not_in_scope: { status: 403, message: 'API-klienten får inte ändra kundens betalsätt.' },
  payment_method_input_invalid: { status: 422, message: 'Uppgifterna om betalsättet är ogiltiga.' },
  payment_method_consent_invalid: { status: 422, message: 'Ange om medgivandet är skriftligt eller elektroniskt och vilken dag kunden lämnade det (inte senare än i dag).' },
  payment_method_reference_not_masked: { status: 422, message: 'Ange högst de fyra sista tecknen av medgivandets referens. Hela kontonumret får aldrig skrivas in.' },
  payment_method_acknowledgement_invalid: { status: 422, message: 'Skriv varför betalsättet inte kunde ändras (högst 500 tecken).' },
  payment_method_note_contains_number: { status: 422, message: 'Anteckningen innehåller en lång sifferföljd. Skriv inte kontonummer eller personnummer.' },
  payment_method_read_failed: { status: 503, message: 'Betalsättet kunde inte läsas. Försök igen.' },
  payment_method_save_failed: { status: 503, message: 'Betalsättet kunde inte sparas. Försök igen.' },
})

export class CustomerPaymentMethodError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string) {
    const known = ERRORS[code] ? code : 'payment_method_save_failed'
    super(ERRORS[known].message)
    this.name = 'CustomerPaymentMethodError'
    this.code = known
    this.status = ERRORS[known].status
  }
}

export type CustomerPaymentMethodChange = {
  id: string
  method: PaymentMethod
  status: PaymentMethodChangeStatus
  requestedAt: string
  validFrom: string | null
  validTo: string | null
  changedBy: 'customer' | 'staff'
  channel: string
  actorUserId: string
  consentStatus: 'not_required' | 'awaiting' | 'confirmed' | 'refused'
  consentGivenOn: string | null
  consentReferenceMasked: string | null
  failureReason: string | null
  sync: { status: PaymentMethodSyncStatus; provider: string | null; acknowledgedAt: string | null; note: string | null } | null
}

export type CustomerPaymentMethodView = {
  /** Sent back with a change; the change is refused if someone else changed in between. */
  version: number
  offered: PaymentMethod[]
  /** The method in use, or null when none has been recorded. */
  active: CustomerPaymentMethodChange | null
  /** A choice that is not yet in use. */
  open: CustomerPaymentMethodChange | null
  /** Newest first. */
  history: CustomerPaymentMethodChange[]
}

type Row = Record<string, unknown>
const string = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
const HISTORY_LIMIT = 200

function toChange(row: Row, sync: Row | undefined): CustomerPaymentMethodChange {
  return {
    id: String(row.id),
    method: row.method as PaymentMethod,
    status: row.status as PaymentMethodChangeStatus,
    requestedAt: String(row.requested_at),
    validFrom: string(row.valid_from),
    validTo: string(row.valid_to),
    changedBy: row.actor_kind === 'customer' ? 'customer' : 'staff',
    channel: String(row.channel),
    actorUserId: String(row.actor_user_id),
    consentStatus: row.consent_status as CustomerPaymentMethodChange['consentStatus'],
    consentGivenOn: string(row.consent_given_on),
    consentReferenceMasked: string(row.consent_reference_masked),
    failureReason: string(row.failure_reason),
    sync: sync ? {
      status: sync.status as PaymentMethodSyncStatus, provider: string(sync.provider),
      acknowledgedAt: string(sync.acknowledged_at), note: string(sync.note),
    } : null,
  }
}

/** The caller has checked that the reader may see this customer in this company. */
export async function readCustomerPaymentMethod(companyId: string, customerId: string): Promise<CustomerPaymentMethodView> {
  // The version first: a change between the reads makes the version old, and the next change is refused.
  const version = await rpc('gridex_customer_payment_method_version_v1', { p_company_id: companyId, p_customer_id: customerId })
  if (version.error) throw new CustomerPaymentMethodError('payment_method_read_failed')
  const [settings, changes, syncs] = await Promise.all([
    loadCompanyPaymentMethods(companyId).catch(() => { throw new CustomerPaymentMethodError('payment_method_read_failed') }),
    tenantSelect(companyId, 'customer_payment_method_changes',
      'id,company_id,customer_id,method,status,requested_at,valid_from,valid_to,actor_kind,channel,actor_user_id,consent_status,consent_given_on,consent_reference_masked,failure_reason')
      .eq('customer_id', customerId).order('requested_at', { ascending: false }).limit(HISTORY_LIMIT),
    tenantSelect(companyId, 'customer_payment_method_syncs', 'change_id,company_id,customer_id,status,provider,acknowledged_at,note')
      .eq('customer_id', customerId).order('created_at', { ascending: false }).limit(HISTORY_LIMIT),
  ])
  if (changes.error || syncs.error) throw new CustomerPaymentMethodError('payment_method_read_failed')
  const own = (row: Row) => row.company_id === companyId && row.customer_id === customerId
  const syncByChange = new Map(((syncs.data ?? []) as unknown as Row[]).filter(own).map((row) => [String(row.change_id), row]))
  const history = ((changes.data ?? []) as unknown as Row[]).filter((row) => own(row) && isPaymentMethod(row.method))
    .map((row) => toChange(row, syncByChange.get(String(row.id))))
  return {
    version: Number(version.data ?? 0),
    offered: settings.methods,
    active: history.find((change) => change.status === 'active') ?? null,
    open: history.find((change) => change.status === 'requested' || change.status === 'awaiting_consent') ?? null,
    history,
  }
}

export type PaymentMethodActor =
  | { channel: 'ops'; userId: string }
  | { channel: 'portal'; userId: string }
  | { channel: 'staff_api'; userId: string; apiClientId: string }

export type PaymentMethodCommandResult = {
  changeId: string
  method: PaymentMethod
  status: PaymentMethodChangeStatus
  validFrom: string | null
  version: number
  replayed: boolean
  unchanged: boolean
}

async function command(name: string, args: Record<string, unknown>): Promise<PaymentMethodCommandResult> {
  const { data, error } = await rpc(name, args)
  if (error) throw new CustomerPaymentMethodError(Object.keys(ERRORS).find((code) => error.message?.includes(code)) ?? 'payment_method_save_failed')
  const row = (data ?? {}) as Row
  if (!isPaymentMethod(row.method)) throw new CustomerPaymentMethodError('payment_method_save_failed')
  return {
    changeId: String(row.change_id),
    method: row.method,
    status: row.status as PaymentMethodChangeStatus,
    validFrom: string(row.valid_from),
    version: Number(row.version),
    replayed: row.replayed === true,
    unchanged: row.unchanged === true,
  }
}

/** Chooses a payment method. The same command for the customer card, Mina sidor and the staff API. */
export function requestCustomerPaymentMethod(input: {
  companyId: string
  customerId: string
  method: PaymentMethod
  expectedVersion: number
  actor: PaymentMethodActor
  idempotencyKey: string
}): Promise<PaymentMethodCommandResult> {
  return command('gridex_request_customer_payment_method_v1', {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_method: input.method,
    p_expected_version: input.expectedVersion,
    p_channel: input.actor.channel,
    p_actor_user_id: input.actor.userId,
    p_api_client_id: input.actor.channel === 'staff_api' ? input.actor.apiClientId : null,
    p_idempotency_key: input.idempotencyKey,
  })
}

/** At most the last four characters of the consent's reference, as stored ("••••1234"). */
export function maskedConsentReference(lastCharacters: string): string | null {
  const value = lastCharacters.trim()
  if (!value) return null
  if (!/^[0-9A-Za-z]{2,4}$/.test(value)) throw new CustomerPaymentMethodError('payment_method_reference_not_masked')
  return `••••${value}`
}

type StaffStep = { companyId: string; customerId: string; changeId: string; expectedVersion: number; actorUserId: string }

export function recordPaymentMethodConsent(input: StaffStep & {
  outcome: 'confirmed' | 'refused'
  form: 'written' | 'electronic' | null
  givenOn: string | null
  referenceMasked: string | null
}): Promise<PaymentMethodCommandResult> {
  return command('gridex_record_customer_payment_method_consent_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_change_id: input.changeId,
    p_expected_version: input.expectedVersion, p_actor_user_id: input.actorUserId, p_outcome: input.outcome,
    p_consent_form: input.form, p_consent_given_on: input.givenOn, p_reference_masked: input.referenceMasked,
  })
}

export function acknowledgePaymentMethodSync(input: StaffStep & {
  outcome: 'done' | 'failed'
  note: string | null
}): Promise<PaymentMethodCommandResult> {
  return command('gridex_acknowledge_customer_payment_method_sync_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_change_id: input.changeId,
    p_expected_version: input.expectedVersion, p_actor_user_id: input.actorUserId, p_outcome: input.outcome, p_note: input.note,
  })
}

/** The company's selected invoice provider, for the text on the customer card. */
export async function readCompanyInvoiceProvider(companyId: string): Promise<string | null> {
  const { data, error } = await tenantDb(companyId).unscoped().from('companies').select('invoice_export_target_system').eq('id', companyId).maybeSingle()
  if (error) throw new CustomerPaymentMethodError('payment_method_read_failed')
  return string((data as unknown as Row | null)?.invoice_export_target_system)
}
