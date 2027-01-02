export type ContractLifecycleBlocker = {
  code: string
  field?: string | null
  message: string
  resourceType?: string | null
  resourceId?: string | null
  count?: number | null
  recommendedAction?: string | null
  metadata?: Record<string, unknown>
  // Snake-case compatibility returned by PostgreSQL RPCs.
  resource_type?: string | null
  resource_id?: string | null
  recommended_action?: string | null
  reason?: string | null
  current_value?: unknown
}

export type ContractLifecycleFailure = {
  ok: false
  code: string
  message: string
  requestId?: string | null
  correlationId?: string | null
  blockers: ContractLifecycleBlocker[]
}

export type ContractLifecycleSuccess<T> = {
  ok: true
  code: string
  data: T
}

export type ContractLifecycleResult<T> =
  | ContractLifecycleSuccess<T>
  | ContractLifecycleFailure

export type ContractReadinessResult = {
  ok?: boolean
  status?: string
  can_execute?: boolean
  can_publish?: boolean
  operation?: string
  channel?: string | null
  code?: string
  message?: string
  blockers?: ContractLifecycleBlocker[] | string[]
  blocker_details?: ContractLifecycleBlocker[]
  lifecycle_status?: string
  resolution?: string | null
  expected_resolution?: string | null
  energy_direction?: string | null
}

export type ContractLifecycleRpcResult = {
  ok?: boolean
  changed?: boolean
  deleted?: boolean
  mode?: string
  code?: string
  message?: string
  request_id?: string | null
  correlation_id?: string | null
  reason_codes?: string[]
  blocker_codes?: string[]
  blockers?: ContractLifecycleBlocker[] | string[]
  lifecycle_status?: string
  readiness?: ContractReadinessResult
  recommended_action?: string
  already_unpublished?: boolean
  affected_channels?: number
  delete_preview?: {
    code?: string
    reason_codes?: string[]
    blockers?: ContractLifecycleBlocker[]
    lifecycle_status?: string
    recommended_action?: string
    foreign_key_blockers?: {
      count?: number
      items?: Array<{
        constraint?: string
        relation?: string
        referenced_columns?: string[]
        rows?: number
      }>
    }
  }
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function normalizeContractLifecycleBlocker(value: unknown): ContractLifecycleBlocker | null {
  if (typeof value === 'string' && value.trim()) {
    const code = value.trim()
    return {
      code,
      message: contractBlockerMessage({ code }),
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const code = textValue(row.code) ?? textValue(row.reason) ?? 'contract_blocked'
  const message = contractBlockerMessage({ code, message: textValue(row.message) })
  return {
    code,
    message,
    field: textValue(row.field),
    resourceType: textValue(row.resourceType) ?? textValue(row.resource_type),
    resourceId: textValue(row.resourceId) ?? textValue(row.resource_id),
    count: typeof row.count === 'number' ? row.count : null,
    recommendedAction: textValue(row.recommendedAction) ?? textValue(row.recommended_action),
    metadata: row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? row.metadata as Record<string, unknown>
      : undefined,
    resource_type: textValue(row.resource_type),
    resource_id: textValue(row.resource_id),
    recommended_action: textValue(row.recommended_action),
    reason: textValue(row.reason),
    current_value: row.current_value,
  }
}

export function normalizeContractLifecycleResult<T = Record<string, unknown>>(
  value: unknown,
  fallbackMessage = 'Avtalsåtgärden kunde inte genomföras.',
): ContractLifecycleResult<T> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, code: 'invalid_contract_rpc_result', message: fallbackMessage, blockers: [] }
  }
  const row = value as Record<string, unknown>
  const code = textValue(row.code) ?? (row.ok === true ? 'contract_action_completed' : 'contract_action_failed')
  if (row.ok === true) {
    return { ok: true, code, data: value as T }
  }
  const blockers = Array.isArray(row.blockers)
    ? row.blockers.map(normalizeContractLifecycleBlocker).filter((item): item is ContractLifecycleBlocker => Boolean(item))
    : []
  const blockerMessage = textValue(
    blockers.map((blocker) => blocker.message).filter(Boolean).join(' · '),
  )
  return {
    ok: false,
    code,
    message: blockerMessage ?? knownMessage(code) ?? fallbackMessage,
    requestId: textValue(row.request_id),
    correlationId: textValue(row.correlation_id),
    blockers,
  }
}

