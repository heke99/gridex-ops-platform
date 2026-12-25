// 21.7. Run with pg on NODE_PATH. Supply paths to the immutable migrations in
// collection order. A separate local session samples locks while each file runs.
import { deepStrictEqual } from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'


async function main() {
  const [, , database, ...paths] = process.argv
  if (!/^c21data[0-9]*$/.test(database) || !process.env.PGHOST?.startsWith('/') || !paths.length)
    throw Error('Expected local Unix socket and disposable c21data database')
  const seen = new Set()
  for (const path of paths) {
    const version = basename(path).match(/^([0-9]{14})_.*\.sql$/)?.[1]
    if (!version || seen.has(version)) throw Error('Unexpected or duplicate migration')
    seen.add(version)
  }
  const { Client } = createRequire(import.meta.url)('pg')
  const client = () => new Client({ host: process.env.PGHOST, database, ssl: false })
  const observer = client()
  await observer.connect()
  let observing = false
  try {
    const { rows } = await observer.query(`select inet_server_addr() is null and
      (select count(*)=3 from public.companies) and
      (select count(*)=26280 from public.ediel_messages) and
      (select count(*)=26280 from public.normalized_metering_values) and
      (select count(*)=26280 from public.metering_values) and
      (select count(*)=36 from public.customer_invoices) as synthetic`)
    if (!rows[0].synthetic) throw Error('Expected local installation fixture')
    const totals = async () => {
      const result = await observer.query(`select c.id, u.id as customer,
        (select count(*) from public.ediel_messages where company_id=c.id and customer_id=u.id) messages,
        (select count(*) from public.metering_values where company_id=c.id and customer_id=u.id) readings,
        (select sum(value_kwh) from public.metering_values where company_id=c.id and customer_id=u.id) raw_kwh,
        (select count(*) from public.normalized_metering_values where company_id=c.id and customer_id=u.id) normalized,
        (select sum(quantity_kwh) from public.normalized_metering_values where company_id=c.id and customer_id=u.id) kwh,
        (select jsonb_agg(total_kwh order by underlay_month) from public.billing_underlays
          where company_id=c.id and customer_id=u.id) underlays,
        (select jsonb_agg(total_kwh order by period_start) from public.customer_invoices
          where company_id=c.id and customer_id=u.id) invoices
        from public.companies c join public.customers u on u.company_id=c.id order by c.id,u.id`)
      return result.rows
    }
    const before = await totals()
    deepStrictEqual(before.length, 3)
    for (const row of before) {
      deepStrictEqual([row.messages, row.readings, row.normalized].map(Number), [8760, 8760, 8760])
      deepStrictEqual(row.underlays.length, 12)
      deepStrictEqual(row.underlays, row.invoices)
      deepStrictEqual(row.invoices.reduce((sum, kwh) => sum + Number(kwh), 0), Number(row.kwh))
      deepStrictEqual(Number(row.raw_kwh), Number(row.kwh))
    }
    // Even a relation lock that lasts less than one sampling interval can
    // block DDL. Capture actual lock_timeout at the end of each DDL command.
    await observer.query(`begin;
      create schema installation_observer;
      create function installation_observer.lock_sample() returns event_trigger language plpgsql as $$
      declare r record;
      begin
        for r in select c.relname,l.mode from pg_catalog.pg_locks l
          join pg_catalog.pg_class c on c.oid=l.relation
          where l.pid=pg_backend_pid() and l.granted and l.locktype='relation'
            and c.reltuples >= 20000 and c.relkind in ('r','p','m')
            and c.relnamespace <> 'pg_catalog'::regnamespace
        loop
          raise notice 'installation-lock % % %',r.relname,r.mode,current_setting('lock_timeout');
        end loop;
      end $$;
      create event trigger installation_lock_sample on ddl_command_end
        execute function installation_observer.lock_sample();
      commit`)
    observing = true
    for (const path of paths) {
      const session = client()
      await session.connect()
      try {
        await session.query('set search_path=public,extensions;set check_function_bodies=on')
        const sql = readFileSync(path, 'utf8')
        const firstLock = new Map()
        const durations = new Map()
        const large = new Set()
        const ddlLocks = new Set()
        session.on('notice', ({ message }) => {
          if (message.startsWith('installation-lock ')) ddlLocks.add(message.slice(18))
        })
        let done = false
        let error
        const start = performance.now()
        let elapsed
        const apply = session
          .query(sql)
          .catch((e) => {
            error = e
          })
          .finally(() => {
            done = true
            elapsed = performance.now() - start
          })
        while (!done) {
          const result = await observer.query(
            `select l.relation, l.mode, c.relname, c.reltuples >= 20000 as large
            from pg_locks l join pg_class c on c.oid=l.relation
            where l.pid=$1 and l.granted and l.locktype='relation' and c.relkind in ('r','p','m') and c.relnamespace <> 'pg_catalog'::regnamespace`,
            [session.processID],
          )
          const now = performance.now()
          const active = new Set()
          for (const row of result.rows) {
            const key = row.relation + '-' + row.mode
            active.add(key)
            if (row.large) large.add(row.relname)
            if (!firstLock.has(key)) firstLock.set(key, now)
            const duration = Math.round(now - firstLock.get(key))
            if (duration > 2000) durations.set(row.relname + '/' + row.mode, duration)
          }
          for (const key of firstLock.keys()) if (!active.has(key)) firstLock.delete(key)
          if (!done) await sleep(10)
        }
        await apply
        // Text hits include function bodies. Report separately for manual review.
        const mentions = ['ediel_messages', 'metering_values', 'normalized_metering_values'].filter((name) =>
          new RegExp('\\b' + name + '\\b', 'i').test(sql),
        )
        console.log(
          JSON.stringify({
            file: basename(path),
            ms: Math.round(elapsed),
            code: error?.code,
            long: Object.fromEntries(durations),
            large: [...large],
            ddlLocks: [...ddlLocks],
            mentions,
            timeout: /\bset\s+(?:(?:local|session)\s+)?lock_timeout\s*(?:=|to\b)/i.test(sql),
          }),
        )
        if (error) throw error
      } finally {
        await session.end()
      }
    }
    deepStrictEqual(await totals(), before)
  } finally {
    try {
      if (observing)
        await observer.query(`drop event trigger installation_lock_sample;
        drop function installation_observer.lock_sample(); drop schema installation_observer`)
    } finally {
      await observer.end()
    }
  }
}

main().catch((error) => {
  console.error(error.code || error.message)
  process.exitCode = 1
})
