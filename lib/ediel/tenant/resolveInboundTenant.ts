import { isUtiltsReference, operationalProfileRole, processActorRole, type EdielActorRole } from '@/lib/ediel/core/marketRole'
import { inboundRouteMessageCodeMatches } from '@/lib/ediel/tenant/inboundRouteSemantics'
import { supabaseService } from '@/lib/supabase/service'
import { resolveCanonicalTenantEdielIdentityWithEvidence } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { canonicalBusinessSemanticsProjection, canonicalProdatProfileForMessage } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { getRule, periodAt } from '@/lib/ediel/rules/registry'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'

export type InboundTenantResolutionStatus = 'resolved' | 'ambiguous' | 'unresolved'

export type InboundTenantResolutionSource =
  | 'existing_message_company_id'
  | 'ediel_actor_settings'
  | 'ediel_route_profiles'
  | 'transport_route'
  | 'ediel_business_references'
  | 'manual'
  | 'verified_legal_identity'

export type InboundTenantEvidence = {
  companyId: string
  source: InboundTenantResolutionSource
  score: number
  details: Record<string, unknown>
}

export type InboundTenantResolution = {
  status: InboundTenantResolutionStatus
  companyId: string | null
  transportEdielId: string | null
  marketActorEdielId: string | null
  receiverEdielId: string | null
  receiverSubaddress: string | null
  source: InboundTenantResolutionSource | null
  confidence: number
  evidence: InboundTenantEvidence[]
  reasons: string[]
  candidateCompanyIds: string[]
  warnings: string[]
  /** E-FEL-MOTTAGARE-208: the complete, active set of legal identities has no
   * company with this NAD+DO/MR id. Never set when any company holds the id. */
  legalReceiverUnknown?: true
  /** R-ALLM-X-063: the receiver is known, but the transport agent has no complete
   * agreement or no mandate for the role this message requires. Diagnostic only. */
  identityHold?: 'mandate_missing'
}

const MANDATE_ERRORS = ['tenant_ediel_transport_agent_agreement_incomplete:', 'tenant_ediel_transport_agent_mandate_role_not_held:']

export type ResolveInboundTenantInput = {
  existingCompanyId?: string | null
  mailboxCompanyId?: string | null
  communicationRouteId?: string | null
  environment?: string | null
  senderEdielId?: string | null
  senderSubaddress?: string | null
  receiverEdielId?: string | null
  receiverSubaddress?: string | null
  marketActorEdielId?: string | null
  applicationReference?: string | null
  messageFamily?: string | null
  messageCode?: string | null
  mailboxId?: string | null
  mailbox?: string | null
  referenceCandidates?: string[]
  /** When the mail reached the mailbox. Only used after a transport-agent assignment has ended. */
  receivedAt?: string | null
  /** The role in the header of a UTILTS file (NAD+DDQ or NAD+DGI), see utiltsSubordinateRole. */
  subordinateRole?: EdielActorRole | null
}

function clean(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function upper(value: unknown): string {
  return String(value ?? '').trim().toUpperCase()
}

function unique(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(clean(value)))))
}

function configuredMatches(configured: unknown, observed: unknown): boolean {
  const configuredValue = upper(configured)
  const observedValue = upper(observed)
  if (!configuredValue || !observedValue) return true
  return configuredValue === observedValue
}

function routeMessageCodeMatchKind(input: {
  family: string | null | undefined
  configuredCode: string | null | undefined
  inboundCode: string | null | undefined
}): 'unscoped' | 'exact' | 'business_response' | 'none' {
  const configuredCode = upper(input.configuredCode)
  const inboundCode = upper(input.inboundCode)
  if (!configuredCode || !inboundCode) return 'unscoped'
  if (configuredCode === inboundCode) return 'exact'
  return inboundRouteMessageCodeMatches(input) ? 'business_response' : 'none'
}

function subaddressMatches(params: {
  configured: unknown
  observed: unknown
  required?: unknown
}): boolean {
  const configured = upper(params.configured)
  const observed = upper(params.observed)
  const required = params.required === true

  if (required && !observed) return false
  return configured === observed
}

function wireFamily(source: ReturnType<typeof tokenizeEdifact>): string | null {
  const headers = source.segments.filter(segment => segment.tag === 'UNH')
  if (headers.length !== 1 || headers[0].elements[0] !== 'UNH') return null
  return segmentComposite(headers[0], 2, source.una)[0] || null
}

