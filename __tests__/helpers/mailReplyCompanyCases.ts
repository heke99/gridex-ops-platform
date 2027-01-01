// Varje bolag har ett eget läsbart mejl från nätägaren.
import type { Case } from './companyIsolationProbe'

const letters: Case['prepare'] = graph => (['A', 'B'] as const).map(side => `
  update public.manual_inbound_messages set subject='Provämne ${side}',resolution_status='matched' where id='${graph.value('manual_inbound_messages', side)}';
  update public.manual_inbound_attachment_decisions set superseded_at=now(),superseded_by=decided_by where manual_inbound_message_id='${graph.value('manual_inbound_messages', side)}'`).join(';')

export const mailReplyCompanyCases: Record<string, Case> = {
  gridex_queue_mail_reply_v1: { args: pick => ({ p_message: pick('manual_inbound_messages'), p_text: 'Tack', p_basis: 'utan förhandsvisning' }), prepare: letters },
  gridex_preview_mail_reply_v1: { args: pick => ({ p_message: pick('manual_inbound_messages'), p_text: 'Tack' }), prepare: letters },
  gridex_customer_mail_thread_v1: { args: pick => ({ p_customer: pick('customers') }), prepare: letters },
}
