// lib/ediel/operationalBridge.ts

import { holdE66WithSeveralSeries } from '@/lib/inbound-mail/e66Steps'
import { getEdielMessageById, createEdielMessageEvent } from '@/lib/ediel/db'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { processInboundAckMessage } from '@/lib/ediel/flows/inboundAckProcessing'
import { processInboundUtiltsMessage } from '@/lib/ediel/flows/utiltsDataRequest'
import { recordInboundBusinessDecision } from '@/lib/ediel/inboundBusinessDecision'
import { passUtiltsFinalDecision } from '@/lib/ediel/flows/utiltsFinalDecisionResult'
import { isReceivedProductReason, receivedProductText } from '@/lib/ediel/utilts/receivedProductReview'

type SimpleSwitchLike = {
  id: string
  status: string
}

type SimpleDataRequestLike = {
  id: string
  status: string
  request_scope: string
}

type SimpleOutboundLike = {
  id: string
  request_type: string
  source_type: string | null
  source_id: string | null
  status: string
}

export type EdielOperationalProcessKind =
  | 'inbound_ack'
  | 'inbound_prodat'
  | 'inbound_utilts'
  | 'unsupported'

export type EdielOperationalProcessResult = {
  messageId: string
  kind: EdielOperationalProcessKind
  processed: boolean
  summary: string
}

export type EdielOperationalBridgeSummary = {
  switchRequestsTotal: number
  switchRequestsOpen: number
  switchRequestsAccepted: number
  switchRequestsCompleted: number
  prodatZ03Outbound: number
  prodatZ04Inbound: number
  prodatZ05Inbound: number
  utiltsInboundMetering: number
  ackInbound: number
  dataRequestsTotal: number
  dataRequestsOpen: number
  dataRequestsReceived: number
  outboundTotal: number
  outboundAcknowledged: number
  candidateInboundToProcess: number
  fileBasedMode: true
  smtpEcpEnabled: false
}

const ACK_FAMILIES = ['CONTRL', 'APERAK', 'UTILTS_ERR'] as const

function isAckFamily(value: string): value is (typeof ACK_FAMILIES)[number] {
  return (ACK_FAMILIES as readonly string[]).includes(value)
}

function isOpenSwitchStatus(status: string): boolean {
  return !['completed', 'failed', 'rejected', 'cancelled'].includes(status)
}

function isOpenDataRequestStatus(status: string): boolean {
  return !['received', 'failed', 'cancelled'].includes(status)
}

function isCandidateInboundToProcess(row: EdielMessageRow): boolean {
  if (row.direction !== 'inbound') return false
  if (!['received', 'parsed', 'validated'].includes(row.status)) return false
  if (row.message_family === 'PRODAT') return ['Z04', 'Z05', 'Z06', 'Z10'].includes(String(row.message_code))
  if (row.message_family === 'UTILTS') return ['E66', 'E30', 'S02', 'S03', 'E31'].includes(String(row.message_code))
  return isAckFamily(row.message_family)
}

export function getEdielOperationalBridgeSummary(params: {
  messages: EdielMessageRow[]
  switchRequests: SimpleSwitchLike[]
  dataRequests: SimpleDataRequestLike[]
  outboundRequests: SimpleOutboundLike[]
}): EdielOperationalBridgeSummary {
  return {
    switchRequestsTotal: params.switchRequests.length,
    switchRequestsOpen: params.switchRequests.filter((row) => isOpenSwitchStatus(row.status)).length,
    switchRequestsAccepted: params.switchRequests.filter((row) => row.status === 'accepted').length,
    switchRequestsCompleted: params.switchRequests.filter((row) => row.status === 'completed').length,
    prodatZ03Outbound: params.messages.filter(
      (row) => row.direction === 'outbound' && row.message_family === 'PRODAT' && row.message_code === 'Z03'
    ).length,
    prodatZ04Inbound: params.messages.filter(
      (row) => row.direction === 'inbound' && row.message_family === 'PRODAT' && row.message_code === 'Z04'
    ).length,
    prodatZ05Inbound: params.messages.filter(
      (row) => row.direction === 'inbound' && row.message_family === 'PRODAT' && row.message_code === 'Z05'
    ).length,
    utiltsInboundMetering: params.messages.filter(
      (row) => row.direction === 'inbound' && row.message_family === 'UTILTS' && ['E66', 'E30'].includes(String(row.message_code))
    ).length,
    ackInbound: params.messages.filter(
      (row) => row.direction === 'inbound' && isAckFamily(row.message_family)
    ).length,
    dataRequestsTotal: params.dataRequests.length,
    dataRequestsOpen: params.dataRequests.filter((row) => isOpenDataRequestStatus(row.status)).length,
    dataRequestsReceived: params.dataRequests.filter((row) => row.status === 'received').length,
    outboundTotal: params.outboundRequests.length,
    outboundAcknowledged: params.outboundRequests.filter((row) => row.status === 'acknowledged').length,
    candidateInboundToProcess: params.messages.filter(isCandidateInboundToProcess).length,
    fileBasedMode: true,
    smtpEcpEnabled: false,
  }
}

