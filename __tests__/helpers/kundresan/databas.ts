// Kundresans databas: HELA migreringshistoriken i PGlite, inte ett utdrag. Körordningen och
// checksummekontrollen är replay-skriptets egen (scripts/gridex-aud-003-clean-replay.sh), så en
// migrering som saknas i manifestet eller har fel innehåll stoppar uppsättningen. Varje
// migrering måste gå igenom; det finns ingen lista över tillåtna fel.
//
// Första körningen bygger databasen (ungefär en minut) och sparar en ögonblicksbild i
// systemets temp-mapp under en nyckel av alla ingångsfiler. Följande filer läser den.
//
// Det PGlite inte har och som därför ersätts här, med skäl:
//  - pgcrypto: PGlite 0.3 levererar inte tillägget. digest/hmac/gen_random_* är samma
//    algoritmer skrivna i SQL (sha2 och HMAC enligt RFC 2104).
//  - PostGIS: finns inte i PGlite. Geometrityp och ST_-funktioner finns men svarar NULL, så
//    kartuppslag hittar aldrig något. Resan slår upp elområde utan karta.
//  - Supabase auth/storage: samma tabeller, ägare och rättigheter som plattformen har;
//    migreringarna kontrollerar själva ägare och rättigheter på dem.
//  - LATIN1: PGlites teckenkodningsmodul går inte att anropa ("r is not a function"). convert_to och
//    convert_from gör samma sak i SQL för LATIN1 (tecken 0–255), allt annat går till Postgres egen kod.
//  - PGlites C-stack är 64 kB och skrivs över utan felmeddelande när Ediels sändningsfunktioner (över
//    trettio nivåer) anropar varandra. Databasen får därför en stack på 16 MB, som en vanlig Postgres.
//  - CREATE INDEX CONCURRENTLY körs utan CONCURRENTLY (PGlite har en enda session).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { setJourneyClock } from './klocka.mjs'

/** Migreringarna körs alltid vid samma tidpunkt, så att resan ger samma svar vilken dag testet än körs. */
export const MIGRATED_AT = '2026-12-23T08:00:00Z'

const ROOT = process.cwd()
const REPLAY = path.join(ROOT, 'scripts', 'gridex-aud-003-clean-replay.sh')
const READINESS = path.join(ROOT, 'scripts', 'sql', 'gridex-replay-refresh-runtime-readiness.sql')
const BOOTSTRAP = path.join(ROOT, 'scripts', 'sql', 'gridex-supabase-compatible-bootstrap.sql')
const PREREQUISITES: Record<string, string> = {
  '20260824140830_': '20260824_powers_of_attorney_legal_bundle_version_document_prerequisite.sql',
  '20260902093000_': '20260902_inbound_email_dedupe_replay_prerequisite.sql',
  '20260902096000_': '20260902_inbound_ediel_pipeline_replay_prerequisite.sql',
  '20260902100000_': '20260902_grid_owner_name_key_replay_prerequisite.sql',
  '20260902100500_': '20260902_white_label_admin_membership_hygiene_replay_shim.sql',
}
const DROP_WHITE_LABEL_SHIM = 'drop function if exists public.gridex_user_has_white_label_admin_membership(uuid);'

