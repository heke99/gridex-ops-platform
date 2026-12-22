import type { CustomerCardSnapshot } from '@/lib/customers/customerCardSnapshot'
import type { CustomerCardWorkflow } from '@/lib/customer-operations/customerCardWorkflow'
import type { EdielDispatchStateResult } from '@/lib/ediel/intent/dispatchState'

import { resolveContractStartDate, type ContractDateFields } from '@/lib/customer-contracts/operationalDates'

export type CustomerDeliveryStart = {
  /** An active contract has a recorded actual start on or before today. */
  active: boolean
  /** The recorded start, or the confirmed start that has not been reached or recorded yet. */
  date: string | null
}

/**
 * N27: the delivery is active from the recorded actual start of an active contract. A completed
 * switch is not proof: it can be completed before the start, or be about another contract.
 */
export function customerDeliveryStart(
  contracts: ReadonlyArray<ContractDateFields & { status?: string | null }>,
  today: string,
): CustomerDeliveryStart {
  const active = contracts.filter((contract) => contract.status === 'active')
  const actual = active
    .map((contract) => resolveContractStartDate(contract, 'delivered'))
    .filter((date): date is string => date !== null)
    .sort()
  if (actual[0] && actual[0] <= today) return { active: true, date: actual[0] }
  const confirmed = [...active, ...contracts.filter((contract) => contract.status === 'signed')]
    .map((contract) => resolveContractStartDate(contract, 'confirmed'))
    .filter((date): date is string => date !== null)
    .sort()
  return { active: false, date: confirmed[0] ?? null }
}

/** H41: whether the customer has a contract that is signed or in force. */
export function hasSignedCustomerContract(contracts: ReadonlyArray<{ status?: string | null; signed_at?: string | null }>): boolean {
  return contracts.some((contract) => contract.status === 'signed' || contract.status === 'active' || Boolean(contract.signed_at))
}

const longDate = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

function dateLabel(date: string): string {
  return longDate.format(new Date(`${date}T00:00:00Z`))
}

export type TenantCustomerTab =
  | 'overview'
  | 'legal-readiness'
  | 'sites'
  | 'switch-operations'
  | 'billing-metering'
  | 'notes'

export type TenantCustomerProcessStatus = 'done' | 'current' | 'waiting' | 'blocked'

export type TenantCustomerCardView = {
  processSteps: Array<{
    id: string
    label: string
    status: TenantCustomerProcessStatus
    explanation: string
  }>
  primaryAction: {
    id: string
    label: string
    kind?: 'customer_data' | 'supplier_switch'
    enabled: boolean
    reason?: string | null
  } | null
  statusCards: Array<{
    label: string
    value: string
    description: string
    targetTab?: TenantCustomerTab
  }>
  blockers: string[]
}

function stepStatus(isDone: boolean, isCurrent: boolean, isBlocked = false): TenantCustomerProcessStatus {
  if (isBlocked) return 'blocked'
  if (isDone) return 'done'
  if (isCurrent) return 'current'
  return 'waiting'
}