export function extractMarketActorEdielIdFromRawPayload(rawPayload: string | null | undefined): string | null {
  if (!rawPayload) return null
  const source = tokenizeEdifact(rawPayload)
  const family = wireFamily(source)
  const receiverQualifier = family === 'PRODAT' ? 'DO' : family === 'UTILTS' ? 'MR' : null
  if (!receiverQualifier) return null
  const parties = source.segments.filter(segment => segment.tag === 'NAD'
    && upper(segmentComposite(segment, 1, source.una)[0]) === receiverQualifier)
  if (parties.length !== 1 || parties[0].elements[0] !== 'NAD'
    || segmentComposite(parties[0], 1, source.una)[0] !== receiverQualifier) return null
  return clean(segmentComposite(parties[0], 2, source.una)[0])
}

/** The one subordinate role in the header of a UTILTS file: NAD+DDQ or NAD+DGI. Null when it is missing, repeated or another. */
export function utiltsSubordinateRole(rawPayload: string | null | undefined): EdielActorRole | null {
  const source = rawPayload ? tokenizeEdifact(rawPayload) : null
  if (!source || wireFamily(source) !== 'UTILTS') return null
  const detail = source.segments.findIndex(segment => segment.tag === 'IDE')
  const roles = source.segments.slice(0, detail < 0 ? undefined : detail).filter(segment => segment.tag === 'NAD')
    .map(segment => segmentComposite(segment, 1, source.una)[0]).filter(role => role !== 'MS' && role !== 'MR')
  if (roles.length !== 1) return null
  return roles[0] === 'DDQ' ? 'supplier' : roles[0] === 'DGI' ? 'energy_service_company' : null
}

/** TEN-06: PRODAT/UTILTS name their legal receiver only in NAD+DO/NAD+MR. When
 * that is missing or ambiguous the message is held; the UNB transport receiver is
 * never promoted. An APERAK names its legal receiver in the NAD+DO (PRODAT) or
 * NAD+MR (UTILTS) that mirrors the original's legal sender. Families without such
 * a party (CONTRL) keep the UNB receiver as transport-only routing diagnostics;
 * their tenant is decided by the qualified original (core/tenantResolver). */
export function inboundLegalReceiverEdielId(rawPayload: string | null | undefined, transportReceiverEdielId: string | null | undefined): string | null {
  const source = rawPayload ? tokenizeEdifact(rawPayload) : null
  const family = source && wireFamily(source)
  if (family === 'PRODAT' || family === 'UTILTS') return extractMarketActorEdielIdFromRawPayload(rawPayload)
  if (source && family === 'APERAK') {
    const legalReceivers = unique(source.segments.filter(segment => segment.tag === 'NAD' && ['DO', 'MR'].includes(segmentComposite(segment, 1, source.una)[0]))
      .map(segment => clean(segmentComposite(segment, 2, source.una)[0])))
    if (legalReceivers.length === 1) return legalReceivers[0]
    if (legalReceivers.length > 1) return null
  }
  // A malformed or unrecognized wire family has no legal party. The
  // parser's display normalization must not turn it into the transport owner.
  return family === 'CONTRL' || family === 'APERAK' ? clean(transportReceiverEdielId) : null
}

function familyHasLegalReceiverQualifier(family: string | null | undefined): boolean {
  // Normalized subfamilies (e.g. UTILTS_ERR for UNH UTILTS + BGM ERR) keep the
  // physical family's NAD+DO/MR receiver qualifier.
  const normalized = String(family ?? '').trim().toUpperCase()
  return ['PRODAT', 'UTILTS'].some(base => normalized === base || normalized.startsWith(`${base}_`))
}