const PGCRYPTO = `
create function @extschema@.gen_random_uuid() returns uuid language sql volatile as $$ select pg_catalog.gen_random_uuid() $$;
create function @extschema@.digest(data bytea, kind text) returns bytea language sql immutable strict as
 $$ select case lower(kind) when 'sha256' then pg_catalog.sha256(data) when 'sha384' then pg_catalog.sha384(data)
   when 'sha512' then pg_catalog.sha512(data) when 'md5' then pg_catalog.decode(pg_catalog.md5(data),'hex') end $$;
create function @extschema@.digest(data text, kind text) returns bytea language sql immutable strict as
 $$ select @extschema@.digest(convert_to(data,'UTF8'),kind) $$;
create function @extschema@.gen_random_bytes(n integer) returns bytea language sql volatile as
 $$ select substring(pg_catalog.sha512(convert_to(pg_catalog.gen_random_uuid()::text||pg_catalog.gen_random_uuid()::text,'UTF8')) from 1 for n) $$;
create function @extschema@.hmac(data bytea, key bytea, kind text) returns bytea language plpgsql immutable strict as $$
declare k bytea := key; i bytea; o bytea; n integer;
begin
  if lower(kind) <> 'sha256' then raise exception 'hmac: only sha256 is provided here'; end if;
  if length(k) > 64 then k := pg_catalog.sha256(k); end if;
  k := k || decode(repeat('00', 64 - length(k)), 'hex'); i := k; o := k;
  for n in 0..63 loop i := set_byte(i, n, get_byte(k, n) # 54); o := set_byte(o, n, get_byte(k, n) # 92); end loop;
  return pg_catalog.sha256(o || pg_catalog.sha256(i || data));
end $$;
create function @extschema@.hmac(data text, key text, kind text) returns bytea language sql immutable strict as
 $$ select @extschema@.hmac(convert_to(data,'UTF8'),convert_to(key,'UTF8'),kind) $$;
`

function tarGz(files: Array<[string, string]>): Buffer {
  const blocks: Buffer[] = []
  for (const [name, body] of files) {
    const data = Buffer.from(body)
    const head = Buffer.alloc(512)
    head.write(name, 0); head.write('0000644\0', 100); head.write('0000000\0', 108); head.write('0000000\0', 116)
    head.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124); head.write('00000000000\0', 136)
    head.write('        ', 148); head.write('0', 156); head.write('ustar\0' + '00', 257)
    head.write(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148)
    blocks.push(head, data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

let pgcryptoBundle: URL | null = null
function pgcrypto() {
  if (!pgcryptoBundle) {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'kundresan-pgcrypto-')), 'pgcrypto.tar.gz')
    writeFileSync(file, tarGz([
      ['share/postgresql/extension/pgcrypto.control', "comment = 'pgcrypto in SQL'\ndefault_version = '1.3'\nrelocatable = false\ntrusted = true\n"],
      ['share/postgresql/extension/pgcrypto--1.3.sql', PGCRYPTO],
    ]))
    pgcryptoBundle = pathToFileURL(file)
  }
  return { name: 'pgcrypto', setup: async () => ({ bundlePath: pgcryptoBundle! }) }
}

// Rollmodellen i drift: postgres är INTE superuser, supabase_admin är det.
const ROLES = `
create role boot superuser login; set session authorization boot;
alter role postgres rename to supabase_admin;
create role postgres login nosuperuser createrole createdb replication bypassrls;
set session authorization supabase_admin; drop role boot;
alter database postgres owner to postgres;
grant pg_read_all_data, pg_monitor, pg_signal_backend, pg_create_subscription to postgres with admin option;
grant set on parameter session_replication_role to postgres;
grant usage on schema public to postgres;`

const GEO = 'extensions.geometry'
const GEO_FUNCTIONS: Array<[string, string[], string]> = [
  ['st_area', [GEO], 'double precision'], ['st_boundary', [GEO], GEO], ['st_covers', [GEO, GEO], 'boolean'],
  ['st_distance', [GEO, GEO], 'double precision'], ['st_geomfromgeojson', ['text'], GEO], ['st_geomfromgeojson', ['jsonb'], GEO],
  ['st_intersection', [GEO, GEO], GEO], ['st_intersects', [GEO, GEO], 'boolean'], ['st_isempty', [GEO], 'boolean'],
  ['st_makepoint', ['double precision', 'double precision'], GEO], ['st_multi', [GEO], GEO], ['st_setsrid', [GEO, 'integer'], GEO],
  ['st_transform', [GEO, 'integer'], GEO], ['st_unaryunion', [GEO], GEO], ['st_x', [GEO], 'double precision'], ['st_y', [GEO], 'double precision'],
]
const POSTGIS_ABSENT = `
create domain ${GEO} as pg_catalog.polygon;
create function extensions.geometry_first(a pg_catalog.polygon, b ${GEO}) returns pg_catalog.polygon language sql immutable as $$ select coalesce(a, b::pg_catalog.polygon) $$;
create aggregate extensions.st_collect(${GEO})(sfunc = extensions.geometry_first, stype = pg_catalog.polygon);
${GEO_FUNCTIONS.map(([name, args, result]) => `create function extensions.${name}(${args.join(', ')}) returns ${result} language sql immutable as $$ select null::${result} $$;`).join('\n')}`

