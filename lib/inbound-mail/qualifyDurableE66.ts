import { E66_FILE_TURN_MS, resumeE66PointDelivery, storeE66PointDelivery } from './continueE66PointDelivery'
import { e66Sg11ReviewEnabled } from '@/lib/inbound-mail/e66Steps'
import { SAME_MAIL_DEADLINE } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { isUnassignedE66Issue } from '@/lib/ediel/utilts/periodicReasonGuide'
import type { E66Claimed } from '@/lib/inbound-mail/recordE66Failure'
import { prepareDurableE66TechnicalRejection } from '@/lib/ediel/ack/durableE66TechnicalRejection'
import { E66_SG11_TIMESTAMP_REVIEW } from '@/lib/ediel/utilts/e66ObservationTimestampDiagnostic'
import { processInboundUtiltsMessage, type DurableE66RequestBasis } from '@/lib/ediel/flows/utiltsDataRequest.part-2'
import type { E66RequestCorrelationReview } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import type { E66BasisUnclear, E66SeriesQuestion, ReadE66SeriesBasis } from '@/lib/ediel/utilts/e66SeriesBasis'
import type { prepareUtiltsPersistenceRpcArguments } from '@/lib/ediel/utilts/transactionPersistence'
import { supabaseService } from '@/lib/supabase/service'

export type DurableE66Scope = {
  actorUserId: string
  companyId: string
  environment: 'test' | 'production'
  mailboxId: string
}

type PeakReview = 'missing_peak_review' | 'peak_energy_review'

type QualificationResult =
  | { state: 'idle' }
  | { state: 'separate_energy_review'; sourceId: string; meterValueId: string }
  | { state: 'qualified' | 'progress' | 'file_size_review' | 'issuer_review' | 'registration_rejected' | 'request_review' | 'sg11_format_review' | PeakReview | 'separate_peak_review' | 'mixed_qualified' | 'mixed_prelinked_review' | 'technical_rejected' | 'stopped'; sourceId: string }

type NativeScope = {
  p_company: string
  p_environment: DurableE66Scope['environment']
  p_mailbox: string
  p_actor: string
}

type NativeCommit = NativeScope & {
  p_source: string
  p_lease: string
  p_transactions: ReturnType<typeof prepareUtiltsPersistenceRpcArguments>['p_transactions']
}

type Outcome = PromiseLike<{ data: unknown; error: { message: string } | null }>

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const sha256 = /^[0-9a-f]{64}$/
const turnState = { finished: 'qualified', set_aside: 'request_review', paused: 'progress' } as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSeriesBasis(value: unknown): value is Awaited<ReturnType<ReadE66SeriesBasis>>[number] {
  return isRecord(value) && typeof value.transactionId === 'string' &&
    (value.sender === null || value.sender === 'foreign' || value.sender === 'unclear') &&
    (value.supply === null || value.supply === 'outside' || value.supply === 'unclear')
}

/** The saved refusal no longer agrees with the basis, and a case is open. The file must not fail on every attempt. */
const REJECTION_BASIS_CHANGED = Symbol('e66_rejection_basis_changed')

