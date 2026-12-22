import { createInboundMailTask } from '@/lib/inbound-mail/inboundTaskFactory'
import { supabaseService } from '@/lib/supabase/service'

// A Z04 the grid company sent has already started the supply period. A negative receipt
// that arrives later never moves the switch: a person has to contact the grid company.
export const SWITCH_STATUSES_AFTER_Z04: readonly string[] = ['accepted', 'completed']
export const SWITCH_STATUSES_AFTER_Z04_FILTER = '("accepted","completed")'

const EVENT_TYPE = 'negative_ack_after_z04'

export type SwitchHeldAfterZ04 = {
  id: string
  status: string
  customerId: string | null
  siteId: string | null
  meteringPointId: string | null
}

/** Returns the company's own switch when a Z04 has been carried out on it, otherwise null. */
export async function readSwitchHeldAfterZ04(companyId: string, switchRequestId: string): Promise<SwitchHeldAfterZ04 | null> {
  const { data, error } = await supabaseService.from('supplier_switch_requests')
    .select('id,status,customer_id,site_id,metering_point_id')
    .eq('company_id', companyId).eq('id', switchRequestId).maybeSingle()
  if (error) throw new Error('negative_ack_switch_state_required', { cause: error })
  const row = data as { id: string; status: string; customer_id?: string | null; site_id?: string | null; metering_point_id?: string | null } | null
  if (!row || !SWITCH_STATUSES_AFTER_Z04.includes(row.status)) return null
  return {
    id: row.id, status: row.status, customerId: row.customer_id ?? null,
    siteId: row.site_id ?? null, meteringPointId: row.metering_point_id ?? null,
  }
}

/** Opens one case for the handler and records one switch event per receipt. Changes no status. */
export async function recordNegativeAckAfterZ04(input: {
  companyId: string
  switchRequest: SwitchHeldAfterZ04
  ackMessageId: string
  ackFamily: 'CONTRL' | 'APERAK' | 'UTILTS_ERR'
  outboundRequestId?: string | null
  inboundEmailMessageId?: string | null
  actorUserId?: string | null
}): Promise<void> {
  const prior = await supabaseService.from('supplier_switch_events').select('id')
    .eq('company_id', input.companyId).eq('switch_request_id', input.switchRequest.id)
    .eq('event_type', EVENT_TYPE).eq('payload->>ackEdielMessageId', input.ackMessageId).limit(1).maybeSingle()
  if (prior.error) throw new Error('negative_ack_switch_event_required', { cause: prior.error })
  if (prior.data) return

  await createInboundMailTask({
    companyId: input.companyId,
    customerId: input.switchRequest.customerId,
    siteId: input.switchRequest.siteId,
    meteringPointId: input.switchRequest.meteringPointId,
    title: `Negativt ${input.ackFamily} kom efter Z04`,
    description: 'Nätföretaget har redan bekräftat leveransen med Z04. Bytet och leveransperioden är oförändrade. Kontakta nätföretaget och utred vad som gäller.',
    priority: 'urgent',
    taskType: input.ackFamily === 'CONTRL' ? 'ediel_negative_contrl' : 'ediel_negative_aperak',
    metadata: {
      // The same key as the ordinary negative receipt case, so a receipt never opens two.
      sourceId: `ediel-ack:${input.ackMessageId}`,
      inboundEdielMessageId: input.ackMessageId,
      inboundEmailMessageId: input.inboundEmailMessageId ?? null,
      switchRequestId: input.switchRequest.id,
      afterZ04: true,
    },
    actorUserId: input.actorUserId ?? null,
  })

  const event = await supabaseService.from('supplier_switch_events').insert({
    company_id: input.companyId,
    switch_request_id: input.switchRequest.id,
    event_type: EVENT_TYPE,
    event_status: 'warning',
    message: `Negativt ${input.ackFamily} kom efter Z04. Bytet och leveransperioden är oförändrade.`,
    payload: {
      ackEdielMessageId: input.ackMessageId,
      outboundRequestId: input.outboundRequestId ?? null,
      currentSwitchStatus: input.switchRequest.status,
    },
    created_by: input.actorUserId ?? null,
  })
  if (event.error) throw new Error('negative_ack_switch_event_required', { cause: event.error })
}