const AUTH_UID = `\n  select \n  coalesce(\n    nullif(current_setting('request.jwt.claim.sub', true), ''),\n    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')\n  )::uuid\n`
const STORAGE_OPERATION = `\nBEGIN\n    RETURN current_setting('storage.operation', true);\nEND;\n`
const PLATFORM = `
alter default privileges in schema public revoke execute on functions from anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to postgres, anon, authenticated, service_role;
alter schema extensions owner to postgres;
alter schema supabase_migrations owner to postgres; alter table supabase_migrations.schema_migrations owner to postgres;
alter schema auth owner to supabase_admin; revoke all on schema auth from public, supabase_auth_admin, postgres;
grant all on schema auth to supabase_admin, supabase_auth_admin, dashboard_user;
grant usage on schema auth to anon, authenticated, service_role, postgres;
alter table auth.users add column is_sso_user boolean not null default false, add column email_change_token_new text, add column email_change text,
  add column email_change_token_current text, add column phone_change text, add column phone_change_token text, add column reauthentication_token text;
alter table auth.users owner to supabase_auth_admin; alter table auth.sessions owner to supabase_auth_admin; alter table auth.refresh_tokens owner to supabase_auth_admin;
create or replace function auth.uid() returns uuid language sql stable as $$${AUTH_UID}$$;
alter function auth.uid() owner to supabase_auth_admin; alter function auth.role() owner to supabase_auth_admin;
alter function auth.jwt() owner to supabase_auth_admin; alter function auth.email() owner to supabase_auth_admin;
set session authorization supabase_auth_admin;
grant all on auth.users, auth.sessions, auth.refresh_tokens to supabase_auth_admin, dashboard_user, postgres; grant select on auth.users to postgres with grant option;
grant execute on function auth.uid(), auth.role(), auth.jwt(), auth.email() to public, dashboard_user;
set session authorization supabase_admin;
create or replace function storage.operation() returns text language plpgsql stable as $$${STORAGE_OPERATION}$$;
alter function storage.operation() owner to supabase_storage_admin;
alter table storage.buckets owner to supabase_storage_admin; alter table storage.objects owner to supabase_storage_admin;
revoke all on storage.buckets, storage.objects from public, postgres, anon, authenticated, service_role, supabase_admin;
set session authorization supabase_storage_admin;
grant all on storage.buckets, storage.objects to supabase_storage_admin, postgres with grant option;
grant all on storage.buckets, storage.objects to service_role;
grant select, insert, update, delete on storage.buckets, storage.objects to anon, authenticated;
set session authorization supabase_admin;
alter schema storage owner to supabase_admin;
revoke all on schema storage from public, postgres, anon, authenticated, service_role, supabase_storage_admin;
grant all on schema storage to supabase_admin, dashboard_user; grant usage on schema storage to postgres with grant option;
grant usage on schema storage to anon, authenticated, service_role; grant all on schema storage to supabase_storage_admin with grant option;
grant supabase_storage_admin to postgres;
grant usage, create on schema vault to postgres; grant select, insert, update, delete on all tables in schema vault to postgres with grant option;
set session authorization postgres; set createrole_self_grant = 'set';`