function normalizeInput(input: ResolveInboundTenantInput) {
  const mailbox = clean(input.mailbox)
  // Stored inbound messages can carry the actual mailbox UUID in mailbox.
  const storedMailboxId = mailbox && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(mailbox)
    ? mailbox : null
  const receiverEdielId = clean(input.receiverEdielId)
  const marketActorEdielId = clean(input.marketActorEdielId)
    ?? (input.marketActorEdielId === null || familyHasLegalReceiverQualifier(input.messageFamily) ? null : receiverEdielId)
  return {
    existingCompanyId: clean(input.existingCompanyId),
    mailboxCompanyId: clean(input.mailboxCompanyId),
    communicationRouteId: clean(input.communicationRouteId),
    environment: clean(input.environment),
    senderEdielId: clean(input.senderEdielId),
    senderSubaddress: clean(input.senderSubaddress),
    receiverEdielId,
    receiverSubaddress: clean(input.receiverSubaddress),
    transportEdielId: receiverEdielId,
    marketActorEdielId,
    applicationReference: clean(input.applicationReference),
    messageFamily: clean(input.messageFamily),
    messageCode: clean(input.messageCode),
    mailboxId: clean(input.mailboxId) ?? storedMailboxId,
    mailbox,
    referenceCandidates: unique(input.referenceCandidates ?? []),
  }
}

async function evidenceFromCommunicationRoute(input: ReturnType<typeof normalizeInput>, receiverCompanyId: string): Promise<InboundTenantEvidence[]> {
  if (!input.communicationRouteId) return []

  const { data, error } = await supabaseService
    .from('communication_routes')
    .select('id,company_id,route_name,route_scope')
    .eq('company_id', receiverCompanyId)
    .eq('id', input.communicationRouteId)
    .maybeSingle()

  if (error) throw error
  const row = data as Record<string, unknown> | null
  const companyId = clean(row?.company_id)
  if (!companyId) return []

  return [{
    companyId,
    source: 'transport_route',
    score: 200,
    details: {
      communicationRouteId: input.communicationRouteId,
      routeName: row?.route_name ?? null,
      routeScope: row?.route_scope ?? null,
    },
  }]
}

async function evidenceFromActorSettings(input: ReturnType<typeof normalizeInput>, receiverCompanyId: string): Promise<InboundTenantEvidence[]> {
  if (!input.environment || (!input.receiverEdielId && !input.marketActorEdielId)) return []

  const { data, error } = await supabaseService
    .from('ediel_actor_settings')
    .select('id,company_id,actor_role,role,ediel_id,actor_ediel_id,receiver_subaddress,receiver_sub_address,sender_subaddress,sender_sub_address,receiver_message_subaddress,subaddress_required,application_reference,default_application_reference,is_active,environment')
    .eq('company_id', receiverCompanyId)
    .eq('environment', input.environment)
    .limit(1000)

  if (error) throw error

  const receiver = upper(input.receiverEdielId)
  const marketActor = upper(input.marketActorEdielId)
  const receiverSub = upper(input.receiverSubaddress)
  const applicationReference = upper(input.applicationReference)

  return ((data ?? []) as Array<Record<string, unknown>>).flatMap((row) => {
    const companyId = clean(row.company_id)
    if (!companyId || row.is_active === false) return []

    const role = processActorRole(applicationReference)
    if (role && operationalProfileRole({ actor_role: row.actor_role, role: row.role }) !== role) return []
    const actorIds = [row.ediel_id, row.actor_ediel_id].map(upper).filter(Boolean)
    const matchedTransport = Boolean(receiver && actorIds.includes(receiver))
    const matchedMarketActor = Boolean(marketActor && actorIds.includes(marketActor))
    if (!matchedTransport && !matchedMarketActor) return []

    const configuredSubaddress =
      row.receiver_message_subaddress ??
      row.receiver_subaddress ??
      row.receiver_sub_address ??
      row.sender_subaddress ??
      row.sender_sub_address

    if (!subaddressMatches({
      configured: configuredSubaddress,
      observed: input.receiverSubaddress,
      required: row.subaddress_required,
    })) return []

    const configuredApplicationReference = row.application_reference ?? row.default_application_reference
    if (!configuredMatches(configuredApplicationReference, applicationReference)) return []

    let score = matchedMarketActor ? 120 : 80
    if (matchedTransport) score += 20
    if (upper(configuredSubaddress) && receiverSub) score += 20
    if (upper(configuredApplicationReference) && applicationReference) score += 10

    return [{
      companyId,
      source: 'ediel_actor_settings',
      score,
      details: {
        actorSettingId: row.id,
        matchedTransport,
        matchedMarketActor,
        subaddressRequired: row.subaddress_required === true,
        transportEdielId: input.transportEdielId,
        marketActorEdielId: input.marketActorEdielId,
        receiverEdielId: input.receiverEdielId,
        receiverSubaddress: input.receiverSubaddress,
        applicationReference: input.applicationReference,
      },
    }]
  })
}