export const CONTRACT_LIFECYCLE_REASON_MESSAGES: Readonly<Record<string, string>> = {
  HAS_CUSTOMER_CONTRACTS: 'Avtalet används av ett eller flera kundavtal och kan därför endast arkiveras.',
  HAS_ACCEPTED_APPLICATIONS: 'Avtalet används av en kundansökan och kan därför endast arkiveras.',
  HAS_EXTERNAL_INTAKES: 'Avtalet används av ett externt kundintag och kan därför endast arkiveras.',
  HAS_BINDING_PRICE_SNAPSHOTS: 'Avtalet har bindande kundpriser och kan därför endast arkiveras.',
  HAS_INVOICES: 'Avtalet har fakturahistorik och kan därför endast arkiveras.',
  HAS_BILLING_HISTORY: 'Avtalet används i faktureringsunderlag och kan därför endast arkiveras.',
  HAS_CHARGE_LEDGER: 'Avtalet används i sparade avgifter och kan därför bara arkiveras.',
  HAS_LEGAL_ACCEPTANCES: 'Kunder har godkänt avtalets villkor. Avtalet kan därför bara arkiveras.',
  HAS_WEBSITE_QUOTES: 'Avtalet har utfärdade offerter. Arkivera avtalet så att offert- och prishistoriken bevaras.',
  HAS_SUCCESSOR_VERSION: 'Avtalsversionen har en efterföljande version och kan inte raderas separat.',
  HAS_SHARED_CANONICAL_VERSION: 'Avtalsversionen används på flera ställen och kan inte raderas automatiskt.',
  HAS_SHARED_LEGAL_VERSION: 'Villkoren används också på andra ställen och kan inte raderas automatiskt.',
  INCOMPLETE_CANONICAL_MAPPING: 'Äldre avtalsuppgifter är ofullständiga. Be systemansvarig återställa kopplingarna.',
  ACTIVE_PUBLICATION_REQUIRES_UNPUBLISH: 'Avtalet är fortfarande publicerat. Avpublicera samtliga aktiva kanaler innan permanent radering.',
  HAS_LEGACY_PUBLICATION_REFERENCES: 'Avtalet har äldre kopplingar som måste rättas före permanent radering. Kontakta plattformens support.',
  PUBLICATION_GRAPH_INCONSISTENT: 'Publiceringsuppgifterna stämmer inte överens. Kontrollera kopplingarna eller arkivera avtalet.',
  PUBLICATION_COMPANY_MISMATCH: 'Publiceringen gäller fel bolag. Kontrollera kopplingen manuellt.',
  PUBLICATION_CHANNEL_MISMATCH: 'Kontrollera att publiceringen avser rätt försäljningskanal.',
  PUBLICATION_VERSION_LINK_MISMATCH: 'Avtalets kopplingar mellan versioner stämmer inte överens. Kontakta plattformens support.',
  SOURCE_OFFER_MISMATCH: 'Publiceringen är kopplad till fel avtal. Kontakta plattformens support.',
  PRODUCT_VERSION_MISMATCH: 'Publiceringen är kopplad till fel avtalsversion. Kontakta plattformens support.',
  PERMANENT_DELETE_REQUIRES_DRAFT: 'Bara oanvända utkast och färdigställda versioner kan raderas permanent. Avpublicera eller arkivera avtalet först.',
  permanent_delete_requires_draft: 'Bara oanvända utkast och färdigställda versioner kan raderas permanent.',
  HAS_RESTRICTING_FOREIGN_KEYS: 'Avtalet används fortfarande på ett annat ställe och kan inte raderas.',
  contract_channel_not_found: 'Försäljningskanalen saknas. Be systemansvarig återställa kopplingen till avtalet.',
  active_publication_version_not_found: 'Kanalen är aktiv men saknar en aktiv publiceringsversion. Kontrollera versionskopplingen.',
  contract_public_offer_still_referenced: 'Avtalet kunde inte raderas eftersom dess publiceringshistorik fortfarande används. Arkivera avtalet i stället.',
  contract_not_found: 'Avtalet hittades inte för valt bolag.',
  contract_offer_not_found: 'Avtalsversionen hittades inte för valt bolag.',
  contract_close_reason_required: 'Ange varför avtalet ska stängas.',
  contract_already_closed: 'Avtalet är redan stängt.',
  contract_already_archived: 'Avtalet är redan arkiverat.',
  contract_archived: 'Avtalet är arkiverat och kan inte ändras.',
  contract_already_deleted: 'Avtalet var redan permanent raderat.',
  contract_closed_terminal: 'Avtalet är stängt för gott. Det kan inte raderas eller publiceras igen.',
  contract_closed: 'Avtalet är stängt och kan inte ändras.',
  contract_already_published: 'Avtalsversionen är redan publicerad.',
  contract_channel_already_active: 'Avtalet är redan i bruk i den här säljkanalen.',
  contract_channel_not_ready: 'Avtalet kan inte tas i bruk i säljkanalen förrän det som saknas är klart.',
  contract_version_not_publishable: 'Avtalet kan inte tas i bruk förrän det som saknas är klart.',
  contract_version_not_locked: 'Avtalsversionen måste godkännas och låsas.',
  contract_delete_blocked: 'Avtalet kan inte raderas permanent. Arkivera det i stället om det har använts.',
  unused_contract_delete_blocked: 'Avtalet kan inte raderas permanent. Arkivera det i stället om det har använts.',
  lifecycle_status_not_publishable: 'Avtalet kan inte publiceras med sin nuvarande status.',
  lifecycle_status_not_channel_activatable: 'Avtalet kan inte aktiveras för en försäljningskanal med sin nuvarande status.',
  lifecycle_status_not_archivable: 'Publicerade avtal måste först pausas eller stängas innan arkivering.',
  lifecycle_status_not_closeable: 'Bara utkast, färdigställda, publicerade eller pausade avtal kan stängas.',
  invalid_contract_transition: 'Bytet av status är inte tillåtet med avtalets nuvarande status.',
  canonical_product_missing: 'Avtalsprodukten saknas.',
  canonical_product_version_missing: 'En låst avtalsversion saknas.',
  canonical_product_version_mismatch: 'Avtalsversionen tillhör inte den valda produkten.',
  tenant_assignment_missing: 'Avtalsversionen saknar aktiv koppling till bolaget.',
  internal_channel_missing: 'Avtalet saknar koppling till kundregistreringen. Kontakta plattformens support.',
  price_plan_missing: 'Prisplan saknas.',
  price_plan_version_missing: 'Låst prisversion saknas.',
  price_book_missing: 'Prislistan eller de sparade prisuppgifterna saknas.',
  invoice_fee_missing: 'Ange fakturaavgiften, även när den är 0.',
  invoice_fee_invalid: 'Fakturaavgiften får inte vara negativ.',
  vat_rate_invalid: 'Momsinställningen är ogiltig.',
  fixed_price_missing: 'Fastprisavtalet saknar ett positivt pris per kWh.',
  fixed_price_area_missing: 'Det fasta priset saknas för minst ett elområde.',
  price_areas_missing: 'Minst ett elområde måste anges.',
  duplicate_price_areas: 'Samma elområde har angetts två gånger.',
  price_area_invalid: 'Elområdet måste vara SE1, SE2, SE3 eller SE4.',
  resolution_missing: 'Ange om priset räknas per månad, timme eller kvart.',
  resolution_mismatch: 'Uppgiften om hur priset räknas, per månad, timme eller kvart, stämmer inte med avtalstypen.',
  production_settlement_mode_missing: 'Avtalet saknar uppgift om hur såld el räknas av.',
  production_compensation_missing: 'Produktionsavtalet saknar en positiv ersättningsnivå.',
  energy_direction_invalid: 'Ange om avtalet gäller förbrukning eller produktion.',
  production_direction_mismatch: 'Produktionsersättning har valts för ett avtal som inte gäller produktion.',
  production_configuration_missing: 'Avtalet gäller produktion men produktionsinställningar saknas.',
  contract_pricing_identity_changed_during_publish: 'Prisuppgifterna ändrades under publiceringen. Skapa en ny version.',
  legal_bundle_version_missing: 'Avtalets villkor är inte låsta ännu. Kontrollera och ta avtalet i bruk för kundregistrering först.',
  legal_bundle_version_not_ready: 'Avtalets villkor är inte publicerade och låsta.',
  tenant_go_live_not_ready: 'Bolaget är inte klart för att ta avtal i bruk. Vad som saknas visas vid avtalen.',
  tenant_legal_profile_not_ready: 'Bolagets juridiska profil behöver kompletteras och granskas innan avtalet kan tas i bruk.',
  legal_bundle_missing: 'Villkor saknas för avtalet.',
  legal_bundle_not_published: 'Avtalets villkor är inte publicerade för bolaget.',
  required_legal_modules_missing: 'En eller flera villkorstexter som krävs saknas eller är inte publicerade. Kontakta plattformens support.',
  required_legal_module_missing: 'En villkorstext som krävs saknas eller är inte publicerad. Kontakta plattformens support.',
  unresolved_legal_variables: 'Villkoren har tomma fält som måste fyllas i. Kontrollera bolagets juridiska uppgifter.',
  name_missing: 'Avtalets interna namn saknas.',
  invalid_validity_period: 'Avtalets slutdatum ligger före startdatumet.',
  invalid_max_customers: 'Högsta antal kunder måste vara större än 0.',
  automatic_renewal_term_missing: 'Ange hur lång den automatiska förlängningen är.',
  discount_months_missing: 'Ange hur många månader rabatten gäller.',
  portfolio_id_missing: 'Välj portfölj för avtalet.',
  pricing_weights_invalid: 'Andelarna för spotpris, portfölj och fast pris måste bli 100 procent.',
  contract_not_ready: 'Avtalet är inte klart att ta i bruk.',
  invalid_contract_channel: 'Säljkanalen finns inte.',
  invalid_readiness_operation: 'Åtgärden kunde inte kontrolleras. Kontakta plattformens support.',
  consumption_publication_vat_must_be_25_percent: 'Momsen måste vara 25 procent för elavtal. Ändra avtalet och försök igen.',
  consumption_authoring_vat_must_be_25_percent: 'Momsen måste vara 25 procent för elavtal. Ändra avtalet och försök igen.',
  publication_pricing_graph_missing: 'Avtalets låsta priser saknas. Skapa en ny version av avtalet.',
  internal_offer_legal_documents_not_ready: 'Bolagets villkor är inte klara. Publicera villkoren och försök igen.',
  legal_requirement_rule_missing: 'Det saknas regler för vilka villkor avtalet behöver. Kontakta plattformens support.',
  tenant_legal_profile_missing: 'Bolagets juridiska profil saknas. Fyll i den innan avtalet tas i bruk.',
  company_not_found: 'Bolaget hittades inte.',
  contract_product_version_not_found: 'Avtalsversionen hittades inte för valt bolag.',
  contract_permission_denied: 'Du saknar behörighet att genomföra den här avtalsåtgärden.',
  PUBLICATION_LEGAL_BUNDLE_MISSING: 'Avtalets villkor saknas. Kontakta plattformens support.',
  PUBLICATION_PRICE_OPTIONS_MISSING: 'Avtalets priser saknas. Kontrollera priserna och skapa en ny version.',
  PUBLICATION_PRICE_OPTION_DEFAULT_INVALID: 'Välj ett av avtalets priser som förval.',
  PUBLICATION_PRICE_OPTION_SNAPSHOT_COUNT_MISMATCH: 'Alla priser kunde inte låsas. Inget har tagits i bruk. Försök igen.',
  PUBLICATION_PRICE_OPTION_SNAPSHOT_INSERT_FAILED: 'Priserna kunde inte låsas. Inget har tagits i bruk. Försök igen.',
  PUBLICATION_PRICE_SOURCE_AMBIGUOUS: 'Avtalet har flera priser som inte går att skilja åt. Kontrollera priserna och skapa en ny version.',
  PUBLICATION_TENANT_NOT_READY: 'Bolaget är inte aktivt. Avtal kan inte tas i bruk nu.',
  PUBLICATION_VERSION_NOT_FOUND: 'Den låsta avtalsversionen hittades inte. Kontakta plattformens support.',
  PUBLICATION_VERSION_NOT_LOCKED_FOR_REPAIR: 'Avtalsversionen är inte låst. Kontakta plattformens support.',
  contract_channel_post_commit_verification_failed: 'Avtalet kunde inte bekräftas i säljkanalen. Läs om sidan och kontrollera läget.',
  contract_channel_availability_verification_failed: 'Avtalet är låst men kan inte säljas ännu. Kontrollera datum och högsta antal kunder.',
}

