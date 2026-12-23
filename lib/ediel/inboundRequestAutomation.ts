import { supabaseService } from '@/lib/supabase/service'
import { ApiInputError } from '@/lib/api/strictRequest'
import { parseCanonicalEdielPayload, UNREADABLE_MAIL_NOT_EDIEL } from '@/lib/ediel/core/canonicalMessage'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { canonicalUtiltsProfileForMessage } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import {canonicalUtiltsTransactions} from '@/lib/ediel/utilts/canonicalObservationScope'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import { postgrestEqAny } from '@/lib/ediel/matching/postgrestFilter'
import { powerOfAttorneyIsWithinValidity } from '@/lib/customers/poaReadiness'

export type InboundRequestDecisionStatus = 'ready_to_answer' | 'pending_review' | 'not_applicable'

export function resolveInboundIdentityRequirements(input: {
  family: string | null | undefined
  code: string | null | undefined
  regulatingObject?: boolean
}): { requiresMeteringPoint: boolean; requiresGridArea: boolean } {
  if (String(input.family ?? '').trim().toUpperCase() !== 'UTILTS') {
    return { requiresMeteringPoint: true, requiresGridArea: false }
  }
  const profile = canonicalUtiltsProfileForMessage(input.code)
  return profile
    ? {
        requiresMeteringPoint: profile.requiresMeteringPoint && !(input.regulatingObject && profile.identityRequirement==='metering_point_or_regulating_object'),
        requiresGridArea: profile.requiresGridArea,
      }
    : { requiresMeteringPoint: true, requiresGridArea: false }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function isMissingSchemaError(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return Boolean(maybe && ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(maybe.code ?? '') || /does not exist|schema cache|column .* does not exist/i.test(maybe?.message ?? ''))
}

function actorRoleFromFamily(senderEdielId: string | null, messageFamily: string | null): string {
  if (!senderEdielId) return 'unknown_actor'
  const family = String(messageFamily ?? '').toUpperCase()
  if (family === 'PRODAT') return 'market_actor'
  if (family === 'UTILTS') return 'metering_data_actor'
  if (family === 'APERAK' || family === 'CONTRL' || family === 'UTILTS_ERR') return 'ack_actor'
  return 'unknown_actor'
}

async function loadMessage(messageId: string, companyId: string): Promise<EdielMessageRow> {
  const { data, error } = await supabaseService
    .from('ediel_messages')
    .select('*')
    .eq('id', messageId)
    .eq('company_id', companyId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new ApiInputError('Meddelandet hittades inte i valt bolag.', 'inbound_message_not_found', 404)
  return data as EdielMessageRow
}

async function matchMeteringPointWithinTenant(input: {
  companyId: string
  facilityId: string | null
  meteringPointId: string | null
}) {
  const orParts = [
    postgrestEqAny(['metering_point_id', 'normalized_metering_point_id'], [], input.meteringPointId ? [input.meteringPointId] : []),
    postgrestEqAny(['site_facility_id', 'anlage_id'], [], input.facilityId ? [input.facilityId] : []),
  ].filter(Boolean).join(',')

  if (!orParts) return { status: 'missing_identifiers' as const, row: null, count: 0 }

  const { data, error } = await supabaseService
    .from('metering_points')
    .select('id,customer_id,customer_site_id,site_id,metering_point_id,site_facility_id,status')
    .eq('company_id', input.companyId)
    .or(orParts)
    .limit(3)

  if (error) {
    if (isMissingSchemaError(error)) return { status: 'schema_missing' as const, row: null, count: 0 }
    throw error
  }

  const rows = (data ?? []) as Record<string, unknown>[]
  if (rows.length === 1) return { status: 'matched' as const, row: rows[0], count: 1 }
  if (rows.length > 1) return { status: 'ambiguous' as const, row: null, count: rows.length }
  return { status: 'not_found' as const, row: null, count: 0 }
}

export async function findActiveAuthorization(input: {
  companyId: string
  customerId: string | null
  customerSiteId: string | null
  meteringPointId: string | null
}) {
  if (!input.customerId) return { status: 'missing_customer' as const, row: null }

  const contract = await supabaseService
    .from('customer_contracts')
    .select('id,status,starts_at,ends_at')
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .in('status', ['active', 'signed'])
    .order('starts_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!contract.error && contract.data) return { status: 'active_contract' as const, row: contract.data as Record<string, unknown> }
  if (contract.error && !isMissingSchemaError(contract.error)) throw contract.error

  const poa = await supabaseService
    .from('powers_of_attorney')
    .select('id,company_id,customer_id,status,revoked_at,valid_from,valid_to,valid_until,expires_at')
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .in('status', ['active', 'signed', 'valid'])
    .is('revoked_at', null)
    .order('valid_from', { ascending: false })
    .limit(25)

  if (poa.error && !isMissingSchemaError(poa.error)) throw poa.error
  // Same validity boundary as reads: a POA past its end is not authority even
  // while the stored status still says signed (before the expiry sweep).
  const now = new Date()
  const current = ((poa.error ? [] : poa.data ?? []) as Record<string, unknown>[]).find((row) =>
    row.company_id === input.companyId && row.customer_id === input.customerId && !row.revoked_at
    && powerOfAttorneyIsWithinValidity(row, now))
  if (current) return { status: 'active_power_of_attorney' as const, row: current }

  return { status: 'missing_authorization' as const, row: null }
}

async function createManualReview(input: {
  companyId: string | null
  edielMessageId: string
  issueType: string
  title: string
  description: string
  payload: Record<string, unknown>
}) {
  const { data, error } = await supabaseService
    .from('ediel_manual_review_items')
    .upsert({
      company_id: input.companyId,
      ediel_message_id: input.edielMessageId,
      issue_type: input.issueType,
      title: input.title,
      description: input.description,
      status: 'open',
      payload: input.payload,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'ediel_message_id,issue_type' })
    .select('id')
    .maybeSingle()

  if (error && !isMissingSchemaError(error)) throw error
  return text(data?.id)
}

export async function evaluateInboundEdielRequest(input: {
  messageId: string
  companyId: string
  forceManualReview?: boolean
}) {
  if (!input.companyId?.trim()) throw new ApiInputError('Ett behörighetskontrollerat bolag krävs.', 'inbound_company_required', 403)
  const message = await loadMessage(input.messageId, input.companyId)
  if (String(message.message_standard) === 'email') {
    throw new ApiInputError('Raden är ett mejl som mottagningen inte kunde läsa in, inte ett Ediel-meddelande.', UNREADABLE_MAIL_NOT_EDIEL, 422)
  }
  const canonical = parseCanonicalEdielPayload({
    rawPayload: message.raw_payload,
    direction: message.direction,
    standardHint: message.message_standard,
  })

  const companyId = text(message.company_id)
  const messageFamily = text(message.message_family) ?? canonical.messageFamilyForStorage
  const messageCode = text(String(message.message_code ?? '')) ?? canonical.messageCode
  const senderEdielId = text(message.sender_ediel_id) ?? canonical.sender
  const receiverEdielId = text(message.receiver_ediel_id) ?? canonical.receiver
  const receiverSubaddress = text(message.receiver_sub_address) ?? canonical.receiverSubAddress
  const facilityId = text(canonical.facilityId) ?? text(object(message.parsed_payload).facilityId)
  const meteringPointId = text(canonical.meteringPointId) ?? text(message.metering_point_id) ?? text(object(message.parsed_payload).meteringPointId)
  const gridAreaId = text(canonical.gridArea) ?? text(object(message.parsed_payload).gridAreaId)
  const utiltsWire=String(messageFamily ?? '').toUpperCase()==='UTILTS' ? tokenizeEdifact(message.raw_payload ?? '') : null
  const utiltsTransactions=utiltsWire ? canonicalUtiltsTransactions(utiltsWire.segments.slice(utiltsWire.segments.findIndex(segment=>segment.tag==='UNH')),utiltsWire.una,0) : []
  const ownHeader=utiltsTransactions[0]?.segments.filter(segment=>segment.index<(utiltsTransactions[0].observations[0]?.segmentIndex ?? Number.POSITIVE_INFINITY)) ?? []
  const regulatingObject=Boolean(utiltsWire && ownHeader.some(segment=>segment.tag==='LOC' && segmentComposite(segment,1,utiltsWire.una)[0]==='175'))
  const ownAreas=utiltsWire ? ownHeader.filter(segment=>segment.tag==='LOC' && ['239','232','233'].includes(segmentComposite(segment,1,utiltsWire.una)[0])) : []
  const identityRequirements = resolveInboundIdentityRequirements({ family: messageFamily, code: messageCode,regulatingObject })
  const warnings: string[] = []
  const errors: string[] = []
  if(utiltsWire && utiltsTransactions.length!==1) errors.push('Autosvar kräver ett eget fastställt transaktionsscope; flera eller saknade IDE ska behandlas i den kanoniska per-transaktionsvägen.')
  if(utiltsWire && !identityRequirements.requiresMeteringPoint && !regulatingObject && ownAreas.length===0) errors.push('Objekt-/produktscope är inte fastställt från egen transaktion; invänta källbelagd områdes- eller produktauktoritet.')
  if(regulatingObject) errors.push('Reglerobjekt kräver verifierad versionerad objekt-/mandatauktoritet före autosvar.')

  if (message.direction !== 'inbound') warnings.push('Meddelandet är inte inbound och ska normalt inte behandlas som inkommande begäran.')
  if (!companyId) errors.push('Tenant saknas. Tenant måste lösas innan kund eller mätpunkt matchas.')
  if (!senderEdielId) warnings.push('Avsändande Ediel-ID saknas eller kunde inte läsas.')
  if (!receiverEdielId) warnings.push('Mottagande Ediel-ID saknas eller kunde inte läsas.')
  if (!receiverSubaddress) warnings.push('Mottagande subadress saknas. Kontrollera route och meddelandetyp innan autosvar.')

  let meteringMatch: Awaited<ReturnType<typeof matchMeteringPointWithinTenant>> | null = null
  let authorization: Awaited<ReturnType<typeof findActiveAuthorization>> | null = null

  if (companyId) {
    if (identityRequirements.requiresMeteringPoint) {
      meteringMatch = await matchMeteringPointWithinTenant({ companyId, facilityId, meteringPointId })
      if (meteringMatch.status !== 'matched') {
        errors.push(
          meteringMatch.status === 'missing_identifiers'
            ? 'Anläggnings-id/mätpunkts-id saknas i meddelandet.'
            : meteringMatch.status === 'ambiguous'
              ? 'Flera mätpunkter matchar inom tenant.'
              : 'Ingen säker mätpunktsmatchning inom tenant.'
        )
      } else {
        authorization = await findActiveAuthorization({
          companyId,
          customerId: text(meteringMatch.row?.customer_id),
          customerSiteId: text(meteringMatch.row?.customer_site_id) ?? text(meteringMatch.row?.site_id),
          meteringPointId: text(meteringMatch.row?.id),
        })
        if (authorization.status === 'missing_authorization') errors.push('Aktivt avtal/fullmakt saknas för matchad kund och mätpunkt.')
      }
    }
    if (identityRequirements.requiresGridArea && !gridAreaId) errors.push('Nätområde saknas för UTILTS-profilen.')
  }

  const status: InboundRequestDecisionStatus = errors.length > 0 || input.forceManualReview ? 'pending_review' : 'ready_to_answer'
  const recommendedAck = (() => {
    if (status === 'pending_review') return 'manual_review'
    const family = String(messageFamily ?? '').toUpperCase()
    if (family === 'UTILTS') return 'contrl_then_aperak_or_utilts_err'
    if (family === 'PRODAT') return 'contrl_then_aperak'
    return 'technical_ack_only'
  })()

  const decisionPayload = {
    company_id: companyId,
    ediel_message_id: message.id,
    sender_ediel_id: senderEdielId,
    receiver_ediel_id: receiverEdielId,
    receiver_subaddress: receiverSubaddress,
    message_family: messageFamily,
    message_code: messageCode,
    application_reference: text(message.application_reference) ?? canonical.applicationReference,
    actor_role: actorRoleFromFamily(senderEdielId, messageFamily),
    decision_status: status,
    recommended_ack: recommendedAck,
    matched_customer_id: text(meteringMatch?.row?.customer_id),
    matched_customer_site_id: text(meteringMatch?.row?.customer_site_id) ?? text(meteringMatch?.row?.site_id),
    matched_metering_point_id: text(meteringMatch?.row?.id),
    authorization_status: authorization?.status ?? null,
    warnings: warnings.map((message) => ({ message })),
    errors: errors.map((message) => ({ message })),
    identifiers: {
      facility_id: facilityId,
      metering_point_id: meteringPointId,
      grid_area_id: gridAreaId,
      transaction_reference: text(message.transaction_reference) ?? canonical.transactionReference,
      business_reference: text(message.external_reference) ?? canonical.businessReference,
    },
    updated_at: new Date().toISOString(),
  }

  const { data, error } = await supabaseService
    .from('ediel_inbound_request_decisions')
    .upsert(decisionPayload, { onConflict: 'ediel_message_id' })
    .select('*')
    .maybeSingle()

  if (error && !isMissingSchemaError(error)) throw error

  let manualReviewId: string | null = null
  if (status === 'pending_review') {
    manualReviewId = await createManualReview({
      companyId,
      edielMessageId: message.id,
      issueType: companyId ? 'business_match_or_authorization' : 'tenant_resolution_required',
      title: 'Inkommande Ediel-meddelande kräver granskning',
      description: errors[0] ?? warnings[0] ?? 'Systemet kunde inte besluta ett säkert autosvar.',
      payload: decisionPayload,
    })
  }

  return {
    ...(data as Record<string, unknown> | null ?? decisionPayload),
    manual_review_id: manualReviewId,
  }
}
