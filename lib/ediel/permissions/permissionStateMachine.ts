import { evaluateRule, type RegelResultat } from '@/lib/ediel/rules/registry'
export type EnergyServicePermissionState =
  | 'draft'
  | 'z13_prepared'
  | 'z13_sent'
  | 'contrl_positive'
  | 'aperak_positive'
  | 'awaiting_customer_approval_21d'
  | 'active_after_z14v_or_z14vh'
  | 'receiving_utilts_e66'
  | 'termination_requested_after_z18'
  | 'terminated_after_z15'
  | 'contrl_negative'
  | 'failed_syntax'
  | 'aperak_negative'
  | 'rejected_by_grid_owner'
  | 'z14n_a13_withdrawn'
  | 'denied_withdrawn'
  | 'z14n_a76_timeout'
  | 'denied_timeout'
  | 'z15_b79_customer_revocation'
  | 'terminated_by_customer'
  | 'z15_e37_no_grid_contract'
  | 'terminated_due_to_moveout'
  | 'z18_sent'
  | 'z15_b80_termination'
  | 'terminated_confirmed'

const ACTIVE_STATE: EnergyServicePermissionState = 'active_after_z14v_or_z14vh'
const BUSINESS_RESPONSES: EnergyServicePermissionState[] = [ACTIVE_STATE, 'z14n_a13_withdrawn', 'z14n_a76_timeout']

const TRANSITIONS: Record<EnergyServicePermissionState, EnergyServicePermissionState[]> = {
  draft: ['z13_prepared'],
  z13_prepared: ['z13_sent'],
  // HB chapter 11: technical/application receipts and the customer decision
  // are separate observations. A valid business response does not await ACKs.
  z13_sent: ['contrl_positive', 'contrl_negative', 'aperak_positive', 'aperak_negative', ...BUSINESS_RESPONSES],
  contrl_positive: ['aperak_positive', 'aperak_negative', ...BUSINESS_RESPONSES],
  aperak_positive: ['awaiting_customer_approval_21d', ...BUSINESS_RESPONSES],
  awaiting_customer_approval_21d: BUSINESS_RESPONSES,
  active_after_z14v_or_z14vh: ['receiving_utilts_e66', 'terminated_after_z15', 'z15_b79_customer_revocation', 'z15_e37_no_grid_contract', 'z18_sent'],
  receiving_utilts_e66: ['terminated_after_z15', 'z18_sent', 'z15_b79_customer_revocation', 'z15_e37_no_grid_contract', ACTIVE_STATE],
  termination_requested_after_z18: ['terminated_after_z15', 'z15_b80_termination', ACTIVE_STATE],
  z18_sent: ['termination_requested_after_z18', 'z15_b80_termination', ACTIVE_STATE],
  z15_b80_termination: ['terminated_confirmed', ACTIVE_STATE],
  terminated_after_z15: ['terminated_confirmed', ACTIVE_STATE],
  contrl_negative: ['failed_syntax'],
  aperak_negative: ['rejected_by_grid_owner'],
  z14n_a13_withdrawn: ['denied_withdrawn'],
  z14n_a76_timeout: ['denied_timeout'],
  z15_b79_customer_revocation: ['terminated_by_customer', ACTIVE_STATE],
  z15_e37_no_grid_contract: ['terminated_due_to_moveout', ACTIVE_STATE],
  failed_syntax: [],
  rejected_by_grid_owner: [],
  denied_withdrawn: [],
  denied_timeout: [],
  terminated_by_customer: [ACTIVE_STATE],
  terminated_due_to_moveout: [ACTIVE_STATE],
  terminated_confirmed: [ACTIVE_STATE],
}

export function canTransitionPermissionState(from: EnergyServicePermissionState, to: EnergyServicePermissionState): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false
}

export function transitionPermissionState(from: EnergyServicePermissionState, to: EnergyServicePermissionState): EnergyServicePermissionState {
  if (from === to) return from
  if (!canTransitionPermissionState(from, to)) {
    throw new Error(`Otillåten permission state transition ${from} -> ${to}.`)
  }
  return to
}

/**
 * G2-D-KUNDINFO-MINASIDOR: efter positiv APERAK på egen Z13 informerar den berättigade parten
 * elanvändaren om att signera hos nätföretaget (Mina sidor; EMH 26B s. 202, KRAV-8248C6D).
 * Informationen kan skötas utanför Ediel; regeln Z13-KUNDINFO-MINASIDOR har läget manuell.
 */
export function kundinfoEfterZ13(from: EnergyServicePermissionState, to: EnergyServicePermissionState, at: string): { atgard: 'informera_kund_signera_mina_sidor'; regel: RegelResultat } | null {
  if (to !== 'aperak_positive' || !canTransitionPermissionState(from, to)) return null
  return { atgard: 'informera_kund_signera_mina_sidor', regel: evaluateRule('Z13-KUNDINFO-MINASIDOR', { finns: false }, at) }
}
