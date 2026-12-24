import type { Tables } from '@/supabase/database.types'
import { createHash } from 'node:crypto'
import { readRecoveryOriginalBasis } from '@/lib/ediel/recovery/sourceContext'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { supabaseService } from '@/lib/supabase/service'
import { strictIsoDate } from '@/lib/time/stockholm'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import type { EdielMessageRow } from '@/lib/ediel/types'

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

const contractColumns = [
  'id', 'company_id', 'customer_id', 'customer_site_id', 'site_id',
  'metering_point_id', 'status', 'requested_start_mode', 'requested_start_date', 'expected_start_at',
  'starts_at', 'calculated_earliest_start_date',
] as const
const testMessageColumns = [
  'id', 'raw_payload', 'switch_request_id',
] as const
const switchColumns = [
  'id', 'company_id', 'customer_id', 'site_id', 'customer_site_id',
  'metering_point_id', 'grid_owner_id', 'contract_id', 'customer_contract_id', 'requested_start_date',
  'prodat_variant', 'prodat_reason', 'status', 'request_type', 'lifecycle_blocked',
  'paused_at', 'inbound_z04_message_id', 'outbound_z03_message_id',
] as const

// Jobs and already-rendered messages can outlive a change of customer intent.
export async function assertZ03ContractStart(input: {
  companyId: string; contractId: string; customerId: string; siteId: string
  pointId: string; requestedStart: string | null
}) {
  const { companyId, contractId, customerId, siteId, pointId, requestedStart } = input
  const { data: contract, error } = await (tenantDb(companyId).from('customer_contracts')
    .select(contractColumns.join(',')) as ScopedSelect)
    .eq('id', contractId).eq('customer_id', customerId).maybeSingle<Pick<Tables<'customer_contracts'>, typeof contractColumns[number]>>()
  if (error || !contract || contract.id !== contractId || contract.company_id !== companyId ||
      contract.customer_id !== customerId || !['signed', 'active'].includes(contract.status) ||
      (contract.customer_site_id ?? contract.site_id) !== siteId ||
      (contract.site_id != null && contract.site_id !== siteId) ||
      (contract.metering_point_id != null && contract.metering_point_id !== pointId) ||
      !['specific_date', 'earliest_possible'].includes(contract.requested_start_mode)) {
    throw new Error('Z03 saknar ett verifierat avtal för kunden och anläggningen.')
  }
  const start = strictIsoDate(requestedStart, 'Bytesärendets startdatum')
  const earliest = contract.requested_start_mode === 'earliest_possible'
  const requested = earliest
    ? contract.requested_start_date ?? contract.expected_start_at ?? contract.starts_at
    : contract.requested_start_date
  const firstAllowed = strictIsoDate(requested, 'Avtalets startdatum')
  if (start < firstAllowed || (earliest && contract.calculated_earliest_start_date != null &&
      start < strictIsoDate(contract.calculated_earliest_start_date, 'Avtalets tidigaste startdatum'))) {
    throw new Error('Z03 får inte starta före avtalets begärda eller beräknade startdatum.')
  }
}

function hold(): never {
  throw new Error('Z03 stoppades eftersom bytesärendet eller startdatumet inte stämmer med meddelandet.')
}
function holdBilateral(): never {
  throw new Error('Z03 med Z25 (AV05) stoppades eftersom bytesärendet inte stämmer med meddelandet. Det har inte skickats.')
}
const AGREEMENT_ENDED = 'Z03 med Z25 (AV05) stoppades. Överenskommelsen med nätföretaget gäller inte längre för bytet, eller har ändrats sedan meddelandet köades. Det har inte skickats.'
const AGREEMENT_UNREAD = 'Z03 med Z25 (AV05) stoppades. Överenskommelsen med nätföretaget kunde inte prövas före sändning. Det har inte skickats.'

function identity(m: EdielMessageRow) {
  return JSON.stringify([m.id, m.company_id, m.environment, m.direction, m.message_code, m.message_family,
    m.original_message_id, m.source_operation_id, m.switch_request_id, m.customer_id, m.site_id, m.metering_point_id, m.grid_owner_id,
    m.intent_id, m.outbound_request_id, m.raw_payload])
}