export async function processEdielOperationalMessage(params: {
  actorUserId: string
  edielMessageId: string
  testCaseCode?: string | null
}): Promise<EdielOperationalProcessResult> {
  const message = await getEdielMessageById(params.edielMessageId)
  if (!message) throw new Error('Ediel-meddelandet hittades inte')

  const settlement = message.message_family === 'UTILTS' &&
    ['E31', 'S01', 'S03', 'S04', 'S05', 'S08'].includes(message.message_code ?? '')
  // Wait for the dated S02 review before a point match can mark the request ready.
  const forecast = message.message_family === 'UTILTS' && message.message_code === 'S02'
  const energy = message.message_family === 'UTILTS' && message.message_code === 'E66'
  // An aggregate receipt held for review cannot be marked ready to answer
  // merely because an external reference resembles an individual point.
  const recordDecision = async () => {
    await recordInboundBusinessDecision(message).catch(async (error) => {
      await createEdielMessageEvent({
        actorUserId: params.actorUserId,
        edielMessageId: message.id,
        eventType: 'manual_note',
        eventStatus: 'warning',
        message: 'Inbound business decision kunde inte loggas.',
        payload: { error: error instanceof Error ? error.message : String(error) },
      }).catch(() => null)
    })
  }

  // An area series and a technical receipt have no individual point to match.
  if (message.direction === 'inbound' && message.message_family !== 'CONTRL' && !settlement && !forecast && !energy) await recordDecision()

  if (message.direction !== 'inbound') {
    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: message.id,
      eventType: 'manual_note',
      eventStatus: 'warning',
      message: 'Batch 6 hoppade över meddelandet eftersom bara inbound-meddelanden processas in i verksamhetsflöden.',
      payload: { batch: '6', direction: message.direction },
    })

    return {
      messageId: message.id,
      kind: 'unsupported',
      processed: false,
      summary: 'Endast inbound-meddelanden processas av verksamhetskopplingen.',
    }
  }

  if (isAckFamily(message.message_family)) {
    await processInboundAckMessage({ actorUserId: params.actorUserId, message })
    return {
      messageId: message.id,
      kind: 'inbound_ack',
      processed: true,
      summary: 'Inbound ACK kopplades mot källa och uppdaterade outbound/switch/data request där matchning fanns.',
    }
  }

  if (message.message_family === 'PRODAT') {
    await processInboundEdielMessage({ actorUserId: params.actorUserId, edielMessageId: message.id })
    return {
      messageId: message.id,
      kind: 'inbound_prodat',
      processed: true,
      summary: 'Inbound PRODAT processades mot supplier switch/masterdata-flödet.',
    }
  }

  if (message.message_family === 'UTILTS') {
    if (await holdE66WithSeveralSeries(message, params.actorUserId)) {
      return { messageId: message.id, kind: 'inbound_utilts' as const, processed: false,
        summary: 'E66 med flera serier behandlas bara serie för serie. Se filens ärende.' }
    }
    const utilts = await processInboundUtiltsMessage({
      actorUserId: params.actorUserId,
      edielMessageId: message.id,
      testCaseCode: params.testCaseCode ?? null,
    })
    if (forecast && utilts.internalReviewRequired) {
      return passUtiltsFinalDecision(utilts, {
        messageId: message.id, kind: 'inbound_utilts' as const, processed: false,
        summary: utilts.manualReviewReason === 'S02_SWITCH_DATE'
          ? 'Mätvärdesansvarig behöver granska bytesdatum omgående. Ursprunglig tidsfrist gäller.'
          : 'S02 väntar på manuell granskning av strukturunderlaget.',
      })
    }
    if ((settlement || isReceivedProductReason(utilts.manualReviewReason)) && utilts.internalReviewRequired) {
      return passUtiltsFinalDecision(utilts, {
        messageId: message.id, kind: 'inbound_utilts' as const, processed: false,
        summary: utilts.manualReviewReason === 'E31_BPI' ? 'Kontrollera processkoden i fält 311 och bevaka kvittensfristen.'
          : utilts.manualReviewReason === 'E16' ? 'Kontrollera mottagarrollen för E31-T och bevaka kvittensfristen.'
          : utilts.manualReviewReason === 'E33' ? 'Egen mottagning som balansansvarig är spärrad. Bevaka kvittensfristen.'
          : isReceivedProductReason(utilts.manualReviewReason)
          ? receivedProductText[utilts.manualReviewReason]
          : `${message.message_code} väntar på manuell granskning.`,
      })
    }
    if (energy && utilts.internalReviewRequired && utilts.separatePeakReview) {
      // AV10. A later run of the same source keeps the operator's saved answer.
      const saved = message.company_id
        ? await import('@/lib/ediel/utilts/e66PeakReview').then(({ savedE66PeakDecision }) => savedE66PeakDecision(
          { companyId: message.company_id!, environment: message.environment, actorUserId: params.actorUserId }, message.id)).catch(() => null)
        : null
      return passUtiltsFinalDecision(utilts, {
        messageId: message.id, kind: 'inbound_utilts' as const, processed: saved !== null,
        summary: saved === 'approved' ? 'Maxeffekten är godkänd enligt tilläggsavtalet.'
          : saved === 'rejected' ? 'Maxeffekten är avslagen och hålls utanför användning. Energin och kvittensen ändras inte.'
          : 'Kontrollera tilläggsavtalet för separat maxeffekt innan uppgiften används.',
      })
    }
    if (forecast || (energy && !utilts.internalReviewRequired)) await recordDecision()
    // Steg 8 (PR-F): the operator caller reads this invocation's final decision.
    return passUtiltsFinalDecision(utilts, {
      messageId: message.id,
      kind: 'inbound_utilts' as const,
      processed: true,
      summary: 'Inbound UTILTS processades mot mätvärden/billing-underlay-flödet.',
    })
  }

  await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: message.id,
    eventType: 'manual_note',
    eventStatus: 'warning',
    message: 'Batch 6 saknar verksamhetskoppling för denna meddelandefamilj i aktiv release.',
    payload: {
      batch: '6',
      messageFamily: message.message_family,
      messageCode: message.message_code,
    },
  })

  return {
    messageId: message.id,
    kind: 'unsupported',
    processed: false,
    summary: 'Meddelandefamiljen saknar verksamhetskoppling i aktiv release.',
  }
}
