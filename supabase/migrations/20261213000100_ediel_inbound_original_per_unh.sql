-- Rättningsplanen steg 8 del 2: ett original per UNH. S1 lagrar varje UNH–UNT i
-- en mottagen överföring som ett eget original, så två inkommande original kan
-- dela UNB/0020 och skiljas åt av UNH/0062 (transaction_reference). Det nya
-- indexet är strikt finare än det gamla: befintliga rader uppfyller det.
-- Stöd i ADR: inget; fältet transaction_reference finns redan på ediel_messages.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
CREATE UNIQUE INDEX IF NOT EXISTS ux_ediel_inbound_interchange_message
 ON public.ediel_messages(company_id, direction, sender_ediel_id, receiver_ediel_id, interchange_reference, COALESCE(transaction_reference, ''))
 WHERE direction = 'inbound' AND interchange_reference IS NOT NULL;
DROP INDEX IF EXISTS public.ux_ediel_inbound_interchange;
DROP INDEX IF EXISTS public.ux_ediel_batch7a_inbound_interchange;
COMMIT;