export async function qualifyNextDurableE66(scope: DurableE66Scope, onClaim?: E66Claimed, contrlOnly = false, mayStart?: () => boolean): Promise<QualificationResult> {
  const until = Date.now() + E66_FILE_TURN_MS
  // The local forward migration supplies these RPCs. Generated types remain
  // owned by the official generator for the final migration graph.
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as {
    (name: 'gridex_claim_e66_qualification_v1', args: NativeScope): Outcome
    (name: 'gridex_commit_e66_qualification_v1', args: NativeCommit | (Omit<NativeCommit, 'p_transactions'> & {
      p_transactions: { operation: 'apply_separate_energy_review'; assessmentId: string; transactionId: string; energyTransactionId: string; transactions: NativeCommit['p_transactions'] }
        | { operation: 'hold_sg11_format_review' } | { operation: `hold_${PeakReview}`; assessmentId: string; transactionId: string }
    })): Outcome
    (name: 'gridex_commit_mixed_e66_qualification_v1', args: NativeCommit & {p_assessment:string}): Outcome
    (name: 'gridex_hold_prelinked_mixed_e66_v1', args: Omit<NativeCommit,'p_transactions'> & {p_assessment:string}): Outcome
    (name: 'gridex_commit_e66_matched_qualification_v1', args: NativeCommit & {p_reply: DurableE66RequestBasis}): Outcome
    (name: 'gridex_commit_e66_point_delivery_v1', args: NativeCommit & { p_assessment: string }): Outcome
    (name: 'gridex_read_e66_point_delivery_v1' | 'gridex_step_e66_point_delivery_v1' | 'gridex_finish_e66_point_delivery_v1' | 'gridex_yield_e66_point_delivery_v1', args: Omit<NativeCommit, 'p_transactions'>): Outcome
    (name: 'gridex_review_e66_points_v1', args: Omit<NativeCommit,'p_transactions'> & {
      p_missing: string[]; p_read_errors: string[]; p_hold_mixed: boolean
    }): Outcome
    (name: 'gridex_read_e66_series_basis_v1', args: Omit<NativeCommit,'p_transactions'> & {p_series: E66SeriesQuestion[]}): Outcome
    (name: 'gridex_hold_e66_basis_review_v1', args: Omit<NativeCommit,'p_transactions'> & {p_cause: E66BasisUnclear | 'e66_rejection_basis_changed'}): Outcome
    (name: 'gridex_note_e66_request_deviation_v1', args: Omit<NativeCommit,'p_transactions'> & {p_reason: string}): Outcome
    (name: 'gridex_hold_e66_request_correlation_v1', args: Omit<NativeCommit,'p_transactions'> & {p_review:E66RequestCorrelationReview}): Outcome
    (name: 'gridex_commit_e66_registration_rejection_v1' | 'gridex_commit_e66_e50_rejection_v1' | 'gridex_commit_e66_e10_rejection_v1' | 'gridex_commit_e66_unassigned_rejection_v1' | 'gridex_commit_e66_series_rejection_v1', args: NativeCommit): Outcome
    (name: 'gridex_finish_e66_registration_rejection_v1' | 'gridex_finish_e66_e50_rejection_v1' | 'gridex_finish_e66_e10_rejection_v1' | 'gridex_finish_e66_unassigned_rejection_v1' | 'gridex_finish_e66_series_rejection_v1' | 'gridex_hold_e66_service_decision_v1', args: Omit<NativeCommit,'p_transactions'>): Outcome
    (name: 'gridex_finish_e66_technical_rejection_v1', args: Omit<NativeCommit,'p_transactions'> & {p_ack: string}): Outcome
  }
  const nativeScope = {
    p_company: scope.companyId,
    p_environment: scope.environment,
    p_mailbox: scope.mailboxId,
    p_actor: scope.actorUserId,
  }
  const claim = await rpc('gridex_claim_e66_qualification_v1', nativeScope)
  if (claim.error) throw new Error(`e66_qualification_claim_failed:${claim.error.message}`)
  if (!isRecord(claim.data)) throw new Error('e66_qualification_claim_invalid')
  const { kind, phase, sourceId, leaseToken } = claim.data
  if (kind === 'idle') return { state: 'idle' }
  if (kind !== 'claimed' || phase !== 'qualification' ||
      typeof sourceId !== 'string' || !uuid.test(sourceId) ||
      typeof leaseToken !== 'string' || !uuid.test(leaseToken)) {
    throw new Error('e66_qualification_claim_invalid')
  }

  onClaim?.(sourceId, leaseToken)
  const claimedSource = { ...nativeScope, p_source:sourceId,p_lease:leaseToken }
  // The registry may have changed since the file was accepted. An open
  // delivery therefore continues from its saved decision.
  if (claim.data.openPointDelivery === true) {
    if (contrlOnly) return { state: 'stopped', sourceId }
    return { state: turnState[await resumeE66PointDelivery(rpc, claimedSource, until)], sourceId }
  }
  const hasContrlTime = () => Date.now() < until && (mayStart?.() ?? true)
  const checkContrlTime = () => {
    if (!hasContrlTime()) throw SAME_MAIL_DEADLINE
  }
  if (!hasContrlTime()) return { state: 'progress', sourceId }
  let technicalAckId: string | null = null
  let rejectedRegistration = false
  let rejection: 'registration' | 'e50' | 'e10' | 'unassigned' | 'series' = 'registration'
  let peakReview: PeakReview | null = null
  let separateReview: QualificationResult | null = null
  let heldForIssuerReview = false
  let heldForRequestReview = false
  let heldForSg11FormatReview = false
  let pausedDelivery = false
  // Before the first durable receipt there is no position to yield. Stop at
  // the engine's last safe start, leave the claim for expiry and start fresh
  // next run. An early run can use more than one turn to reach this receipt.
  const mayContinuePointDelivery = () => {
    if (!(mayStart?.() ?? Date.now() < until)) pausedDelivery = true
    return !pausedDelivery
  }
  let mixedResult: 'mixed_qualified' | 'mixed_prelinked_review' | null = null
  const mixedEnabled = scope.environment === 'test' &&
    process.env.GRIDEX_EDIEL_DURABLE_E66_MIXED === '1' &&
    e66Sg11ReviewEnabled()
  const commitMixed = async (p_transactions: {
    operation: 'qualify_mixed'; assessmentId: string; transactions: NativeCommit['p_transactions']
  } | { operation: 'hold_prelinked_mixed'; assessmentId: string }, expected: 'mixed_qualified' | 'mixed_prelinked_review') => {
    if (!uuid.test(p_transactions.assessmentId)) throw new Error('e66_mixed_qualification_assessment_invalid')
    const commonArgs={...claimedSource,p_assessment:p_transactions.assessmentId}
    const result=p_transactions.operation === 'qualify_mixed'
      ? await rpc('gridex_commit_mixed_e66_qualification_v1', {...commonArgs,p_transactions:p_transactions.transactions})
      : await rpc('gridex_hold_prelinked_mixed_e66_v1',commonArgs)
    if (result.error) throw new Error(`e66_mixed_qualification_failed:${result.error.message}`)
    if (!isRecord(result.data) || result.data.kind !== expected || result.data.sourceId !== sourceId ||
        typeof result.data.replayed !== 'boolean') throw new Error('e66_mixed_qualification_receipt_invalid')
    mixedResult = expected
  }
  const holdPeak = (kind: PeakReview) => async (assessmentId: string, transactionId: string) => {
    if (!uuid.test(assessmentId) || !transactionId.trim()) throw new Error(`e66_${kind}_scope_invalid`)
    const reply = await rpc('gridex_commit_e66_qualification_v1', {
      ...claimedSource, p_transactions: { operation: `hold_${kind}`, assessmentId, transactionId },
    })
    if (reply.error) throw new Error(`e66_${kind}_failed:${reply.error.message}`)
    const receipt = reply.data
    if (!isRecord(receipt) || receipt.kind !== kind || receipt.sourceId !== sourceId ||
        receipt.assessmentId !== assessmentId || receipt.transactionId !== transactionId ||
        receipt.reason !== 'UTILTS_MISSING_PEAK_REVIEW' || typeof receipt.replayed !== 'boolean') {
      throw new Error(`e66_${kind}_receipt_invalid`)
    }
    peakReview = kind
  }
  let finishedRejection = false
  const holdBasisReview = async (cause: E66BasisUnclear | 'e66_rejection_basis_changed') => {
    const reply = await rpc('gridex_hold_e66_basis_review_v1', { ...claimedSource, p_cause: cause })
    if (reply.error) throw new Error(`e66_basis_review_failed:${reply.error.message}`)
    if (reply.data !== 'held' && reply.data !== 'finished') throw new Error('e66_basis_review_receipt_invalid')
    finishedRejection = reply.data === 'finished'
    heldForRequestReview = !finishedRejection
  }
  // The database refused the decision by name. The hold is only given when an earlier refusal is saved
  // for the same file, so every other error is reported as before.
  const holdChangedRejection = async (refused: string) => {
    if (!/^[a-z][a-z0-9_]{2,99}$/.test(refused)) return
    const held = await holdBasisReview('e66_rejection_basis_changed').then(() => true, () => false)
    if (held) throw REJECTION_BASIS_CHANGED
  }
  const applicationResult = await processInboundUtiltsMessage({
    actorUserId: scope.actorUserId,
    edielMessageId: sourceId,
    holdDurableE66MissingPeakReview: holdPeak('missing_peak_review'),
    holdDurableE66PeakEnergyReview: holdPeak('peak_energy_review'),
    async holdDurableE66SeparatePeakReview(assessmentId, transactionId, energyTransactionId, transactions) {
      if (!uuid.test(assessmentId) || !transactionId.trim() || !energyTransactionId.trim() || transactionId === energyTransactionId) {
        throw new Error('e66_separate_peak_review_scope_invalid')
      }
      const reply = await rpc('gridex_commit_e66_qualification_v1', {
        ...claimedSource, p_transactions: { operation: 'apply_separate_energy_review', assessmentId, transactionId, energyTransactionId, transactions },
      })
      if (reply.error) throw new Error(`e66_separate_peak_review_failed:${reply.error.message}`)
      const receipt = reply.data
      if (!isRecord(receipt) || (receipt.kind !== 'separate_peak_review' && receipt.kind !== 'separate_energy_review') || receipt.sourceId !== sourceId ||
          receipt.assessmentId !== assessmentId || receipt.transactionId !== transactionId ||
          receipt.energyTransactionId !== energyTransactionId || typeof receipt.replayed !== 'boolean') {
        throw new Error('e66_separate_peak_review_receipt_invalid')
      }
      if (receipt.kind === 'separate_energy_review') {
        if (typeof receipt.meterValueId !== 'string' || !uuid.test(receipt.meterValueId)) {
          throw new Error('e66_separate_peak_review_receipt_invalid')
        }
        separateReview = { state: 'separate_energy_review', sourceId, meterValueId: receipt.meterValueId }
        return receipt.meterValueId
      }
      if ('meterValueId' in receipt) throw new Error('e66_separate_peak_review_receipt_invalid')
      separateReview = { state: 'separate_peak_review', sourceId }
      return null
    },
    async confirmDurableE66IssuerReview() {
      // Retain the normal retry lease. Only report a hold once the operator can see it.
      const { tenantDb } = await import('@/lib/supabase/tenantDb')
      type ReviewQuery = {
        eq(column: string, value: string): ReviewQuery
        maybeSingle(): Promise<{ error: unknown; data: { id: string } | null }>
      }
      const query = tenantDb(scope.companyId).from('ediel_manual_review_items').select('id') as ReviewQuery
      const review = await query
        .eq('ediel_message_id', sourceId).eq('issue_type', 'UTILTS_ISSUER_IDENTITY_BASIS_UNAVAILABLE')
        .eq('status', 'open').maybeSingle()
      if (review.error || !review.data?.id) throw new Error('e66_issuer_review_missing')
      heldForIssuerReview = true
    },
    // Keep technical syntax and reference checks before any size decision.
    contrlOnly: contrlOnly || claim.data.fileTooLarge === true,
    checkContrlTime,
    async tryDurableE66TechnicalRejection(message, reuse) {
      technicalAckId = await prepareDurableE66TechnicalRejection({ ...scope, message, sourceId, reuse, checkTime: checkContrlTime })
      return technicalAckId
    },
    ...(e66Sg11ReviewEnabled() ? {
      async holdDurableE66Sg11FormatReview() {
        const reply = await rpc('gridex_commit_e66_qualification_v1', {
          ...claimedSource, p_transactions: { operation: 'hold_sg11_format_review' },
        })
        if (reply.error) throw new Error(`e66_sg11_format_review_failed:${reply.error.message}`)
        if (!isRecord(reply.data) || reply.data.kind !== 'sg11_format_review' || reply.data.sourceId !== sourceId ||
            typeof reply.data.replayed !== 'boolean' || !isRecord(reply.data.diagnostic) ||
            reply.data.diagnostic.reason !== E66_SG11_TIMESTAMP_REVIEW) {
          throw new Error('e66_sg11_format_review_receipt_invalid')
        }
        heldForSg11FormatReview = true
      },
    } : {}),
    ...(mixedEnabled ? {
      async commitDurableE66MixedQualification(command: ReturnType<typeof prepareUtiltsPersistenceRpcArguments>, assessmentId: string) {
        if (command.p_actor_user_id !== scope.actorUserId || command.p_company_id !== scope.companyId ||
            command.p_environment !== scope.environment || command.p_source_message_id !== sourceId ||
            command.p_message_code !== 'E66' || command.p_transactions.length < 2)
          throw new Error('e66_mixed_qualification_command_scope_invalid')
        await commitMixed({operation:'qualify_mixed',assessmentId,transactions:command.p_transactions},'mixed_qualified')
      },
      async holdDurableE66PrelinkedMixed(assessmentId: string) {
        await commitMixed({operation:'hold_prelinked_mixed',assessmentId},'mixed_prelinked_review')
      },
    } : {}),
    ...(!mixedEnabled ? {
      mayContinuePointDelivery,
      async commitDurableE66PointDelivery(command: ReturnType<typeof prepareUtiltsPersistenceRpcArguments>, assessmentId: string, positiveRequested: boolean) {
        if (command.p_actor_user_id !== scope.actorUserId || command.p_company_id !== scope.companyId ||
            command.p_environment !== scope.environment || command.p_source_message_id !== sourceId ||
            command.p_message_code !== 'E66' || !uuid.test(assessmentId) || command.p_transactions.length < 2) {
          throw new Error('e66_point_delivery_scope_invalid')
        }
        if (!mayContinuePointDelivery()) return null
        const saved = await rpc('gridex_commit_e66_point_delivery_v1', {
          ...claimedSource, p_transactions: command.p_transactions, p_assessment: assessmentId,
        })
        if (saved.error) throw new Error(`e66_point_delivery_failed:${saved.error.message}`)
        if (saved.data !== sourceId) throw new Error('e66_point_delivery_receipt_invalid')
        const { checkpoint, finish, batches } = await storeE66PointDelivery(rpc, claimedSource, until, positiveRequested)
        return {
          // More series than one batch are answered on the file's next turn, from the saved decision.
          checkpoint, until, replies: new Set((batches[0] ?? []).map(row => row.transactionId)),
          finish: async () => {
            const end = await finish(1)
            if (end === 'set_aside') heldForRequestReview = true
            pausedDelivery = end === 'paused'
          },
        }
      },
    } : {}),
    async reviewDurableE66Points(missing, readErrors, ordinaryPoints) {
      const result = await rpc('gridex_review_e66_points_v1', {
        ...claimedSource, p_missing: missing, p_read_errors: readErrors, p_hold_mixed: !mixedEnabled && !ordinaryPoints,
      })
      if (result.error) throw new Error(`e66_point_review_failed:${result.error.message}`)
      if (typeof result.data !== 'boolean') throw new Error('e66_point_review_receipt_invalid')
      heldForRequestReview = result.data
      return heldForRequestReview
    },
    async readDurableE66SeriesBasis(series) {
      const reply = await rpc('gridex_read_e66_series_basis_v1', { ...claimedSource, p_series: series })
      if (reply.error) throw new Error(`e66_series_basis_failed:${reply.error.message}`)
      if (!Array.isArray(reply.data) || !reply.data.every(isSeriesBasis)) throw new Error('e66_series_basis_invalid')
      return reply.data
    },
    holdDurableE66BasisReview: holdBasisReview,
    async noteDurableE66RequestDeviation(reason) {
      const reply = await rpc('gridex_note_e66_request_deviation_v1', { ...claimedSource, p_reason: reason })
      if (reply.error) throw new Error(`e66_request_deviation_note_failed:${reply.error.message}`)
      if (reply.data !== sourceId) throw new Error('e66_request_deviation_note_invalid')
    },
    async holdDurableE66ServiceDecision() {
      const reply = await rpc('gridex_hold_e66_service_decision_v1', claimedSource)
      if (reply.error) throw new Error(`e66_service_decision_hold_failed:${reply.error.message}`)
      if (reply.data !== sourceId) throw new Error('e66_service_decision_receipt_invalid')
      heldForRequestReview = true
    },
    async holdDurableE66RequestReview(review) {
      const reply = await rpc('gridex_hold_e66_request_correlation_v1',{...claimedSource,p_review:review})
      if (reply.error) throw new Error(`e66_request_correlation_hold_failed:${reply.error.message}`)
      if (reply.data!==sourceId) throw new Error('e66_request_correlation_receipt_invalid')
      heldForRequestReview=true
    },
    async persistDurableE66RegistrationRejection(command) {
      if (command.p_actor_user_id !== scope.actorUserId || command.p_company_id !== scope.companyId ||
          command.p_environment !== scope.environment || command.p_source_message_id !== sourceId ||
          command.p_message_code !== 'E66' || command.p_transactions.length !== 1) {
        throw new Error('e66_registration_rejection_command_scope_invalid')
      }
      const [series] = command.p_transactions
      const { responseType, issueCodes: [issue] } = series
      // Only the general path carries the reply errors. The others have fixed codes.
      rejection = 'rejection' in series ? 'series' : responseType !== 'utilts_err' ? 'registration' : issue === 'UTILTS_E66_UNKNOWN_METERING_POINT' ? 'e10'
        : isUnassignedE66Issue(issue) ? 'unassigned' : 'e50'
      const reply = await rpc(`gridex_commit_e66_${rejection}_rejection_v1`,{
        ...claimedSource,p_transactions:command.p_transactions,
      })
      if (reply.error) {
        await holdChangedRejection(reply.error.message)
        throw new Error(`e66_registration_rejection_persist_failed:${reply.error.message}`)
      }
      rejectedRegistration = true
      return reply.data
    },
    async commitDurableE66Qualification(command) {
      if (command.p_actor_user_id !== scope.actorUserId || command.p_company_id !== scope.companyId ||
          command.p_environment !== scope.environment || command.p_source_message_id !== sourceId ||
          command.p_message_code !== 'E66' || command.p_transactions.length !== 1) {
        throw new Error('e66_qualification_command_scope_invalid')
      }
      const commitArgs = {
        ...nativeScope,
        p_source: sourceId,
        p_lease: leaseToken,
        p_transactions: command.p_transactions,
      }
      const commit = command.matchedRequestBasis
        ? await rpc('gridex_commit_e66_matched_qualification_v1', { ...commitArgs, p_reply: command.matchedRequestBasis })
        : await rpc('gridex_commit_e66_qualification_v1', commitArgs)
      if (commit.error) {
        await holdChangedRejection(commit.error.message)
        throw new Error(`e66_qualification_commit_failed:${commit.error.message}`)
      }
      if (!isRecord(commit.data) || commit.data.kind !== 'qualified' ||
          commit.data.transactionId !== command.p_transactions[0].transactionId ||
          typeof commit.data.seriesId !== 'string' || !uuid.test(commit.data.seriesId) ||
          typeof commit.data.contractHash !== 'string' || !sha256.test(commit.data.contractHash) ||
          typeof commit.data.replayed !== 'boolean') {
        throw new Error('e66_qualification_receipt_invalid')
      }
    },
  }).catch((cause: unknown) => {
    if (cause === SAME_MAIL_DEADLINE || cause === REJECTION_BASIS_CHANGED) return null
    throw cause
  })
  if (finishedRejection) return { state: 'registration_rejected', sourceId }
  if (applicationResult === null && heldForRequestReview) return { state: 'request_review', sourceId }
  if (applicationResult === null) return { state: 'progress', sourceId }
  if (separateReview) return separateReview
  if (peakReview) return { state: peakReview, sourceId }
  if (heldForIssuerReview) return { state: 'issuer_review', sourceId }
  if (heldForSg11FormatReview) return { state: 'sg11_format_review', sourceId }
  if (mixedResult) return { state: mixedResult, sourceId }
  if (technicalAckId) {
    if (!applicationResult.ackIds.includes(technicalAckId)) throw new Error('e66_technical_rejection_ack_receipt_invalid')
    if (!hasContrlTime()) return { state: 'progress', sourceId }
    const finished = await rpc('gridex_finish_e66_technical_rejection_v1', { ...claimedSource, p_ack: technicalAckId })
    if (finished.error) throw new Error(`e66_technical_rejection_finish_failed:${finished.error.message}`)
    if (finished.data !== technicalAckId) throw new Error('e66_technical_rejection_receipt_invalid')
    return { state: 'technical_rejected', sourceId }
  }
  if (contrlOnly) return { state: 'stopped', sourceId }
  if (claim.data.fileTooLarge === true) {
    if (!hasContrlTime()) return { state: 'progress', sourceId }
    // A confirmed hold is progress, so the next round can take another file.
    // A lost claim or a failed case write must still stop this scope.
    const held = await supabaseService.rpc('gridex_record_e66_failure_v1', {
      ...claimedSource, p_reason: 'e66_file_too_large_unsupported',
    })
    if (held.error) throw new Error(`e66_file_size_review_failed:${held.error.message}`)
    if (held.data !== true) throw new Error('e66_file_size_review_unconfirmed')
    return { state: 'file_size_review', sourceId }
  }
  if (pausedDelivery) return { state: 'progress', sourceId }
  if (heldForRequestReview) return { state: 'request_review', sourceId }
  if (rejectedRegistration) {
    const finished = await rpc(`gridex_finish_e66_${rejection}_rejection_v1`, claimedSource)
    if (finished.error) throw new Error(`e66_registration_rejection_ack_failed:${finished.error.message}`)
    if (typeof finished.data !== 'string' || !applicationResult.ackIds.includes(finished.data)) {
      throw new Error('e66_registration_rejection_ack_receipt_invalid')
    }
    return { state:'registration_rejected',sourceId }
  }
  if (applicationResult.durableQualificationCommitted !== true) throw new Error('e66_qualification_held')
  return { state: 'qualified', sourceId }
}