type SubaddressScope = { family: string; reference: string }
type SubaddressReview = { incomplete: boolean; conflicts: SubaddressScope[]; accepted: SubaddressScope[] }

async function evidenceFromRouteProfiles(
  input: ReturnType<typeof normalizeInput>,
  receiverCompanyId: string,
  now: number,
  review: SubaddressReview,
): Promise<InboundTenantEvidence[]> {
  if (!input.environment || (!input.receiverEdielId && !input.marketActorEdielId)) return []

  let query = supabaseService
    .from('ediel_route_profiles')
    .select('id,company_id,mailbox_id,mailbox,own_ediel_id,own_subaddress,counterparty_ediel_id,counterparty_subaddress,sender_ediel_id,sender_subaddress,sender_sub_address,receiver_ediel_id,receiver_subaddress,receiver_sub_address,receiver_message_subaddress,subaddress_required,application_reference,message_family,message_code,business_code,is_active,is_enabled,environment,direction,valid_from,valid_to', { count: 'exact' })
    .eq('company_id', receiverCompanyId)
    .eq('environment', input.environment)

  if (input.mailboxId) query = query.eq('mailbox_id', input.mailboxId)

  const { data, error, count } = await query.limit(1000)
  if (error) throw error

  const receiver = upper(input.receiverEdielId)
  const marketActor = upper(input.marketActorEdielId)
  const sender = upper(input.senderEdielId)
  const receiverSub = upper(input.receiverSubaddress)
  const senderSub = upper(input.senderSubaddress)
  const applicationReference = upper(input.applicationReference)
  const messageFamily = upper(input.messageFamily)
  const checkSubaddress = (messageFamily === 'PRODAT' || messageFamily === 'UTILTS') && !!input.mailboxId
  review.incomplete = checkSubaddress && (!Array.isArray(data) || count !== data.length)

  return ((data ?? []) as Array<Record<string, unknown>>).flatMap((row) => {
    const companyId = clean(row.company_id)
    if (!companyId || row.is_active === false || row.is_enabled === false) return []

    const ownIds = [row.own_ediel_id, row.receiver_ediel_id].map(upper).filter(Boolean)
    const matchedTransport = Boolean(receiver && ownIds.includes(receiver))
    const matchedMarketActor = Boolean(marketActor && ownIds.includes(marketActor))
    if (!matchedTransport && !matchedMarketActor) return []

    const counterpartyIds = [row.counterparty_ediel_id, row.sender_ediel_id].map(upper).filter(Boolean)
    if (counterpartyIds.length > 0 && sender && !counterpartyIds.includes(sender)) return []

    // Materialized two-way routes store our side as sender. Only use
    // aliases that belong to the same party, even when its address is empty.
    const storedSender = upper(row.sender_ediel_id)
    const storedReceiver = upper(row.receiver_ediel_id)
    const reversed = !!sender && !!receiver && sender !== receiver &&
      (storedSender === receiver || storedReceiver === sender)
    const outgoingAliases = [row.sender_subaddress, row.sender_sub_address]
    const incomingAliases = [row.receiver_message_subaddress, row.receiver_subaddress, row.receiver_sub_address]
    const localAliases = reversed ? outgoingAliases : incomingAliases
    const remoteAliases = reversed ? incomingAliases : outgoingAliases
    const configuredReceiverSub = (!reversed && !matchedMarketActor
      ? [row.receiver_message_subaddress, row.own_subaddress, row.receiver_subaddress, row.receiver_sub_address]
      : [row.own_subaddress, ...localAliases]
    ).map(upper).find(Boolean)
    const configuredSenderSub = [row.counterparty_subaddress, ...remoteAliases].map(upper).find(Boolean)
    const senderSubMatches = subaddressMatches({
      configured: configuredSenderSub, observed: senderSub, required: reversed && row.subaddress_required,
    })

    if (!configuredMatches(row.application_reference, applicationReference)) return []
    if (!configuredMatches(row.message_family, messageFamily)) return []

    const configuredCode = row.business_code ?? row.message_code
    const codeMatchKind = routeMessageCodeMatchKind({
      family: clean(row.message_family) ?? input.messageFamily,
      configuredCode: clean(configuredCode),
      inboundCode: input.messageCode,
    })
    if (codeMatchKind === 'none') return []

    const receiverSubMatches = subaddressMatches({
      configured: configuredReceiverSub,
      observed: input.receiverSubaddress,
      required: !reversed && row.subaddress_required,
    })
    // B.Q22/R07: compare only current incoming routes on the actual mailbox.
    // Hints from other tenants, outbound aliases and partial reads are not
    // authoritative for the legal recipient's application address.
    if (checkSubaddress && !review.incomplete && companyId === receiverCompanyId && row.mailbox_id === input.mailboxId
      && row.environment === input.environment && row.is_active === true && row.is_enabled === true
      && (row.direction === 'inbound' || row.direction === 'both')
      && (!row.valid_from || Date.parse(String(row.valid_from)) <= now)
      && (!row.valid_to || Date.parse(String(row.valid_to)) > now)
      && receiver && upper(row.own_ediel_id) === receiver
      && sender && upper(row.counterparty_ediel_id) === sender) {
      const scope = { family: upper(row.message_family), reference: upper(row.application_reference) }
      if (receiverSubMatches && senderSubMatches) review.accepted.push(scope)
      else if (codeMatchKind === 'exact') review.conflicts.push(scope)
    }
    if (!receiverSubMatches || !senderSubMatches) return []

    let score = matchedMarketActor ? 140 : 100
    if (matchedTransport) score += 20
    if (upper(configuredReceiverSub) && receiverSub) score += 40
    if (upper(configuredSenderSub) && senderSub) score += 15
    if (upper(row.application_reference) && applicationReference) score += 35
    if (upper(row.message_family) && messageFamily) score += 15
    if (codeMatchKind === 'exact') score += 10
    if (codeMatchKind === 'business_response') score += 8
    if (input.mailbox && clean(row.mailbox) === input.mailbox) score += 20

    return [{
      companyId,
      source: 'ediel_route_profiles',
      score,
      details: {
        routeProfileId: row.id,
        matchedTransport,
        matchedMarketActor,
        subaddressRequired: row.subaddress_required === true,
        transportEdielId: input.transportEdielId,
        marketActorEdielId: input.marketActorEdielId,
        receiverEdielId: input.receiverEdielId,
        receiverSubaddress: input.receiverSubaddress,
        applicationReference: input.applicationReference,
        messageFamily: input.messageFamily,
        messageCode: input.messageCode,
        configuredMessageCode: clean(configuredCode),
        messageCodeMatch: codeMatchKind,
      },
    }]
  })
}

