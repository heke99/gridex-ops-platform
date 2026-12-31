// Varje bolag har en öppen svarsuppgift i drift för sitt eget meddelande.
import type { Case } from './companyIsolationProbe'

export const answerAlarmCompanyCases: Record<string, Case> = {
  // Den genererade provraden behöver listor och ett giltigt tidsintervall för att kunna läsas av larmkön.
  gridex_ops_alarm_mail_queue_v1: { prepare: () => `update gridex_certificate_trust.authority_versions set
    anchors='[{}]',crls='[{}]',intermediates='[]',recipient_fingerprints='["prov"]',
    original_sha256=repeat('0',64),environment='test',valid_to=valid_from+interval '1 day'
    where jsonb_typeof(crls)<>'array'` },
  gridex_save_answer_alarm_recipient_v1: { args: pick => ({ p_user: pick('company_memberships', 'user_id') }) },
  gridex_answer_alarm_task_status_v1: {
    args: pick => ({ p_task_ids: [pick('customer_operation_tasks')] }),
    prepare: graph => (['A', 'B'] as const).map(side => `
      update public.ediel_messages set direction='inbound',environment='production',message_received_at=now() where id='${graph.value('ediel_messages', side)}';
      update public.customer_operation_tasks set task_type='ediel_answer_review',status='open',due_at=now()+interval '29 minutes',
        metadata='{"edielMessageId":"${graph.value('ediel_messages', side)}"}' where id='${graph.value('customer_operation_tasks', side)}'`).join(';'),
  },
}
