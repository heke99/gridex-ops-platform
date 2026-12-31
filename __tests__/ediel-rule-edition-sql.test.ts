// ediel-defect: A-KVITTENSKLOCKOR
// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST
// SQL-utgåvan av regelregistret i PGlite: de två riktiga migreringarna körs, och
// gridex_ediel_rules.param() jämförs med param() i TS runt varje periodgräns.
// Tabellen är oföränderlig och kan inte skrivas av klientroller.
// Begränsning: PGlite är inte Supabase. Rollerna anon/authenticated/service_role
// skapas här (service_role med BYPASSRLS som i Supabase). Ingen JWT eller PostgREST.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ db: null as null | { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ v: unknown }> }> } }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: { p_data_hash: string }) => {
      if (name !== 'gridex_ediel_rule_edition_status_v1' || !io.db) return { data: null, error: { message: 'unavailable' } }
      try {
        const result = await io.db.query(`select public.gridex_ediel_rule_edition_status_v1($1) as v`, [args.p_data_hash])
        return { data: result.rows[0]?.v ?? null, error: null }
      } catch (error) {
        return { data: null, error }
      }
    },
  },
}))

import { allRuleIds, editionDataHash, editionHash, getRule, param } from '@/lib/ediel/rules/registry'
import { edielAckDeadlineMinutesAt } from '@/lib/ediel/ackDeadline'
import { compareEdielRuleEdition, readEdielRuleEditionReadiness } from '@/lib/ediel/ruleEditionReadiness'
import { ruleEditionBlock } from './helpers/smodeDb'

const require = createRequire(import.meta.url)
const root = path.resolve(__dirname, '..')
const generator = require('../scripts/generate-ediel-rule-edition-sql.cjs') as {
  checkPublished: (root: string) => string[]
  buildEdition: (root: string) => { editionHash: string; editionDataHash: string; regler: Record<string, unknown> }
  renderBlock: (edition: unknown) => string
  publish: (root: string, target: string) => unknown
  PLACEHOLDER: string
}
const MIGRATIONS = [
  '20261208610000_ediel_rule_editions.sql',
  '20261208610100_ediel_rule_edition_publish.sql',
  '20261208710100_ediel_rule_edition_brp_bortfall.sql',
  '20261208729000_ediel_rule_edition_s3_kundinfo.sql',
  '20261210610000_ediel_rule_edition_s6_regelregister.sql',
  '20261212590000_ediel_rule_edition_s7_s13_faltkatalog.sql',
  '20261213290000_ediel_rule_edition_s8_s10_rest.sql',
  '20261213700000_ediel_rule_edition_regelmatris_v57.sql',
  '20261216000710_ediel_aggregate_sign.sql',
  '20261221200001_ediel_rule_edition_t26_anchor.sql',
  '20261223700300_ediel_rule_edition_z13s_repeat.sql',
  '20261226410000_ediel_rule_edition_agt_retest_window.sql',
  '20261230600000_energy_sharing_v_requests.sql',
  '20261230700000_ediel_rule_edition_termination_notice.sql',
  '20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql',
  '20270120679144_ediel_rule_edition_utilts_agreement.sql',
  '20270120679302_ediel_rule_edition_utilts_header.sql',
]
// Antal publicerade utgåvor: alla migreringar i listan utom den som skapar schemat.
const PUBLICERADE = MIGRATIONS.length - 1
// Migreringen för energidelningen har annat innehåll med eget prov. Här körs bara dess utgåva.
const migration = (name: string) => {
  const sql = readFileSync(path.join(root, 'supabase/migrations', name), 'utf8')
  return name === '20261230600000_energy_sharing_v_requests.sql' ? ruleEditionBlock(sql) : sql
}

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

// Build the same full registry once for both the hash check and the simulated
// newer edition. Keep the readiness test focused on the real SQL transition.
let currentEdition: ReturnType<typeof generator.buildEdition>
beforeAll(() => {
  currentEdition = generator.buildEdition(root)
}, 60_000)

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