function compactEvidence(evidence: InboundTenantEvidence[]): InboundTenantEvidence[] {
  const byKey = new Map<string, InboundTenantEvidence>()

  for (const item of evidence) {
    const key = `${item.companyId}:${item.source}:${JSON.stringify(item.details)}`
    const current = byKey.get(key)
    if (!current || item.score > current.score) byKey.set(key, item)
  }

  return [...byKey.values()].sort((a, b) => b.score - a.score)
}

function resolutionFromEvidence(params: {
  input: ReturnType<typeof normalizeInput>
  evidence: InboundTenantEvidence[]
}): InboundTenantResolution {
  const evidence = compactEvidence(params.evidence)
  const topScore = evidence[0]?.score ?? 0
  const top = evidence.filter((item) => item.score === topScore)
  const topCompanyIds = unique(top.map((item) => item.companyId))
  const candidateCompanyIds = unique(evidence.map((item) => item.companyId))
  const warnings: string[] = []

  if (top.length > 1 && topCompanyIds.length === 1) {
    warnings.push('Flera tenant-träffar hittades med samma bolag. Systemet valde deterministiskt starkaste aktiva match och loggar detta som varning, inte som stopp.')
  }

  if (topCompanyIds.length === 1) {
    const companyId = topCompanyIds[0]
    if (params.input.mailboxCompanyId && params.input.mailboxCompanyId !== companyId) {
      return {
        status: 'ambiguous',
        companyId: null,
        transportEdielId: params.input.transportEdielId,
        marketActorEdielId: params.input.marketActorEdielId,
        receiverEdielId: params.input.receiverEdielId,
        receiverSubaddress: params.input.receiverSubaddress,
        source: top[0]?.source ?? null,
        confidence: topScore,
        evidence,
        reasons: [
          `Mailboxen är kopplad till ${params.input.mailboxCompanyId}, men EDIFACT-routing matchade ${companyId}. Mailboxen får inte override:a EDIFACT-tenant.`,
        ],
        candidateCompanyIds: unique([params.input.mailboxCompanyId, ...candidateCompanyIds]),
        warnings,
      }
    }

    return {
      status: 'resolved',
      companyId,
      transportEdielId: params.input.transportEdielId,
      marketActorEdielId: params.input.marketActorEdielId,
      receiverEdielId: params.input.receiverEdielId,
      receiverSubaddress: params.input.receiverSubaddress,
      source: top[0]?.source ?? null,
      confidence: topScore,
      evidence,
      reasons: [`Inbound tenant löstes via ${top[0]?.source ?? 'routing'} för receiver ${params.input.receiverEdielId ?? '—'}.`],
      candidateCompanyIds,
      warnings,
    }
  }

  if (topCompanyIds.length > 1) {
    return {
      status: 'ambiguous',
      companyId: null,
      transportEdielId: params.input.transportEdielId,
      marketActorEdielId: params.input.marketActorEdielId,
      receiverEdielId: params.input.receiverEdielId,
      receiverSubaddress: params.input.receiverSubaddress,
      source: top[0]?.source ?? null,
      confidence: topScore,
      evidence,
      reasons: [`Receiver ${params.input.receiverEdielId ?? '—'} matchade flera bolag med samma routingstyrka. Ingen automatisk tenant väljs.`],
      candidateCompanyIds,
      warnings,
    }
  }

  return {
    status: 'unresolved',
    companyId: null,
    transportEdielId: params.input.transportEdielId,
    marketActorEdielId: params.input.marketActorEdielId,
    receiverEdielId: params.input.receiverEdielId,
    receiverSubaddress: params.input.receiverSubaddress,
    source: null,
    confidence: 0,
    evidence,
    reasons: [
      params.input.receiverEdielId
        ? `UNB receiver ${params.input.receiverEdielId} kunde inte matchas säkert till tenant i ${params.input.environment ?? 'okänd miljö'}.`
        : 'UNB receiver Ediel-id saknas.',
    ],
    candidateCompanyIds: params.input.mailboxCompanyId ? [params.input.mailboxCompanyId] : [],
    warnings,
  }
}

