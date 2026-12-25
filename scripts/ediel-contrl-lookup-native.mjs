// r4456: NY.54, SC-014. Run with PGHOST=/path/to/unix/socket PGDATABASE=...test...
// on a disposable empty collection 12 database. No server, worker or provider runs.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const { PGHOST: host = '', PGPORT: port = '5432', PGUSER: user = 'postgres', PGDATABASE: database = '' } = process.env
if (!/^\/[\w./-]+$/.test(host) || !/^\d+$/.test(port) || !/^\w+$/.test(database)
    || !(database.includes('test') || database === 'c218perf')) throw Error('Disposable Unix-socket test database required')
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const fixture = read('./sql/ediel-contrl-lookup-fixture.sql')
const migration = read('../supabase/migrations/20270120628001_contrl_source_lookup.sql')
  .replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '')
if (/^(?:BEGIN|END|COMMIT);/m.test(migration)) throw Error('Unexpected transaction boundary')

// Measure exactly the same committed catalog and synthetic rows on either side
// of the change, rolling back both the migration and all fixtures each time.
for (const [rows, bytes] of [[30, 1048576], [20000, 32]]) {
  const script = `
BEGIN;
SET LOCAL statement_timeout = '120s';
SET LOCAL lock_timeout = '2s';
DO $$ BEGIN
 IF inet_server_addr() IS NOT NULL OR EXISTS (SELECT FROM public.ediel_messages)
   OR current_database() <> '${database}' THEN RAISE EXCEPTION 'expected empty local database'; END IF;
END $$;
${fixture}
SELECT pg_temp.fill_contrl(${rows}, ${bytes});
ANALYZE public.ediel_messages;
ANALYZE gridex_ediel_technical_ack.sources;
ANALYZE gridex_ediel_technical_ack.replies;
LOCK TABLE public.ediel_messages IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_catalog.pg_locks WHERE relation='public.ediel_messages'::regclass
  AND pid=pg_backend_pid() AND mode='ShareRowExclusiveLock' AND granted)
 THEN RAISE EXCEPTION 'missing message lock'; END IF;
END $$;
SELECT 'before ' || pg_temp.measure_contrl();
${migration}
ANALYZE gridex_ediel_technical_ack.replies;
SELECT 'after ' || pg_temp.measure_contrl();
SELECT 'warm ' || pg_temp.measure_contrl();
SELECT pg_temp.check_contrl();
ROLLBACK;
`
  const result = execFileSync('psql', ['-XAtqw', '-v', 'ON_ERROR_STOP=1', '-h', host, '-p', port, '-U', user, '-d', database],
    { input: script, encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 240000 })
  console.log(rows, 'rows,', bytes, 'filler bytes each\n' + result.trim())
  const times = [...result.matchAll(/^(after|warm) retained_source ([\d.]+) ms require_contrl ([\d.]+) ms$/gm)]
  if (times.length !== 2 || times.some(([, , retained, required]) => Number(retained) >= 1000 || Number(required) >= 1000))
    throw Error('CONTRL lookup took at least one second')
}
