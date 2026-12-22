-- 20261223900100 tillåter uppgifter utan kund i fyra namngivna lägen. Spärren för overifierad avsändare
-- (lib/email/verifiedSenderHold.ts) har två till som sant saknar kund: bolagets egen uppgift om att verifiera domänen,
-- och uppgiften om ett stoppat juridiskt mejl vars mottagare ännu inte är kopplad till en kund.
-- Villkoret utökas ur sin nuvarande lydelse, så inget av de fyra lägena ändras.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $states$
DECLARE
  v_now text;
BEGIN
  SELECT pg_get_expr(c.conbin, c.conrelid) INTO STRICT v_now FROM pg_constraint c
   WHERE c.conrelid = 'public.customer_operation_tasks'::regclass AND c.conname = 'customer_operation_tasks_customer_id_state_check';
  ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check;
  EXECUTE format($sql$ALTER TABLE public.customer_operation_tasks ADD CONSTRAINT customer_operation_tasks_customer_id_state_check CHECK (%s
    OR (company_id IS NOT NULL AND (metadata ->> 'source') IS NOT DISTINCT FROM 'verified_sender_hold'
      AND (task_type = 'email_verified_sender_required'
        OR (task_type = 'email_held_legal_post_required' AND (metadata ->> 'heldMailKey') IS NOT NULL))))$sql$, v_now);
END
$states$;
COMMIT;