export function buildTenantCustomerCardView(params: {
  snapshot: CustomerCardSnapshot
  workflow: CustomerCardWorkflow
  dispatchState?: EdielDispatchStateResult | null
  switchCompleted?: boolean
  switchInProgress?: boolean
  deliveryActive?: boolean
  /** Whether at least one contract is signed; leave out when it is not known. */
  contractSigned?: boolean
  /** Calendar day (YYYY-MM-DD) of the recorded or confirmed delivery start. */
  deliveryStartDate?: string | null
  today?: string
  billingReady?: boolean
  billingInProgress?: boolean
}): TenantCustomerCardView {
  const { snapshot, workflow } = params
  const isBlocked = workflow.primaryAction === 'review_blocker'
  // A facility lookup is only "sent / waiting for grid owner" when a real
  // outbox/message dispatch exists. ready_to_send / queued is pre-send.
  const dispatchSent =
    (params.dispatchState ? params.dispatchState.state === 'sent' : false) ||
    workflow.primaryAction === 'wait_for_grid_owner'
  const facilityInProgress = [
    'request_data',
    'continue_data_request',
    'approve_and_send',
    'dispatch_in_progress',
    'wait_for_grid_owner',
  ].includes(workflow.primaryAction)

  // H41: a draft or an unsigned contract is not a finished one.
  const contractDone = snapshot.hasContract && params.contractSigned !== false
  const legalDone = snapshot.hasAuthorization && contractDone
  const facilityDone = snapshot.hasFacilityId && snapshot.hasMeteringPoint && snapshot.hasGridOwner
  const switchCompleted = params.switchCompleted === true
  const switchInProgress = params.switchInProgress === true
  const deliveryActive = params.deliveryActive === true
  const deliveryStartDate = params.deliveryStartDate ?? null
  const startIsAhead = Boolean(!deliveryActive && deliveryStartDate && params.today && deliveryStartDate > params.today)
  const billingReady = params.billingReady === true
  const billingInProgress = params.billingInProgress === true

  return {
    processSteps: [
      {
        id: 'customer',
        label: 'Kund mottagen',
        status: 'done',
        explanation: 'Ansökan är mottagen och kunden är skapad.',
      },
      {
        id: 'legal',
        label: 'Avtal och fullmakt',
        status: stepStatus(legalDone, workflow.primaryAction === 'request_data'),
        explanation: legalDone
          ? 'Avtal och fullmakt är klara.'
          : 'Avtal och signerad fullmakt behöver vara klara innan nästa steg.',
      },
      {
        id: 'facility',
        label: 'Uppgifter från nätägare',
        status: stepStatus(facilityDone, facilityInProgress, isBlocked),
        explanation: facilityDone
          ? 'Anläggningsuppgifter finns.'
          : isBlocked
            ? workflow.blockerAdminMessage ?? 'Uppgifterna kan inte hämtas just nu. Se nästa steg.'
            : dispatchSent
              ? 'Vi väntar på svar från nätägaren.'
              : facilityInProgress
                ? 'Uppgifter begärs från nätägaren.'
                : 'Anläggningsuppgifter saknas ännu.',
      },
      {
        id: 'switch',
        label: 'Leverantörsbyte',
        status: switchCompleted
          ? 'done'
          : switchInProgress
            ? 'current'
            : stepStatus(false, workflow.primaryAction === 'create_supplier_switch'),
        explanation: switchCompleted
          ? 'Leverantörsbytet är bekräftat.'
          : switchInProgress
            ? 'Leverantörsbytet pågår.'
            : !facilityDone
              ? 'Leverantörsbyte kan inte starta förrän anläggningsuppgifter finns.'
              : workflow.primaryAction === 'create_supplier_switch'
                ? 'Allt underlag är klart. Leverantörsbytet kan startas.'
                : 'Startar när nödvändiga kund- och anläggningsuppgifter är klara.',
      },
      {
        id: 'delivery',
        label: 'Leverans',
        status: deliveryActive ? 'done' : switchCompleted || startIsAhead ? 'current' : 'waiting',
        explanation: deliveryActive
          ? deliveryStartDate ? `Elleveransen är aktiv sedan ${dateLabel(deliveryStartDate)}.` : 'Elleveransen är aktiv.'
          : startIsAhead && deliveryStartDate
            ? `Elleveransen startar ${dateLabel(deliveryStartDate)}.`
            : switchCompleted
              ? 'Leveransstart inväntas eller behöver bekräftas.'
            : 'Startar när leverantörsbytet är bekräftat.',
      },
      {
        id: 'billing',
        label: 'Fakturering',
        status: billingReady ? 'done' : billingInProgress ? 'current' : 'waiting',
        explanation: billingReady
          ? 'Fakturaunderlag finns och kan hanteras.'
          : billingInProgress
            ? 'Mätvärden eller fakturaunderlag behandlas.'
            : 'Startar när leverans och mätvärden är klara.',
      },
    ],
    primaryAction:
      workflow.primaryAction === 'create_supplier_switch'
        ? {
            id: 'start_supplier_switch',
            label: 'Starta leverantörsbyte',
            kind: 'supplier_switch',
            enabled: true,
          }
        : ['request_data', 'continue_data_request', 'approve_and_send'].includes(workflow.primaryAction)
          ? {
              id: 'request_grid_owner_information',
              label: 'Hämta uppgifter från nätägare',
              kind: 'customer_data',
              enabled: true,
            }
          : workflow.primaryAction === 'dispatch_in_progress'
            ? {
                id: 'dispatch_in_progress',
                label: 'Köad för Ediel-sändning',
                enabled: false,
                reason: workflow.nextRequiredAction,
              }
            : workflow.primaryAction === 'wait_for_grid_owner'
              ? {
                  id: 'wait_for_grid_owner',
                  label: 'Väntar på svar från nätägare',
                  enabled: false,
                  reason: workflow.nextRequiredAction,
                }
              : null,
    statusCards: [
      {
        label: 'Avtal',
        value: contractDone ? 'Klart' : snapshot.hasContract ? 'Inte signerat' : 'Saknas',
        description: contractDone ? 'Avtal finns på kunden.' : snapshot.hasContract ? 'Avtalet behöver signeras innan nästa steg.' : 'Avtal behöver finnas innan nästa steg.',
        targetTab: 'legal-readiness',
      },
      {
        label: 'Anläggning',
        value: snapshot.hasMeteringPoint
          ? 'Klar'
          : dispatchSent
            ? 'Väntar på nätägare'
            : facilityInProgress
              ? 'Hämtas'
              : 'Saknas',
        description: snapshot.hasMeteringPoint ? 'Anläggningsuppgifter finns.' : 'Systemet hämtar uppgifter från nätägaren när route och fullmakt är klara.',
        targetTab: 'sites',
      },
      {
        label: 'Leverantörsbyte',
        value: workflow.primaryAction === 'create_supplier_switch' ? 'Redo' : 'Inte startat',
        description: 'Startas när kundens uppgifter är klara.',
        targetTab: 'switch-operations',
      },
      {
        label: 'Fakturering',
        value: 'Automatisk',
        description: 'Startar när leverans och mätvärden är klara.',
        targetTab: 'billing-metering',
      },
    ],
    blockers: snapshot.switchBlockerLabels,
  }
}