export function z03StartAuthority(message: EdielMessageRow, wire: ReturnType<typeof tokenizeEdifact>, actorUserId: string) {
  const { segments, una } = wire
  const headers = segments.filter(s => s.tag === 'BGM')
  const hasSwitch = headers.some(s => segmentComposite(s, 1, una)[0]?.trim().toUpperCase() === 'Z03')
  if (!hasSwitch && message.message_code !== 'Z03') return null
  const reasons = prodatCharacteristicValues('223', segments, una)
  const reason = reasons[0]
  // Cancellation has its own authority check.
  if (reasons.length === 1 && reason === 'Z24') return null
  const bilateral = reasons.length === 1 && reason === 'Z25'
  const stop: () => never = bilateral ? holdBilateral : hold
  const companyId = message.company_id, customerId = message.customer_id, siteId = message.site_id
  const pointId = message.metering_point_id, switchId = message.switch_request_id
  const lines = segments.filter(s => s.tag === 'LIN')
  const dates = segments.filter(s => s.tag === 'DTM' && segmentComposite(s, 1, una)[0] === '92')
  const saved = identity(message)
  // A registered TGT fixture has no customer switch. Only the canonical database
  // gate may qualify it, and only for the exact persisted test payload.
  if (!bilateral && !switchId && message.environment === 'test' && message.message_code === 'Z03' && hasSwitch && companyId) {
    return async () => {
      const {data, error} = await (tenantDb(companyId).from('ediel_messages')
        .select(testMessageColumns.join(',')) as ScopedSelect).eq('id', message.id)
        .eq('environment','test').eq('direction','outbound').eq('message_family','PRODAT').eq('message_code','Z03').maybeSingle<Pick<Tables<'ediel_messages'>, typeof testMessageColumns[number]>>()
      if (error || !data || data.id !== message.id || data.switch_request_id != null || data.raw_payload !== message.raw_payload) hold()
      const current = await supabaseService.rpc('ediel_require_switch_original_current_v1', {
        p_company_id:companyId, p_message_id:message.id,
      })
      if (current.error || saved !== identity(message)) hold()
    }
  }
  let originalContract: string | undefined
  return async () => {
    if (!hasSwitch || message.message_family !== 'PRODAT' || message.message_code !== 'Z03' ||
        headers.length !== 1 || lines.length !== 1 || dates.length !== 1 || reasons.length !== 1 ||
        (reason !== 'Z22' && reason !== 'Z23' && reason !== 'Z25') || segments.indexOf(dates[0]) < segments.indexOf(lines[0]) ||
        !companyId || !customerId || !siteId || !pointId || !switchId || !message.source_operation_id ||
        saved !== identity(message)) stop()
    // En omsändning efter kvittens saknar egen prövning av överenskommelsen. H stoppas där och får förberedas på nytt.
    if (bilateral && message.source_operation_id !== switchId) stop()
    if (message.source_operation_id !== switchId) {
      if (!message.original_message_id || !message.raw_payload) hold()
      const basis = await readRecoveryOriginalBasis({companyId, messageId:message.id, actorUserId})
      if (!basis || basis.operationId !== message.source_operation_id || basis.originalMessageId !== message.original_message_id ||
          basis.correctedPayloadHash !== createHash('sha256').update(message.raw_payload, 'utf8').digest('hex')) hold()
      const current = await supabaseService.rpc('ediel_require_switch_original_current_v1', {
        p_company_id:companyId, p_message_id:message.id,
      })
      if (current.error) hold()
    }
    const { data: row, error } = await (tenantDb(companyId).from('supplier_switch_requests')
      .select(switchColumns.join(',')) as ScopedSelect)
      .eq('id', switchId).eq('customer_id', customerId).eq('site_id', siteId)
      .eq('metering_point_id', pointId).maybeSingle<Pick<Tables<'supplier_switch_requests'>, typeof switchColumns[number]>>()
    if (error || !row || row.id !== switchId || row.company_id !== companyId || row.customer_id !== customerId ||
        row.site_id !== siteId || (row.customer_site_id != null && row.customer_site_id !== siteId) ||
        row.metering_point_id !== pointId || row.grid_owner_id !== message.grid_owner_id ||
        row.lifecycle_blocked !== false || row.paused_at != null || row.inbound_z04_message_id != null ||
        row.outbound_z03_message_id !== message.id || !['prepared','queued','submitted'].includes(row.status) ||
        row.request_type !== (reason === 'Z23' ? 'move_in' : 'switch') ||
        (bilateral && (row.prodat_variant !== 'H' || row.prodat_reason !== 'Z25')) ||
        (row.prodat_reason != null && row.prodat_reason !== reason) ||
        (row.prodat_variant != null && row.prodat_variant !== (bilateral ? 'H' : reason === 'Z22' ? 'L' : 'LK'))) stop()
    const contractId = row.customer_contract_id ?? row.contract_id
    if (!contractId || (row.contract_id != null && row.contract_id !== contractId) ||
        (originalContract && originalContract !== contractId)) stop()
    originalContract = contractId
    const requestedStart = strictIsoDate(row.requested_start_date, 'Z03 startdatum')
    const date = segmentComposite(dates[0], 1, una)
    if (date.length !== 3 || date[1] !== requestedStart.replaceAll('-', '') + '0000' || date[2] !== '203') stop()
    await assertZ03ContractStart({companyId, contractId, customerId, siteId, pointId, requestedStart})
    if (bilateral) {
      // Läser om överenskommelsen, granskningen och meddelandet i databasen. Körs även omedelbart före sändning.
      const current = await supabaseService.rpc('ediel_require_switch_original_current_v1', {
        p_company_id: companyId, p_message_id: message.id,
      })
      if (current.error) throw new Error(/^(?:bilateral_prodat|switch_original)_/.test(current.error.message ?? '') ? AGREEMENT_ENDED : AGREEMENT_UNREAD, { cause: current.error })
    }
    if (saved !== identity(message)) hold()
  }
}
