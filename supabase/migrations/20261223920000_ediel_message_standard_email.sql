-- Mejl utan läsbar EDIFACT (till exempel ett S/MIME-brev som inte går att dekryptera) sparas av
-- lib/inbound-mail/edielMailboxPoller som en felsökningsrad med message_standard 'email'. Raden
-- är också det som ger en handläggare en post i Osäkra matchningar. Värdelistan i
-- 20261222050000 saknade värdet, så raden avvisades och mejlet syntes bara i driftloggen.
--
-- Listan utökas med 'email'. Inget värde tas bort. Alla läsare som behandlar affärsmeddelanden
-- kräver 'edifact' eller 'ai_list', så raden kan aldrig behandlas som ett sådant.
SET lock_timeout = '5s';

DO $$
DECLARE
  v_definition text := (SELECT pg_get_constraintdef(oid) FROM pg_constraint
    WHERE conrelid = 'public.ediel_messages'::regclass AND conname = 'ediel_messages_message_standard_chk');
BEGIN
  IF v_definition = 'CHECK ((message_standard = ANY (ARRAY[''edifact''::text, ''xml''::text, ''ai_list''::text, ''email''::text])))' THEN
    RETURN;
  END IF;
  IF v_definition IS DISTINCT FROM 'CHECK ((message_standard = ANY (ARRAY[''edifact''::text, ''xml''::text, ''ai_list''::text])))' THEN
    RAISE EXCEPTION 'ediel_message_standard_unexpected_definition: %', coalesce(v_definition, 'saknas');
  END IF;
  ALTER TABLE public.ediel_messages DROP CONSTRAINT ediel_messages_message_standard_chk,
    ADD CONSTRAINT ediel_messages_message_standard_chk
    CHECK (message_standard = ANY (ARRAY['edifact'::text, 'xml'::text, 'ai_list'::text, 'email'::text]));
END;
$$;

RESET lock_timeout;
