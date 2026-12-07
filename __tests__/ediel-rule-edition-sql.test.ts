// ediel-defect: A-KVITTENSKLOCKOR
// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST
// SQL-utgåvan av regelregistret i PGlite: de två riktiga migreringarna körs, och
// gridex_ediel_rules.param() jämförs med param() i TS runt varje periodgräns.
// Tabellen är oföränderlig och kan inte skrivas av klientroller.
// Begränsning: PGlite är inte Supabase. Rollerna anon/authenticated/service_role
// skapas här (service_role med BYPASSRLS som i Supabase). Ingen JWT eller PostgREST.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ db: null as null | { query: (sql: string) => Promise<{ rows: Array<{ v: unknown }> }> } }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string) => {
      if (!/^[a-z0-9_]+$/.test(name) || !io.db) return { data: null, error: { message: 'unavailable' } }
      try {
        const result = await io.db.query(`select public.${name}() as v`)
        return { data: result.rows[0]?.v ?? null, error: null }
      } catch (error) {
        return { data: null, error }
      }
    },
  },
}))

import { allRuleIds, editionHash, getRule, param } from '@/lib/ediel/rules/registry'
import { edielAckDeadlineMinutesAt } from '@/lib/ediel/ackDeadline'
import { compareEdielRuleEdition, readEdielRuleEditionReadiness } from '@/lib/ediel/ruleEditionReadiness'

const require = createRequire(import.meta.url)
const root = path.resolve(__dirname, '..')
const generator = require('../scripts/generate-ediel-rule-edition-sql.cjs') as {
  checkPublished: (root: string) => string[]
  buildEdition: (root: string) => { editionHash: string; regler: Record<string, unknown> }
  renderBlock: (edition: unknown) => string
}
const MIGRATIONS = ['20261208610000_ediel_rule_editions.sql', '20261208610100_ediel_rule_edition_publish.sql']
const migration = (name: string) => readFileSync(path.join(root, 'supabase/migrations', name), 'utf8')

let db: PGlite

async function as<T>(role: string, action: () => Promise<T>): Promise<T> {
  await db.exec(`begin; set local role ${role}`)
  try {
    return await action()
  } finally {
    await db.exec('rollback')
  }
}

async function sqlParams(id: string, keys: string[], at: string): Promise<Record<string, unknown> | { fel: string }> {
  try {
    const result = await db.query<{ v: Record<string, unknown> }>(
      `select jsonb_object_agg(k, gridex_ediel_rules.param($1, k, $2::timestamptz)) as v from unnest($3::text[]) k`,
      [id, at, keys],
    )
    return result.rows[0].v
  } catch (error) {
    return { fel: String((error as Error).message).split(':')[0] }
  }
}

function tsParams(id: string, keys: string[], at: string): Record<string, unknown> | { fel: string } {
  try {
    return Object.fromEntries(keys.map((key) => [key, (param as (i: string, k: string, a: string) => unknown)(id, key, at)]))
  } catch (error) {
    return { fel: String((error as Error).message).split(':')[0] }
  }
}

