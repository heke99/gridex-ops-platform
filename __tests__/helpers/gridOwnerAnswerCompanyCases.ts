// Varje bolag har en öppen svarsuppgift för sitt eget mottagna meddelande.
import type { Case } from './companyIsolationProbe'

const answer: Case = {
  args: pick => ({ p_task: pick('customer_operation_tasks') }),
  prepare: graph => (['A', 'B'] as const).map(side => `
    update public.ediel_messages set direction='inbound',message_family='PRODAT',message_standard='edifact',message_code='Z04',sender_ediel_id='12345' where id='${graph.value('ediel_messages', side)}';
    update public.customer_operation_tasks set task_type='ediel_answer_review',status='open',
      metadata='{"edielMessageId":"${graph.value('ediel_messages', side)}"}' where id='${graph.value('customer_operation_tasks', side)}'`).join(';'),
}
export const gridOwnerAnswerCompanyCases: Record<string, Case> = {
  gridex_ediel_answer_view_v1: answer,
  gridex_check_ediel_answer_v1: answer,
  gridex_choose_ediel_answer_v1: { ...answer, args: (pick, graph) => ({ ...answer.args!(pick, graph), p_choices: [] }) },
  gridex_ediel_answered_elsewhere_v1: { ...answer, args: (pick, graph) => ({ ...answer.args!(pick, graph), p_note: 'Ringde nätägaren.' }) },
}
