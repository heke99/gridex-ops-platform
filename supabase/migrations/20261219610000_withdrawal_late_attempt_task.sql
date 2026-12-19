-- Rad 3v (samlad åtgärdsplan 2026-12-19, avsnitt 13): ett sent ångerförsök i
-- kundportalen nekas. Personalen ska alltid se försöket, även när kunden saknar
-- e-post och inget mejl kunde skickas. lib/email/withdrawalLateNotice.ts skapar
-- därför en uppgift i avtalets bolag (task_type customer_withdrawal_late_attempt),
-- en per avtal och försöksdag (svensk dag).
--
-- Det här indexet gör "en per avtal och dag" säkert när två tryck sker samtidigt:
-- det andra trycket får 23505 och använder det första trycket som svar.
-- Uppgiftstypen finns inte i någon spärrlista (lib/operations/switchLifecycleBlocks.ts),
-- så den stoppar inga byten eller starter. Bolagstillhörigheten skyddas redan av
-- customer_operation_tasks_customer_company_fk (kunden måste tillhöra samma bolag).
begin;
set local lock_timeout = '3s';

create unique index if not exists customer_operation_tasks_withdrawal_late_attempt_uidx
  on public.customer_operation_tasks (company_id, (metadata ->> 'contractId'), (metadata ->> 'attemptDay'))
  where task_type = 'customer_withdrawal_late_attempt';

commit;
