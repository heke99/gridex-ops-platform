-- Importjobbet letar varje gång efter en pågående körning. Frågan läste och sorterade hela historiken.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE INDEX platform_data_import_runs_running_idx
  ON public.platform_data_import_runs(source,import_type,started_at) WHERE status='running';
COMMIT;