const TECHNICAL = /[_{}<>]|\b(tenant|routing|brp|canonical|immutable|snapshot|readiness|lifecycle|backfill|payload|rpc|uuid|json|null|draft|graph|sql|schema|constraint|function|column|relation)|(tenant|snapshot|routing|lifecycle|json)/i
/** Text från databasen visas bara när den är vanlig svenska. */
export function isPlainContractText(text: string): boolean {
  return Boolean(text.trim()) && text.length <= 300 && !TECHNICAL.test(text) && /[åäö]|\b(kan|inte|saknas|krävs|är|avtalet)\b/i.test(text)
}

const SYSTEM_ERROR = 'Ett tekniskt fel stoppade åtgärden. Kontakta plattformens support.'
const UNKNOWN_BLOCKER = 'Avtalet har ett hinder som inte kan visas här. Kontakta plattformens support.'
const knownMessage = (code: string | null | undefined) =>
  code && Object.prototype.hasOwnProperty.call(CONTRACT_LIFECYCLE_REASON_MESSAGES, code) ? CONTRACT_LIFECYCLE_REASON_MESSAGES[code] : undefined

/** Koden avgör texten. Databasens egen text används bara för okända koder och bara om den är begriplig. */
export function contractBlockerMessage(blocker: { code?: string | null; reason?: string | null; message?: string | null }): string {
  return knownMessage(blocker.code) ?? knownMessage(blocker.reason)
    ?? (blocker.message && isPlainContractText(blocker.message) ? blocker.message : UNKNOWN_BLOCKER)
}