/** NY.58: a message that arrived while the agent represented the company is still that company's after the
 * assignment has ended. Only then is the arrival time used, and only when nobody holds the message today. */
export async function resolveInboundTenantFromIdentifiers(input: ResolveInboundTenantInput): Promise<InboundTenantResolution> {
  const now = new Date().toISOString()
  const current = await resolveInboundTenantAt(input, now)
  const receivedAt = clean(input.receivedAt)
  const heldToday = current.status === 'resolved' || current.evidence.some(item => item.source === 'verified_legal_identity')
  if (heldToday || current.identityHold || !receivedAt || !(Date.parse(receivedAt) < Date.parse(now))) return current
  const arrived = await resolveInboundTenantAt(input, new Date(receivedAt).toISOString())
  if (arrived.status !== 'resolved') return current
  const match = arrived.evidence.find(item => item.source === 'verified_legal_identity' && item.companyId === arrived.companyId)
  if (!match) return current
  const evidence = match.details.identityEvidence as import('./tenantEdielIdentityEvidence').TenantIdentityEvidence
  const ended = (row: Record<string,unknown>) => Date.parse(String(row.valid_from)) <= Date.parse(receivedAt) &&
    Date.parse(String(row.valid_to)) > Date.parse(receivedAt) && Date.parse(String(row.valid_to)) <= Date.parse(now)
  const endedId = evidence.records.identifiers.some(row => row.identifier_value === match.details.legalEdielId && ended(row))
  if (current.legalReceiverUnknown && !endedId) return current
  const ownEnded = endedId || evidence.records.profiles.some(ended) ||
    evidence.records.roles.some(row => row.actor_id === match.details.legalActorId && ended(row))
  return ownEnded || match.details.representedByTransportAgent === true ? arrived : current
}