function dagFore(datum: string): string {
  const d = new Date(`${datum}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/** Tidpunkter runt midnatt i Stockholm för `datum` (både vinter- och sommartid), ±1 ms. */
function runtMidnatt(datum: string): string[] {
  const fore = dagFore(datum)
  return [`${fore}T21:59:59.999Z`, `${fore}T22:00:00.000Z`, `${fore}T22:59:59.999Z`, `${fore}T23:00:00.000Z`, `${datum}T00:00:00.000Z`]
}

function nastaDag(datum: string): string {
  const d = new Date(`${datum}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;`)
  for (const name of MIGRATIONS) await db.exec(migration(name))
  io.db = db
}, 60_000)

afterAll(async () => {
  io.db = null
  await db?.close()
})

describe('utgåvan i migreringarna', () => {
  it('den senast publicerade utgåvan är lika med registrets (--check)', () => {
    expect(generator.checkPublished(root)).toEqual([])
    expect(generator.buildEdition(root).editionHash).toBe(editionHash())
  })

  it('databasens hash är registrets editionHash', async () => {
    const result = await db.query<{ v: string }>('select public.gridex_ediel_rule_edition_hash_v1() as v')
    expect(result.rows[0].v).toBe(editionHash())
  })
})

describe('TS och SQL ger samma parametrar runt periodgränser', () => {
  const datum = new Set<string>(['2026-03-29', '2026-10-25', '2026-12-31', '2027-01-01', '2027-04-01'])
  for (const id of allRuleIds()) {
    for (const period of getRule(id).perioder) {
      if (period.giltigFran) datum.add(period.giltigFran)
      if (period.giltigTill) datum.add(nastaDag(period.giltigTill))
    }
  }
  const tider = [...datum].sort().flatMap(runtMidnatt)

  for (const id of allRuleIds()) {
    it(`${id}: varje parameter vid ${tider.length} tidpunkter`, async () => {
      const keys = [...new Set(getRule(id).perioder.flatMap((period) => Object.keys(period.params)))].sort()
      let jamforda = 0
      for (const at of tider) {
        const ts = tsParams(id, keys, at)
        const sql = await sqlParams(id, keys, at)
        expect(sql, `${id} vid ${at}`).toEqual(ts)
        if (!('fel' in ts)) jamforda += 1
      }
      expect(jamforda).toBeGreaterThan(0)
    })
  }

  it('kvittensfristen: TS edielAckDeadlineMinutesAt och SQL param ger samma minuter', async () => {
    for (const at of tider) {
      const result = await db.query<{ v: number }>(
        `select (gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',$1::timestamptz))::integer as v`,
        [at],
      )
      expect(result.rows[0].v).toBe(edielAckDeadlineMinutesAt(at))
    }
    const due = await db.query<{ v: string }>(
      `select to_char(($1::timestamptz + make_interval(mins => (gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',$1::timestamptz))::integer)) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as v`,
      ['2026-12-31T22:45:00Z'],
    )
    expect(due.rows[0].v).toBe('2026-12-31T23:15:00Z')
  })

  it('Z04L-FRIST byter period vid midnatt i Stockholm 2026-12-31', async () => {
    expect(await sqlParams('Z04L-FRIST', ['enhet', 'langd'], '2026-12-30T22:59:59.999Z')).toEqual({ enhet: 'kalenderdagar', langd: 3 })
    expect(await sqlParams('Z04L-FRIST', ['enhet', 'langd'], '2026-12-30T23:00:00.000Z')).toEqual({ enhet: 'timmar', langd: 24 })
  })
})

describe('param() är fail closed', () => {
  it('okänd regel, okänd nyckel, datum utan period och null', async () => {
    expect(await sqlParams('FINNS-INTE', ['langd'], '2026-12-31T12:00:00Z')).toEqual({ fel: 'ediel_rule_unknown' })
    expect(await sqlParams('ACK-FRIST-30MIN', ['saknas'], '2026-12-31T12:00:00Z')).toEqual({ fel: 'ediel_rule_param_unknown' })
    expect(await sqlParams('Z04L-FRIST', ['langd'], '2025-12-31T12:00:00Z')).toEqual({ fel: 'ediel_rule_not_valid' })
    await expect(db.query(`select gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',null)`)).rejects.toThrow('ediel_rule_param_input_invalid')
    await expect(db.query(`select gridex_ediel_rules.param('ACK-FRIST-30MIN','langd','infinity')`)).rejects.toThrow('ediel_rule_param_input_invalid')
  })

  it('är STABLE SECURITY DEFINER med låst search_path', async () => {
    const result = await db.query<{ proname: string; provolatile: string; prosecdef: boolean; proconfig: string[] }>(
      `select p.proname, p.provolatile, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where (n.nspname = 'gridex_ediel_rules' and p.proname in ('param', 'current_edition'))
          or (n.nspname = 'public' and p.proname = 'gridex_ediel_rule_edition_hash_v1') order by p.proname`,
    )
    expect(result.rows).toHaveLength(3)
    for (const row of result.rows) {
      expect(row).toMatchObject({ provolatile: 's', prosecdef: true, proconfig: ['search_path=pg_catalog, pg_temp'] })
    }
  })
})

