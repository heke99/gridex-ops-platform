// Varje bolag har en öppen svarsuppgift i drift för sitt eget meddelande.
import type { Case } from './companyIsolationProbe'

export const answerAlarmCompanyCases: Record<string, Case> = {
  gridex_answer_alarm_task_status_v1: {
    args: pick => ({ p_task_ids: [pick('customer_operation_tasks')] }),
    prepare: graph => (['A', 'B'] as const).map(side => `
      update public.ediel_messages set direction='inbound',environment='production',message_received_at=now() where id='${graph.value('ediel_messages', side)}';
      update public.customer_operation_tasks set task_type='ediel_answer_review',status='open',due_at=now()+interval '29 minutes',
        metadata='{"edielMessageId":"${graph.value('ediel_messages', side)}"}' where id='${graph.value('customer_operation_tasks', side)}'`).join(';'),
  },
}