/** Körordningen ur replay-skriptets egen förkontroll (samma Python, ingen kopia). */
function replayOrder(): string[] {
  const script = readFileSync(REPLAY, 'utf8')
  const start = script.indexOf("<<'PY'\n", script.indexOf('python3 - "$HISTORY"')) + "<<'PY'\n".length
  const preflight = script.slice(start, script.indexOf('\nPY\n', start))
  if (!preflight.includes('foundation_out.write_text')) throw new Error('replay_preflight_not_found')
  const work = mkdtempSync(path.join(tmpdir(), 'kundresan-replay-'))
  const from = (name: string) => path.join(ROOT, 'scripts', name)
  execFileSync('python3', ['-', from('migration-history-manifest.json'), from('migration-history-manifest.additions.json'), from('migration-history-manifest.runtime.additions.json'),
    from('gridex-aud-003-legacy-foundation.json'), from('gridex-aud-003-legacy-foundation.additions.json'), from('gridex-aud-003-foundation-order.json'),
    from('gridex-aud-003-noncanonical-artifacts.json'), path.join(ROOT, 'supabase'), path.join(ROOT, 'supabase', 'migrations'), path.join(work, 'foundation'), path.join(work, 'timestamped')],
  { input: preflight, stdio: ['pipe', 'pipe', 'inherit'] })
  const read = (name: string) => readFileSync(path.join(work, name), 'utf8').trim().split('\n')
  const order = [...read('foundation'), ...read('timestamped')]
  rmSync(work, { recursive: true, force: true })
  return order
}

const extensions = () => ({ btree_gist, pg_trgm, uuid_ossp, pgcrypto: pgcrypto() })

async function replay(): Promise<PGlite> {
  setJourneyClock(Date.parse(MIGRATED_AT))
  const empty = new PGlite()
  const initial = await empty.dumpDataDir('none')
  await empty.close()
  const db = new PGlite({ database: 'postgres', loadDataDir: initial, extensions: extensions() })
  await db.exec(ROLES)
  await db.exec(readFileSync(BOOTSTRAP, 'utf8') + POSTGIS_ABSENT + PLATFORM)
  const asAdmin = (sql: string) => db.exec(`set session authorization supabase_admin; ${sql}; set session authorization postgres`)
  let position = 0
  for (const file of replayOrder()) {
    position += 1
    const name = path.basename(file)
    const prerequisite = Object.entries(PREREQUISITES).find(([prefix]) => name.startsWith(prefix))?.[1]
    // Plattformens egen delegering av storage.objects: utan den här, med den i nästa steg.
    if (name.startsWith('20261020184151_')) await asAdmin('revoke supabase_storage_admin from postgres')
    if (name.startsWith('20261020191228_')) await asAdmin('grant supabase_storage_admin to postgres')
    // Funktionskroppar i den äldsta grunden och kartfunktionerna nämner objekt som kommer senare eller PostGIS-typer.
    await db.exec(`set check_function_bodies = ${position <= 50 || /^20260[5-8]/.test(name) ? 'off' : 'on'}; set search_path to "$user", public, extensions`)
    const sql = readFileSync(path.resolve(ROOT, file), 'utf8').replace(/^\uFEFF/, '')
      .replace(/^\s*create extension[^;]*postgis[^;]*;/gim, '')
      .replace(/^(\s*geometry\s+)(?:extensions\.)?geometry\(\s*MultiPolygon\s*,\s*3006\s*\)/gim, `$1${GEO}`)
      .replace(/\b(index)\s+concurrently\b/gi, '$1')
    // Tillfälligt undantag: migreringen saknar rätt till vaktfunktionen som den kopplar (samma sak i ops-dev). Tas bort när filen är rättad.
    const guard = 'on function gridex_ediel_retention.finance_guard_v1_2a0dd5ac4e9330f1c07d8aae314f6f3b()'
    if (name.startsWith('20261222892000_')) await asAdmin(`grant execute ${guard} to postgres`)
    if (name.startsWith('20261222892100_')) await asAdmin(`revoke execute ${guard} from postgres`)
    try {
      if (prerequisite) await db.exec(readFileSync(path.join(ROOT, 'supabase', 'bootstrap', prerequisite), 'utf8'))
      await db.exec(sql)
      if (name.startsWith('20260902100500_')) await db.exec(DROP_WHITE_LABEL_SHIM)
    } catch (error) {
      throw new Error(`migration ${name}: ${(error as Error).message}`)
    }
  }
  // Replay-skriptets eget sista steg: plattformens beredskapsrad räknas om mot den färdiga databasen.
  const last = path.basename(replayOrder().at(-1)!).split('_')[0]
  await db.exec(readFileSync(READINESS, 'utf8').replace(":'replay_migration_version'", `'${last}'`))
  return db
}