// Testerna laddar hela registret, också de cirka 35 000 genererade reglerna.
describe('utgåvan i migreringarna', { timeout: 60_000 }, () => {
  it('den senast publicerade utgåvan är lika med registrets (--check)', () => {
    expect(generator.checkPublished(root)).toEqual([])
    expect(currentEdition).toMatchObject({ editionHash: editionHash(), editionDataHash: editionDataHash() })
  })

  it('samma data med ändrad källtext läggs som en ny rad, men samma utgåva publiceras aldrig två gånger', async () => {
    const { rows } = await db.query<{ edition_data_hash: string; edition_hash: string }>('select edition_data_hash, edition_hash from gridex_ediel_rules.editions order by ordinal')
    expect(rows.at(-1)).toEqual({ edition_data_hash: editionDataHash(), edition_hash: editionHash() })
    // 20261230700000 har samma data som 20261226410000 men en annan källtext.
    const published = (name: string) => /"editionDataHash":"([0-9a-f]{64})","editionHash":"([0-9a-f]{64})"/.exec(migration(name))!.slice(1)
    const [data, source] = published('20261230700000_ediel_rule_edition_termination_notice.sql')
    const [earlierData, earlierSource] = published('20261226410000_ediel_rule_edition_agt_retest_window.sql')
    expect(data).toBe(earlierData)
    expect(source).not.toBe(earlierSource)
    expect(rows.filter((row) => row.edition_data_hash === data).map((row) => row.edition_hash)).toEqual([earlierSource, source])
    const folder = mkdtempSync(path.join(tmpdir(), 'regelutgava-'))
    const target = path.join(folder, 'ny.sql')
    writeFileSync(target, generator.PLACEHOLDER)
    try {
      expect(() => generator.publish(root, target)).toThrow(/redan publicerad/)
      expect(readFileSync(target, 'utf8')).toBe(generator.PLACEHOLDER)
    } finally {
      rmSync(folder, { recursive: true })
    }
  })

  it('databasens gällande utgåva har registrets datahash och källhash', async () => {
    const result = await db.query<{ v: Record<string, unknown> }>('select public.gridex_ediel_rule_edition_status_v1($1) as v', [editionDataHash()])
    expect(result.rows[0].v).toEqual({ currentDataHash: editionDataHash(), currentSourceHash: editionHash(), currentOrdinal: PUBLICERADE, codeOrdinal: PUBLICERADE })
  })

  it('datahashen räknas bara på publicerad data, inte på kommentarer', () => {
    const { editionDataHashOf, editionHashOf, loadRules } = require('../scripts/generate-ediel-rule-index.cjs') as {
      editionDataHashOf: (rules: unknown[]) => string
      editionHashOf: (rules: unknown[], sources: Array<[string, string]>) => string
      loadRules: (root: string) => { entries: Array<{ rule: Record<string, unknown> }>; sources: Array<[string, string]> }
    }
    const { entries, sources } = loadRules(root)
    const rules = entries.map((entry) => entry.rule)
    expect(editionDataHashOf(rules)).toBe(editionDataHash())
    const annanKalltext = sources.map(([file, h]) => [file, file.endsWith('ACK-FRIST-30MIN.ts') ? 'f'.repeat(64) : h] as [string, string])
    expect(editionHashOf(rules, annanKalltext)).not.toBe(editionHash())
    const merMetadata = rules.map((rule) => ({ ...rule, beskrivning: 'annan text', perioder: (rule.perioder as Array<Record<string, unknown>>).map((p) => ({ ...p, matrisId: ['X'] })) }))
    expect(editionDataHashOf(merMetadata)).toBe(editionDataHash())
    const nyLangd = rules.map((rule) => rule.id !== 'ACK-FRIST-30MIN' ? rule
      : { ...rule, perioder: (rule.perioder as Array<Record<string, unknown>>).map((p) => ({ ...p, params: { ...(p.params as object), langd: 31 } })) })
    expect(editionDataHashOf(nyLangd)).not.toBe(editionDataHash())
    const nyTyp = rules.map((rule) => ({ ...rule, utvardering: { typ: 'annan' } }))
    expect(editionDataHashOf(nyTyp)).not.toBe(editionDataHash())
  })

  it('datahashen ändras när ett fält som påverkar beteendet ändras', () => {
    const { editionDataHashOf, loadRules } = require('../scripts/generate-ediel-rule-index.cjs') as {
      editionDataHashOf: (rules: unknown[]) => string
      loadRules: (root: string) => { entries: Array<{ rule: Record<string, unknown> }> }
    }
    const rules = loadRules(root).entries.map((entry) => entry.rule)
    expect(editionDataHashOf(rules)).toBe(editionDataHash())
    type Regel = Record<string, unknown> & { utvardering: Record<string, unknown>; scope: Record<string, unknown>; vidFel: Record<string, unknown> }
    const andringar: Record<string, (rule: Regel) => Regel> = {
      helgflytt: (r) => ({ ...r, helgflytt: r.helgflytt === 'ingen' ? 'sfs1930_173' : 'ingen' }),
      'utvardering.utford': (r) => ({ ...r, utvardering: { ...r.utvardering, utford: 'annat' } }),
      'utvardering.kontroll': (r) => ({ ...r, utvardering: { ...r.utvardering, kontroll: 'annat' } }),
      'utvardering.villkor': (r) => ({ ...r, utvardering: { ...r.utvardering, villkor: [{ falt: 'x', lika: 'y' }] } }),
      'scope.riktning': (r) => ({ ...r, scope: { ...r.scope, riktning: r.scope.riktning === 'skickar' ? 'tar_emot' : 'skickar' } }),
      'scope.roller': (r) => ({ ...r, scope: { ...r.scope, roller: ['DGI'] } }),
      'vidFel.typ': (r) => ({ ...r, vidFel: { ...r.vidFel, typ: 'ERC', kod: '41' } }),
      steg: (r) => ({ ...r, steg: r.steg === 'validering' ? 'kvittens' : 'validering' }),
      kraverBilateral: (r) => ({ ...r, kraverBilateral: !r.kraverBilateral }),
      kategori: (r) => ({ ...r, kategori: r.kategori === 'process' ? 'frist' : 'process' }),
    }
    for (const id of ['ACK-FRIST-30MIN', 'Z04L-FRIST']) {
      for (const [falt, andra] of Object.entries(andringar)) {
        const andrade = rules.map((rule) => (rule.id === id ? andra(rule as Regel) : rule))
        expect(editionDataHashOf(andrade), `${id}: ${falt}`).not.toBe(editionDataHash())
      }
    }
    // Hashen omfattar de genererade reglerna (lib/ediel/rules/generated), cirka 36 000 regler.
  }, 60_000)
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

  // SQL-delmängden: regler med en körbar utvärdering (matrisrad läses inte av SQL, se generate-ediel-rule-index.cjs).
  for (const id of allRuleIds().filter((ruleId) => getRule(ruleId).utvardering.typ !== 'matrisrad')) {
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
          or (n.nspname = 'public' and p.proname = 'gridex_ediel_rule_edition_status_v1') order by p.proname`,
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
    await as(role, () => expect(db.query(`select public.gridex_ediel_rule_edition_status_v1('x')`)).rejects.toThrow(/permission denied/))
    await as(role, () =>
      expect(db.query(`insert into gridex_ediel_rules.editions(edition_data_hash, edition_hash, edition) values (repeat('a',64), repeat('a',64), '{}')`)).rejects.toThrow(/permission denied/),
    )
  })

  it('service_role kan läsa och anropa men inte skriva', async () => {
    await as('service_role', async () => {
      const rows = await db.query<{ edition_hash: string }>('select edition_hash from gridex_ediel_rules.editions')
      expect(rows.rows.map((row) => row.edition_hash).at(-1)).toBe(editionHash())
      expect(rows.rows).toHaveLength(PUBLICERADE)
      const value = await db.query<{ v: number }>(`select (gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',now()))::integer as v`)
      expect(value.rows[0].v).toBe(30)
    })
    for (const statement of [
      `insert into gridex_ediel_rules.editions(edition_data_hash, edition_hash, edition) values (repeat('a',64), repeat('a',64), '{}')`,
      `update gridex_ediel_rules.editions set published_at = now()`,
      `delete from gridex_ediel_rules.editions`,
    ]) {
      await as('service_role', () => expect(db.query(statement)).rejects.toThrow(/permission denied/))
    }
  })

  it('en utgåva med överlappande perioder publiceras inte', async () => {
    const edition = {
      editionHash: 'b'.repeat(64),
      editionDataHash: 'b'.repeat(64),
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
      db.query(`insert into gridex_ediel_rules.editions(edition_data_hash, edition_hash, edition) values ($1, $1, $2::jsonb)`, [edition.editionHash, JSON.stringify(edition)]),
    ).rejects.toThrow('ediel_rule_edition_overlapping_periods')
  })
})