describe('utgåvan är oföränderlig och skrivskyddad', () => {
  it('UPDATE, DELETE och TRUNCATE avvisas även för ägaren', async () => {
    await expect(db.query(`update gridex_ediel_rules.editions set published_at = now()`)).rejects.toThrow('ediel_rule_edition_immutable')
    await expect(db.query(`delete from gridex_ediel_rules.editions`)).rejects.toThrow('ediel_rule_edition_immutable')
    await expect(db.query(`truncate gridex_ediel_rules.editions`)).rejects.toThrow('ediel_rule_edition_immutable')
  })

  it.each(['anon', 'authenticated'])('%s kan varken läsa, skriva eller anropa', async (role) => {
    await as(role, () => expect(db.query('select * from gridex_ediel_rules.editions')).rejects.toThrow(/permission denied/))
    await as(role, () => expect(db.query(`select gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',now())`)).rejects.toThrow(/permission denied/))
    await as(role, () => expect(db.query('select public.gridex_ediel_rule_edition_hash_v1()')).rejects.toThrow(/permission denied/))
    await as(role, () =>
      expect(db.query(`insert into gridex_ediel_rules.editions(edition_hash, edition) values (repeat('a',64), '{}')`)).rejects.toThrow(/permission denied/),
    )
  })

  it('service_role kan läsa och anropa men inte skriva', async () => {
    await as('service_role', async () => {
      const rows = await db.query<{ edition_hash: string }>('select edition_hash from gridex_ediel_rules.editions')
      expect(rows.rows.map((row) => row.edition_hash)).toEqual([editionHash()])
      const value = await db.query<{ v: number }>(`select (gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',now()))::integer as v`)
      expect(value.rows[0].v).toBe(30)
    })
    for (const statement of [
      `insert into gridex_ediel_rules.editions(edition_hash, edition) values (repeat('a',64), '{}')`,
      `update gridex_ediel_rules.editions set published_at = now()`,
      `delete from gridex_ediel_rules.editions`,
    ]) {
      await as('service_role', () => expect(db.query(statement)).rejects.toThrow(/permission denied/))
    }
  })

  it('en utgåva med överlappande perioder publiceras inte', async () => {
    const edition = {
      editionHash: 'b'.repeat(64),
      schema: 'gridex-ediel-rule-edition-v1',
      regler: {
        'X-1': {
          perioder: [
            { giltigFran: '2026-01-01', giltigTill: '2026-12-31', params: { langd: 1 } },
            { giltigFran: '2026-12-31', giltigTill: null, params: { langd: 2 } },
          ],
        },
      },
    }
    await expect(
      db.query(`insert into gridex_ediel_rules.editions(edition_hash, edition) values ($1, $2::jsonb)`, [edition.editionHash, JSON.stringify(edition)]),
    ).rejects.toThrow('ediel_rule_edition_overlapping_periods')
  })
})

describe('beredskapen kräver att DB-hashen är registrets editionHash', () => {
  it('jämförelsen', () => {
    expect(compareEdielRuleEdition(editionHash()).status).toBe('match')
    expect(compareEdielRuleEdition('c'.repeat(64)).status).toBe('mismatch')
    expect(compareEdielRuleEdition(null).status).toBe('missing')
    expect(compareEdielRuleEdition('inte-en-hash').status).toBe('missing')
  })

  it('läser den gällande utgåvan ur databasen; en nyare utgåva ger avvikelse', async () => {
    expect(await readEdielRuleEditionReadiness()).toMatchObject({ status: 'match', databaseHash: editionHash() })
    await db.exec('begin')
    try {
      const nyare = { ...generator.buildEdition(root), editionHash: 'd'.repeat(64) }
      await db.exec(generator.renderBlock(nyare))
      expect(await readEdielRuleEditionReadiness()).toMatchObject({ status: 'mismatch', databaseHash: 'd'.repeat(64), codeHash: editionHash() })
    } finally {
      await db.exec('rollback')
    }
    expect(await readEdielRuleEditionReadiness()).toMatchObject({ status: 'match' })
  })

  it('ett läsfel ger unavailable, inte match', async () => {
    const saved = io.db
    io.db = null
    try {
      expect((await readEdielRuleEditionReadiness()).status).toBe('unavailable')
    } finally {
      io.db = saved
    }
  })
})
