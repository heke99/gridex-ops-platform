// r4456: NY.42
import { PGlite } from '@electric-sql/pglite'
import { it, expect } from 'vitest'
import { topLevelStatements } from './helpers/forwardMigration'
import { readMigration } from './helpers/canonicalPgliteSchema'

it('intersects direct reads with the existing company policy without opening the helper schema', async () => {
  const db = new PGlite()
  const tables = ['metering_values','normalized_metering_values','meter_reading_values']
  const tenants = ['Gridex','one','two'].map((_,i)=>'20000000-0000-4000-8000-00000000000'+i)
  try {
    await db.exec(`
      create role authenticated; create role service_role;
      create schema gridex_ediel_ack_replay;
      create table gridex_ediel_ack_replay.blocked (company_id uuid, id uuid, kind text);
      create function gridex_ediel_ack_replay.metering_value_readable_v1(uuid,uuid,text) returns boolean
      language sql security definer set search_path to pg_catalog as $$
        select not exists(select from gridex_ediel_ack_replay.blocked where company_id=$1 and id=$2 and kind=$3)
      $$;
      revoke all on function gridex_ediel_ack_replay.metering_value_readable_v1(uuid,uuid,text) from public;
    `)
    for(const table of tables) {
      await db.exec(`
        create table public.${table}(company_id uuid,id uuid,primary key(company_id,id));
        alter table public.${table} enable row level security;
        grant select on public.${table} to authenticated;
        create policy existing_scope on public.${table} for select to authenticated
          using(company_id=current_setting('test.tenant')::uuid);
        insert into public.${table} select c::uuid,i::uuid from unnest(array['${tenants.join("','")}']) c
          cross join unnest(array['${tenants[0]}','${tenants[1]}']) i;
        insert into gridex_ediel_ack_replay.blocked values ('${tenants[1]}','${tenants[0]}','${table}');
      `)
    }
    const sql = topLevelStatements(readMigration('20270120170000_metering_permission_locks.sql'))
    for (const ddl of sql.filter(s=>/^CREATE VIEW public\.metering_values_readable_v1 |^GRANT SELECT ON public\.metering_values_readable_v1 TO authenticated|^CREATE POLICY permission_lock_read|^GRANT EXECUTE ON FUNCTION gridex_ediel_ack_replay\.metering_value_readable_v1/i.test(s))) await db.exec(ddl)
    await db.exec('set role authenticated')
    for (const company of tenants) {
      await db.exec(`set test.tenant = '${company}'`)
      for (const table of [...tables,'metering_values_readable_v1']) {
        expect((await db.query(`select company_id,id from public.${table} order by id`)).rows)
          .toEqual((company===tenants[1] ? [tenants[1]] : tenants.slice(0,2)).map(id=>({company_id:company,id})))
      }
    }
    await expect(db.query('select * from gridex_ediel_ack_replay.blocked')).rejects.toMatchObject({code:'42501'})
  } finally { await db.close() }
})