describe('beredskapen kräver att DB:s datahash är registrets editionDataHash', () => {
  const kod = 'a'.repeat(64)
  const db1 = (currentDataHash: string | null, currentOrdinal: number | null, codeOrdinal: number | null) => ({ currentDataHash, currentOrdinal, codeOrdinal })
  const jamfor = (database: ReturnType<typeof db1> | null, publishedDataHash = kod) =>
    compareEdielRuleEdition({ database, codeDataHash: kod, codeSourceHash: 'e'.repeat(64), publishedDataHash })

  it('skiljer på fallen och skriver ut båda hasharna', () => {
    expect(jamfor(db1(kod, 2, 2)).status).toBe('match')
    const saknas = jamfor(db1(null, null, null))
    expect(saknas.status).toBe('database_missing_edition')
    expect(saknas.message).toContain('Kör väntande migreringar')
    const aldre = jamfor(db1('c'.repeat(64), 1, null))
    expect(aldre.status).toBe('database_missing_edition')
    expect(aldre.message).toContain(`Databasens datahash: ${'c'.repeat(64)}`)
    expect(aldre.message).toContain(`Kodens datahash: ${kod}`)
    const nyare = jamfor(db1('c'.repeat(64), 3, 2))
    expect(nyare.status).toBe('database_newer')
    expect(nyare.message).toContain('tillbakarullad')
    const andrad = jamfor(db1(kod, 2, 2), 'b'.repeat(64))
    expect(andrad.status).toBe('code_unpublished_change')
    expect(andrad.message).toContain('generate-ediel-rule-edition-sql.cjs --migration')
    expect(andrad.message).toContain(`Kodens datahash: ${kod}`)
  })

  it('läser den gällande utgåvan ur databasen; en nyare utgåva ger database_newer', async () => {
    expect(await readEdielRuleEditionReadiness()).toMatchObject({ status: 'match', databaseDataHash: editionDataHash() })
    await db.exec('begin')
    try {
      const nyare = { ...currentEdition, editionDataHash: 'd'.repeat(64) }
      await db.exec(generator.renderBlock(nyare))
      expect(await readEdielRuleEditionReadiness()).toMatchObject({ status: 'database_newer', databaseDataHash: 'd'.repeat(64), codeDataHash: editionDataHash() })
    } finally {
      await db.exec('rollback')
    }
    expect(await readEdielRuleEditionReadiness()).toMatchObject({ status: 'match' })
  })

  it('en tom databas ger database_missing_edition', async () => {
    const tom = new PGlite()
    try {
      await tom.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;`)
      await tom.exec(migration(MIGRATIONS[0]))
      const saved = io.db
      io.db = tom
      try {
        expect((await readEdielRuleEditionReadiness()).status).toBe('database_missing_edition')
      } finally {
        io.db = saved
      }
    } finally {
      await tom.close()
    }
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