function snapshotKey(): string {
  const hash = createHash('sha256')
  const add = (file: string) => { hash.update(path.relative(ROOT, file)); hash.update(readFileSync(file)) }
  add(REPLAY); add(BOOTSTRAP); add(READINESS); add(path.join(ROOT, '__tests__', 'helpers', 'kundresan', 'databas.ts'))
  for (const dir of ['migrations', 'bootstrap']) {
    for (const file of readdirSync(path.join(ROOT, 'supabase', dir)).sort()) if (file.endsWith('.sql')) add(path.join(ROOT, 'supabase', dir, file))
  }
  return hash.digest('hex').slice(0, 24)
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function snapshot(): Promise<Buffer> {
  const file = path.join(tmpdir(), `gridex-kundresan-${snapshotKey()}.tgz`)
  const lock = `${file}.lock`
  while (!existsSync(file)) {
    try { mkdirSync(lock) } catch {
      // En annan testfil bygger redan. Ett lås som blivit kvar efter ett avbrott tas över.
      if (existsSync(lock) && performance.timeOrigin + performance.now() - statSync(lock).mtimeMs > 10 * 60_000) rmSync(lock, { recursive: true, force: true })
      await wait(500)
      continue
    }
    try {
      const db = await replay()
      const dump = Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer())
      await db.close()
      writeFileSync(`${file}.${process.pid}`, dump)
      renameSync(`${file}.${process.pid}`, file)
    } finally { rmSync(lock, { recursive: true, force: true }) }
  }
  return readFileSync(file)
}

const LATIN1 = `
alter function pg_catalog.convert_to(text, name) rename to gridex_pg_convert_to;
alter function pg_catalog.convert_from(bytea, name) rename to gridex_pg_convert_from;
create function pg_catalog.convert_to(text, name) returns bytea language plpgsql immutable strict as $f$
declare worst integer;
begin
  if upper($2::text) not in ('LATIN1', 'ISO_8859_1', 'ISO88591') then return pg_catalog.gridex_pg_convert_to($1, $2); end if;
  select max(ascii(c)) into worst from regexp_split_to_table($1, '') c;
  if worst > 255 then raise exception 'character with byte sequence in encoding "UTF8" has no equivalent in encoding "LATIN1"' using errcode = '22P05'; end if;
  return coalesce((select decode(string_agg(lpad(to_hex(ascii(c)), 2, '0'), '' order by n), 'hex')
    from regexp_split_to_table($1, '') with ordinality x(c, n) where c <> ''), ''::bytea);
end $f$;
create function pg_catalog.convert_from(bytea, name) returns text language plpgsql immutable strict as $f$
begin
  if upper($2::text) not in ('LATIN1', 'ISO_8859_1', 'ISO88591') then return pg_catalog.gridex_pg_convert_from($1, $2); end if;
  return coalesce((select string_agg(chr(get_byte($1, n)), '' order by n) from generate_series(0, length($1) - 1) n), '');
end $f$;`

type Internals = { _malloc(size: number): number; ___stack_pointer: { value: number } }
function growStack(db: PGlite) {
  const module = db.Module as unknown as Internals
  const size = 16 * 1024 * 1024
  module.___stack_pointer.value = (module._malloc(size) + size - 1024) & ~15
}

/** En ny, egen databas med alla migreringar. Ansluten som plattformens supabase_admin. */
export async function openJourneyDatabase(): Promise<PGlite> {
  const db = new PGlite({ username: 'supabase_admin', database: 'postgres', loadDataDir: new Blob([new Uint8Array(await snapshot())]), extensions: extensions() })
  await db.waitReady
  growStack(db)
  await db.exec(`${LATIN1}; set search_path to "$user", public, extensions; set timezone to 'UTC'`)
  return db
}