function isBlocker(value: unknown): value is ContractLifecycleBlocker {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function objectBlockers(value: unknown): ContractLifecycleBlocker[] {
  return Array.isArray(value) ? value.filter(isBlocker) : []
}

function stringCodes(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
}

export function contractLifecycleBlockers(
  result: ContractLifecycleRpcResult | ContractReadinessResult | null | undefined,
): ContractLifecycleBlocker[] {
  if (!result) return []

  const direct = objectBlockers(result.blockers)
  if (direct.length > 0) return direct

  if ('readiness' in result && result.readiness) {
    const nested = objectBlockers(result.readiness.blockers)
    if (nested.length > 0) return nested
    const legacyNested = objectBlockers(result.readiness.blocker_details)
    if (legacyNested.length > 0) return legacyNested
  }

  if ('blocker_details' in result) {
    const legacy = objectBlockers(result.blocker_details)
    if (legacy.length > 0) return legacy
  }

  return []
}

export function contractLifecycleCodes(
  result: ContractLifecycleRpcResult | ContractReadinessResult | null | undefined,
): string[] {
  if (!result) return []
  const codes = contractLifecycleBlockers(result)
    .map((blocker) => blocker.code ?? blocker.reason)
    .filter((code): code is string => Boolean(code))
  if (codes.length > 0) return codes

  const direct = stringCodes(result.blockers)
  if (direct.length > 0) return direct

  if ('blocker_codes' in result) {
    const explicit = stringCodes(result.blocker_codes)
    if (explicit.length > 0) return explicit
  }
  if ('reason_codes' in result) {
    const reasons = stringCodes(result.reason_codes)
    if (reasons.length > 0) return reasons
  }
  if ('readiness' in result && result.readiness) {
    const nested = stringCodes(result.readiness.blockers)
    if (nested.length > 0) return nested
  }
  return []
}

export function contractLifecycleMessage(
  result: ContractLifecycleRpcResult | null | undefined,
  fallback: string,
): string {
  const blockerMessages = contractLifecycleBlockers(result)
    .map(contractBlockerMessage)
    .filter((message, index, all) => all.indexOf(message) === index)

  if (blockerMessages.length > 0) {
    const visible = blockerMessages.slice(0, 8)
    const remaining = blockerMessages.length - visible.length
    return `${visible.join(' ')}${remaining > 0 ? ` Ytterligare ${remaining} saker saknas.` : ''}`
  }

  const blockerCode = contractLifecycleCodes(result)
    .find((code) => CONTRACT_LIFECYCLE_REASON_MESSAGES[code])
  if (blockerCode) return CONTRACT_LIFECYCLE_REASON_MESSAGES[blockerCode]

  if (result?.code && CONTRACT_LIFECYCLE_REASON_MESSAGES[result.code]) {
    return CONTRACT_LIFECYCLE_REASON_MESSAGES[result.code]
  }
  return fallback
}

export class ContractLifecycleActionError extends Error {
  readonly code: string | undefined
  readonly blockers: ContractLifecycleBlocker[]
  readonly result: ContractLifecycleRpcResult | null

  constructor(result: ContractLifecycleRpcResult | null | undefined, fallback: string) {
    super(contractLifecycleMessage(result, fallback))
    this.name = 'ContractLifecycleActionError'
    this.code = result?.code
    this.blockers = contractLifecycleBlockers(result)
    this.result = result ?? null
  }
}

export function contractLifecycleError(
  result: ContractLifecycleRpcResult | null | undefined,
  fallback: string,
): ContractLifecycleActionError {
  return new ContractLifecycleActionError(result, fallback)
}

export function contractDatabaseErrorMessage(error: unknown): string | null {
  const record = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown; details?: unknown } : {}
  const code = typeof record.code === 'string' ? record.code : ''
  const message = typeof record.message === 'string' ? record.message : error instanceof Error ? error.message : ''
  const details = typeof record.details === 'string' ? record.details : ''
  if (error instanceof ContractLifecycleActionError && (code === 'contract_version_not_publishable' || code === 'contract_channel_not_ready')) {
    const known = [...new Set(error.blockers.flatMap((blocker) => knownMessage(blocker.code) ?? []))].slice(0, 8)
    return [CONTRACT_LIFECYCLE_REASON_MESSAGES[code], ...known].join(' ')
  }

  const combined = `${message} ${details}`

  if (Object.prototype.hasOwnProperty.call(CONTRACT_LIFECYCLE_REASON_MESSAGES, code)) {
    return CONTRACT_LIFECYCLE_REASON_MESSAGES[code]
  }

  // Hela koden måste stämma, så att en längre okänd kod inte får en kortare kods text.
  for (const reason of combined.match(/\w+/g) ?? []) {
    const userMessage = knownMessage(reason)
    if (userMessage) return userMessage
  }
  if (code === '23503') {
    return 'Avtalet kunde inte raderas eftersom annan avtals- eller publiceringshistorik fortfarande använder det. Arkivera avtalet i stället.'
  }
  if (code === '42702') {
    return SYSTEM_ERROR
  }
  if (code === '42703') {
    return SYSTEM_ERROR
  }
  if (code === '23502') return 'Äldre avtalsuppgifter är ofullständiga. Kontakta plattformens support.'
  if (code === '23505') return 'Avtalet finns redan. Läs om sidan och kontrollera listan.'
  if (code === '23514') return 'Avtalets uppgifter stämmer inte överens. Kontrollera dem och försök igen.'
  if (code === '42501') return 'Du saknar behörighet att genomföra den här avtalsåtgärden.'
  if (code === '55000') return 'Avtalet är låst och kan inte ändras så. Avpublicera eller arkivera det, eller skapa en ny version.'
  if (code === 'P0002') return 'Avtalet hittades inte. Läs om sidan och försök igen.'
  if (code === 'P0001') return isPlainContractText(message) ? message : null
  return null
}
