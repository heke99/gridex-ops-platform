-- Del 43. Behåll val, sortering, tidsgränser och behörigheter i de befintliga frågorna.
-- Läs bara de frister som hör till respektive kö.
CREATE INDEX cron43_timer_due ON public.ediel_sla_timers (due_at)
 WHERE status IN ('open','warning','critical') AND company_id IS NOT NULL AND ediel_message_id IS NOT NULL;
CREATE INDEX cron43_timer_expired ON public.ediel_sla_timers (updated_at)
 WHERE status='expired' AND company_id IS NOT NULL AND ediel_message_id IS NOT NULL;
CREATE INDEX cron43_timer_pending ON public.ediel_sla_timers (updated_at)
 WHERE status IN ('resolved','cancelled') AND payload->>'expiryHistoryPending'='v1'
   AND company_id IS NOT NULL AND ediel_message_id IS NOT NULL;
CREATE INDEX cron43_timer_unbound ON public.ediel_sla_timers (status)
 WHERE status IN ('open','warning','critical') AND (company_id IS NULL OR ediel_message_id IS NULL);

-- Aktörsprovens aktiva meddelanden och öppna ärenden.
CREATE INDEX cron43_not_sent ON public.ediel_messages (company_id,id) INCLUDE (created_at)
 WHERE environment='production' AND direction='outbound' AND message_family='PRODAT'
   AND message_sent_at IS NULL AND status<>'cancelled';
CREATE INDEX cron43_outbox_watch ON public.ediel_outbox (status,updated_at) INCLUDE (company_id,ediel_message_id)
 WHERE status IN ('queued','prepared','sending','blocked','failed','blocked_tenant_state');
CREATE INDEX cron43_recent_answers ON public.ediel_messages (created_at,company_id,id)
 WHERE environment='production' AND direction='inbound' AND message_family='APERAK' AND raw_payload IS NOT NULL;
CREATE INDEX cron43_open_watch ON public.customer_operation_tasks (company_id,id)
 WHERE task_type='ediel_actor_test_watch' AND status NOT IN ('done','completed','cancelled');
CREATE INDEX cron43_withdrawal ON public.ediel_manual_review_items (updated_at,id)
 WHERE issue_type='ediel_withdrawal_watch' AND status IN ('open','in_review') AND company_id IS NOT NULL;

-- Öppna svar och larm.
CREATE INDEX cron43_open_answers ON public.customer_operation_tasks (task_type,company_id)
 WHERE task_type IN ('ediel_answer_review','ediel_response_risk','ediel_supply_reception','last_resort_notice')
   AND status IN ('open','in_progress','blocked','action_required');
CREATE INDEX cron43_z04 ON public.ediel_inbound_cases (company_id,ediel_message_id)
 WHERE status='pending_review' AND message_code='Z04';
CREATE INDEX cron43_ack_needed ON public.outbound_requests (sent_at) INCLUDE (id,company_id)
 WHERE status IN ('sent','prepared','queued') AND acknowledged_at IS NULL AND company_id IS NOT NULL;