async function resolveInboundTenantAt(input: ResolveInboundTenantInput, at: string): Promise<InboundTenantResolution> {
  const normalized = normalizeInput(input)

  if (!normalized.environment) {
    return {
      status: 'unresolved',
      companyId: null,
      transportEdielId: normalized.transportEdielId,
      marketActorEdielId: normalized.marketActorEdielId,
      receiverEdielId: normalized.receiverEdielId,
      receiverSubaddress: normalized.receiverSubaddress,
      source: null,
      confidence: 0,
      evidence: [],
      reasons: ['Miljö saknas. Tenant-routing utan test/production blockeras.'],
      candidateCompanyIds: [],
      warnings: [],
    }
  }

  // Use one instant for profile validity, identifier scope and the mandate lookup.
  const now = Date.parse(at)
  const held = resolutionFromEvidence({ input: normalized, evidence: [] })
  if (!['test', 'production'].includes(normalized.environment) || !normalized.marketActorEdielId || !normalized.receiverEdielId) return held
  const identifiers = await supabaseService.from('tenant_actor_identifiers')
    .select('company_id,identifier_value,valid_from,valid_to', { count: 'exact' })
    .eq('environment', normalized.environment).eq('identifier_type', 'EdielId').eq('identifier_value', normalized.marketActorEdielId)
    .limit(8193).abortSignal(AbortSignal.timeout(2000))
  if (identifiers.error) throw identifiers.error
  if (identifiers.count == null || !Array.isArray(identifiers.data) || identifiers.count !== identifiers.data.length || identifiers.count > 8192) {
    held.reasons = ['Fullständig juridisk identitetsmängd saknas; lokal attribution hålls utan protokollfel.']; return held
  }
  const candidates = unique(identifiers.data.filter(row => Date.parse(row.valid_from) <= now && (!row.valid_to || Date.parse(row.valid_to) > now)).map(row => row.company_id))
  const allowedRoles: readonly string[] = normalized.messageFamily === 'PRODAT'
    ? [canonicalProdatProfileForMessage(normalized.messageCode)?.receiverRole].filter(role => role !== undefined)
    : canonicalBusinessSemanticsProjection({ family: normalized.messageFamily ?? '', code: normalized.messageCode ?? '' })?.receiverRoles ?? []
  // A shared UTILTS process can name either role. Never substitute one
  // for the other. The canonical receiver list still bounds eligibility.
  const processRole = normalized.messageFamily === 'UTILTS' && isUtiltsReference(normalized.applicationReference)
    ? processActorRole(normalized.applicationReference) : null
  // SIM-11: when the reference and the header name different roles, the file is always refused (42, field 311).
  // The receiver is still known, and every received file is answered (ACK-01). So the company may hold either role,
  // but only from the day the rule refuses the file.
  const refusedRole = processRole && input.subordinateRole && input.subordinateRole !== processRole &&
    getRule('UTILTS-MOTT-311-ROLL').scope.meddelanden.some(code => code === normalized.messageCode) &&
    periodAt('UTILTS-MOTT-311-ROLL', clean(input.receivedAt) ?? at).lage === 'aktiv' ? [input.subordinateRole] : []
  const expectedRoles = processRole && allowedRoles.includes('supplier') && allowedRoles.includes('energy_service_company')
    ? [processRole, ...refusedRole]
    : allowedRoles
  const roleName = (role: string) => role === 'electricity_supplier' ? 'supplier'
    : normalized.messageFamily === 'PRODAT' && role === 'energy_service_company' ? 'esco' : role
  const verified: InboundTenantEvidence[] = []
  let roleOutsideMandate = false
  for (const companyId of candidates) {
    try {
      const { identity, evidence } = await resolveCanonicalTenantEdielIdentityWithEvidence({ companyId, environment: normalized.environment as 'test' | 'production', asOf: at, requireExactCounts: true })
      if (identity.legalEdielId !== normalized.marketActorEdielId || identity.transportEdielId !== normalized.receiverEdielId) continue
      if (expectedRoles.length > 0 && !identity.roleCodes.some(role => expectedRoles.includes(roleName(role)))) {
        // identity.roleCodes holds only mandated roles. The evidence keeps every role the company holds.
        roleOutsideMandate ||= identity.representedByTransportAgent && evidence.records.roles.some(row =>
          typeof row.role_code === 'string' && expectedRoles.includes(roleName(row.role_code))
          && Date.parse(String(row.valid_from)) <= now && (!row.valid_to || Date.parse(String(row.valid_to)) > now))
        continue
      }
      verified.push({ companyId, source: 'verified_legal_identity', score: 400, details: { legalActorId: identity.legalActorId,
        legalEdielId: identity.legalEdielId, transportActorId: identity.transportActorId, transportEdielId: identity.transportEdielId,
        representedByTransportAgent: identity.representedByTransportAgent, transportRelationId: identity.transportRelationId,
        roleCodes: identity.roleCodes, identityEvidence: evidence } })
    } catch (error) {
      // A failed lookup cannot rule out a second eligible receiver. Neither a
      // mailbox hint nor the order of the candidates can establish uniqueness.
      const mandateMissing = error instanceof Error && MANDATE_ERRORS.some(code => error.message.startsWith(code))
      return { ...held, candidateCompanyIds: candidates, ...(mandateMissing ? { identityHold: 'mandate_missing' as const } : {}),
        reasons: ['Alla möjliga mottagares identiteter kunde inte verifieras. Meddelandet hålls utan bolagstilldelning.'] }
    }
  }
  const companies = unique(verified.map(row => row.companyId))
  const conflictingHint = [normalized.existingCompanyId, normalized.mailboxCompanyId].some(id => id && !companies.includes(id))
  if (companies.length !== 1 || conflictingHint) {
    return { ...held, status: companies.length > 1 || conflictingHint ? 'ambiguous' : 'unresolved',
      candidateCompanyIds: unique([...companies, normalized.existingCompanyId]), evidence: verified,
      reasons: ['Juridisk mottagare, teknisk transportidentitet och tenantkontext är inte entydigt verifierade; inga lokala objektfel skapas.'],
      // E-FEL-MOTTAGARE-208: the complete active identity set has no company with
      // this legal receiver. The ombud-level APERAK 42/208 is decided by the caller.
      ...(candidates.length === 0 ? { legalReceiverUnknown: true as const } : {}),
      ...(companies.length === 0 && !conflictingHint && roleOutsideMandate ? { identityHold: 'mandate_missing' as const } : {}) }
  }
  // A shared transport address cannot establish legal identity. Scope the
  // lookups before counting rows, and keep foreign hints out of diagnostics.
  const receiverCompanyId = companies[0]
  const subaddresses: SubaddressReview = { incomplete: false, conflicts: [], accepted: [] }
  const routingEvidence = [
    ...(await evidenceFromCommunicationRoute(normalized, receiverCompanyId)),
    ...(await evidenceFromActorSettings(normalized, receiverCompanyId)),
    ...(await evidenceFromRouteProfiles(normalized, receiverCompanyId, now, subaddresses)),
  ].filter(item => item.companyId === receiverCompanyId)
  if (subaddresses.incomplete) {
    return { ...held, candidateCompanyIds: companies, evidence: [...verified, ...routingEvidence],
      reasons: ['Ofullständig läsning av subadressprofiler. Pröva mottagarvägen innan fördelning.'] }
  }
  // A generic profile can conflict. A matching alternate must cover at
  // least the same family and application, including on a replay without 0026.
  if (subaddresses.conflicts.some(conflict => !subaddresses.accepted.some(match =>
    (!conflict.family || match.family === conflict.family) &&
    (!conflict.reference || match.reference === conflict.reference)))) {
    return { ...held, candidateCompanyIds: companies, evidence: [...verified, ...routingEvidence],
      reasons: [normalized.messageFamily === 'UTILTS'
        ? 'Avvikande subadress på mottagningsvägen. Kontrollera avsändare och mottagare före fördelning.'
        : 'B.Q22 – Avvikande subadress för rätt juridisk part. Omdirigera inte. Pröva negativ APERAK om möjligt, annars negativ CONTRL endast om ingen applikation kan nås.'] }
  }
  const result = resolutionFromEvidence({ input: normalized, evidence: verified })
  result.evidence = [...verified, ...routingEvidence]
  return result
}

export function tenantResolutionForStorage(resolution: InboundTenantResolution): Record<string, unknown> {
  return {
    status: resolution.status,
    companyId: resolution.companyId,
    transportEdielId: resolution.transportEdielId,
    marketActorEdielId: resolution.marketActorEdielId,
    receiverEdielId: resolution.receiverEdielId,
    receiverSubaddress: resolution.receiverSubaddress,
    source: resolution.source,
    confidence: resolution.confidence,
    reasons: resolution.reasons,
    warnings: resolution.warnings,
    candidateCompanyIds: resolution.companyId
      ? resolution.candidateCompanyIds.filter(id => id === resolution.companyId)
      : [],
    evidence: resolution.companyId
      ? resolution.evidence.filter(item => item.companyId === resolution.companyId)
      : [],
  }
}
