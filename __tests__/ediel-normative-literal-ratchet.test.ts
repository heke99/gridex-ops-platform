// Ediel correction plan, step 2: ratchet for normative literals in runtime
// TypeScript and a ban on them in new migrations outside generated rule-edition blocks.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

type Counts = { associationCode: number; bpi: number; erc: number; deadlineInterval: number }
const script = path.resolve('scripts/ediel-normative-authority-guard.cjs')
const guard = createRequire(import.meta.url)(script) as {
  scanNormativeLiterals: (root?: string) => string[]
  scanNewMigrationLiterals: (root?: string) => string[]
  countRuntimeLiterals: (root?: string) => { totals: Counts; files: Record<string, Record<string, number>> }
  countLiterals: (text: string) => Counts
  lowerLiteralBaseline: (root?: string) => Counts
  LITERAL_BASELINE_FILE: string
  NEW_MIGRATION_FROM: string
}

// The pinned ceiling. scripts/ediel-normative-literal-baseline.json may not
// exceed it, so the JSON alone cannot raise a count. Lowering the baseline
// needs no change here; raising it does.
const CEILING: Counts = { associationCode: 129, bpi: 91, erc: 73, deadlineInterval: 0 }
const none: Counts = { associationCode: 0, bpi: 0, erc: 0, deadlineInterval: 0 }

function fixture(files: Record<string, string>, counts: Partial<Counts> | null = none) {
  const root = mkdtempSync(path.join(tmpdir(), 'gridex-normative-literals-'))
  const write = (relative: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, relative)), { recursive: true })
    writeFileSync(path.join(root, relative), text)
  }
  for (const [relative, text] of Object.entries(files)) write(relative, text)
  if (counts) write(guard.LITERAL_BASELINE_FILE, JSON.stringify({ counts }))
  return {
    root,
    baseline: () => (JSON.parse(readFileSync(path.join(root, guard.LITERAL_BASELINE_FILE), 'utf8')) as { counts: Counts }).counts,
    done: () => rmSync(root, { recursive: true, force: true }),
  }
}

function scan(files: Record<string, string>, counts: Partial<Counts> | null = none): string[] {
  const f = fixture(files, counts)
  try {
    return guard.scanNormativeLiterals(f.root)
  } finally {
    f.done()
  }
}

// The generator's own renderer, so the fixture is the real published format.
const { renderBlock, dataHashOfPublished } = createRequire(import.meta.url)(path.resolve('scripts/generate-ediel-rule-edition-sql.cjs')) as {
  renderBlock: (edition: Record<string, unknown>) => string
  dataHashOfPublished: (edition: Record<string, unknown>) => string
}
const normative = [{ id: 'X', minuter: 30, bpi: '23-DDQ-PRODAT', unh: 'E2SE6A', text: "ercCode: '41'" }]
// The data hash recomputed from the edition's own data, as the generator writes it.
const hashOf = (regler: unknown, schema = 'gridex-ediel-rule-edition-v1') => dataHashOfPublished({ regler, schema })
const hash = hashOf(normative)
const edition = (regler: unknown, editionDataHash = hashOf(regler), schema = 'gridex-ediel-rule-edition-v1') =>
  renderBlock({ editionDataHash, editionHash: 'b'.repeat(64), regler, schema })
const migration = (stamp: string) => `supabase/migrations/${stamp}_fixture.sql`

describe('literal categories', () => {
  it('counts association codes, BPI codes, ERC codes and deadline intervals', () => {
    expect(guard.countLiterals(`const a = 'PRODAT:D:96B:UN:E2SE6A'; const b = "E2SE7A"; const c = 'E5SE5A'`)).toEqual({ ...none, associationCode: 3 })
    expect(guard.countLiterals(`if (bpi === '23-DDQ-PRODAT' || bpi === "23-DGI-UTILTS") {}`)).toEqual({ ...none, bpi: 2 })
    expect(guard.countLiterals(`x = { ercCode: '41' }; y.ercCode === '100'; raw.includes('ERC+42'); IF erc='40' THEN; jsonb_build_object('ercCode','41'); e->>'ercCode'<>'100'`))
      .toEqual({ ...none, erc: 6 })
    expect(guard.countLiterals(`ack_due_at := received_at + interval '30 minutes';\nfrist := now() + make_interval(days => 3);`)).toEqual({ ...none, deadlineInterval: 2 })
  })

  it('does not count segment names, ordinary dates, technical intervals or computed intervals', () => {
    expect(guard.countLiterals(`['ERC', 'FTX']; const day = '2026-12-31'; const ref = 'E2SE6AB'; erc: string`)).toEqual(none)
    expect(guard.countLiterals(`lease_expires_at := now() + interval '15 minutes';\ndue_at := now() + make_interval(mins => v_minutes);`)).toEqual(none)
  })
})

describe('runtime TypeScript ratchet', () => {
  const owner = { 'lib/ediel/legacy.ts': `export const a = 'E2SE6A'\nexport const b = '23-DDQ-PRODAT'\nexport const c = { ercCode: '41' }` }

  it('passes when the counts equal the baseline', () => {
    expect(scan(owner, { associationCode: 1, bpi: 1, erc: 1, deadlineInterval: 0 })).toEqual([])
  })

  it('fails when a category grows and names the files', () => {
    expect(scan({ ...owner, 'app/new.ts': `export const again = 'E2SE6A' + 'E2SE7A'` }, { associationCode: 1, bpi: 1, erc: 1, deadlineInterval: 0 })).toEqual([
      'normative associationCode literals grew to 3, above the baseline 1; read the value from the rule registry instead. Most occurrences: app/new.ts (2), lib/ediel/legacy.ts (1)',
    ])
  })

  it('fails when a category falls until the baseline is lowered, and lowering never raises a count', () => {
    const f = fixture(owner, { associationCode: 4, bpi: 0, erc: 1, deadlineInterval: 0 })
    try {
      expect(guard.scanNormativeLiterals(f.root)).toEqual([
        'normative associationCode literals fell to 1, below the baseline 4; lower it (--lower-literal-baseline)',
        'normative bpi literals grew to 1, above the baseline 0; read the value from the rule registry instead. Most occurrences: lib/ediel/legacy.ts (1)',
      ])
      expect(guard.lowerLiteralBaseline(f.root)).toEqual({ associationCode: 1, bpi: 0, erc: 1, deadlineInterval: 0 })
      expect(f.baseline()).toEqual({ associationCode: 1, bpi: 0, erc: 1, deadlineInterval: 0 })
      expect(guard.scanNormativeLiterals(f.root)).toEqual([
        'normative bpi literals grew to 1, above the baseline 0; read the value from the rule registry instead. Most occurrences: lib/ediel/legacy.ts (1)',
      ])
    } finally {
      f.done()
    }
  })

  it('counts .cjs and .mjs, and a generated file that is not one of the pinned two', () => {
    expect(scan({
      'lib/worker.cjs': `module.exports = 'E2SE6A'`,
      'lib/tool.mjs': `export const a = '23-DDQ-PRODAT'`,
      'lib/ediel/other.generated.ts': `export const a = { ercCode: '41' }`,
    }, { associationCode: 1, bpi: 1, erc: 1, deadlineInterval: 0 })).toEqual([])
  })

  it('counts .json data under lib, but not the rule registry', () => {
    expect(scan({
      'lib/ediel/catalog.json': `{"unh": "E2SE6A", "bpi": "23-DDQ-PRODAT"}`,
      'lib/ediel/rules/generated/x.json': `{"unh": "E2SE6A"}`,
    }, { associationCode: 1, bpi: 1, erc: 0, deadlineInterval: 0 })).toEqual([])
  })

  it('leaves the rule registry, the pinned generated files, tests and the test centre out of the count', () => {
    expect(scan({
      'lib/ediel/rules/kvittens/X.ts': `export const a = 'E2SE6A'`,
      'lib/ediel/ruleEditionPublished.generated.ts': `export const a = '23-DDQ-PRODAT'`,
      'lib/ediel/__tests__/x.ts': `export const a = 'E2SE6A'`,
      'lib/ediel/x.test.ts': `export const a = { ercCode: '41' }`,
      'lib/ediel/testing/fixture.ts': `export const a = 'E2SE6A'`,
    })).toEqual([])
  })

  it('fails on a missing baseline, a missing or invalid count and an unknown category', () => {
    expect(scan({}, null)).toEqual([`${guard.LITERAL_BASELINE_FILE}: baseline is missing`])
    expect(scan({}, { associationCode: 0, bpi: -1, erc: 0, other: 0 } as Partial<Counts>)).toEqual([
      `${guard.LITERAL_BASELINE_FILE}: bpi must be a non-negative integer`,
      `${guard.LITERAL_BASELINE_FILE}: deadlineInterval must be a non-negative integer`,
      `${guard.LITERAL_BASELINE_FILE}: unknown category other`,
    ])
  })
})

describe('new migrations', () => {
  const literals = [
    `CREATE FUNCTION f() RETURNS text LANGUAGE sql AS $$ SELECT 'E2SE6A' $$;`,
    `SELECT 1 WHERE bpi = '23-DDQ-PRODAT';`,
    `SELECT jsonb_build_object('ercCode','41');`,
    `UPDATE t SET ack_due_at = received_at + interval '30 minutes';`,
  ].join('\n')

  it('rejects every category in a migration stamped at or after the cut-off', () => {
    const file = migration(guard.NEW_MIGRATION_FROM)
    expect(scan({ [file]: literals })).toEqual(['associationCode', 'bpi', 'deadlineInterval', 'erc'].map((category) =>
      `${file}: 1 normative ${category} literal(s) outside a generated rule-edition block; read them from the rule edition (param())`))
  })

  it('does not scan migrations before the cut-off or files that are not stamped migrations', () => {
    expect(scan({ [migration('20261209235959')]: literals, 'supabase/migrations/batch 3.sql': literals, 'supabase/schema.sql': literals })).toEqual([])
  })

  it('skips an applied migration only as its exact bytes and under its own name', () => {
    const file = 'supabase/migrations/20261223100000_last_resort_supply_cases.sql'
    const applied = readFileSync(file, 'utf8')
    const refused = (name: string) => [`${name}: 3 normative deadlineInterval literal(s) outside a generated rule-edition block; read them from the rule edition (param())`]
    expect(scan({ [file]: applied })).toEqual([])
    expect(scan({ [file]: `${applied}\n` })).toEqual(refused(file))
    expect(scan({ [migration('20261223100000')]: applied })).toEqual(refused(migration('20261223100000')))
  })

  it('accepts literals inside a generated rule-edition block and in comment lines', () => {
    const file = migration('20261211000000')
    expect(scan({ [file]: `-- E2SE6A and 23-DDQ-PRODAT are read through param()\n${edition(normative)}\nSELECT gridex_ediel_rules.param('ACK-FRIST-30MIN', 'minuter', now());` })).toEqual([])
  })

  it('accepts the latest published edition migration as generated', () => {
    const published = readFileSync('supabase/migrations/20261208729000_ediel_rule_edition_s3_kundinfo.sql', 'utf8')
    const file = migration('20261211000000')
    expect(scan({ [file]: published })).toEqual([])
  })

  it('does not accept hand-written markers around other SQL', () => {
    const file = migration('20261211000000')
    const all = ['associationCode', 'bpi', 'deadlineInterval', 'erc'].map((category) =>
      `${file}: 1 normative ${category} literal(s) outside a generated rule-edition block; read them from the rule edition (param())`)
    const wrap = (begin: string) => `${begin}\n${literals}\n-- END EDIEL RULE EDITION`
    expect(scan({ [file]: wrap(`-- BEGIN EDIEL RULE EDITION ${hash}`) })).toEqual(all)
    expect(scan({ [file]: wrap('-- BEGIN EDIEL RULE EDITION') })).toEqual(all)
    // The generated INSERT followed by more SQL inside the markers is not a generated block.
    expect(scan({ [file]: edition(normative).replace('\n-- END', `\n${literals}\n-- END`) }).length).toBe(4)
    // Nor is the exact form with a marker hash that is not the edition's own.
    expect(scan({ [file]: edition(normative).replace(`EDITION ${hash}`, `EDITION ${'c'.repeat(64)}`) }).length).toBeGreaterThan(0)
  })

  it('requires the edition schema and a data hash recomputed from the edition data', () => {
    const file = migration('20261211000000')
    // A marker and an inner hash that agree, but not with the data: not generated.
    expect(scan({ [file]: edition(normative, 'a'.repeat(64)) }).length).toBeGreaterThan(0)
    // The right data hash, but another schema: not generated.
    expect(scan({ [file]: edition(normative, hash, 'gridex-ediel-rule-edition-v0') }).length).toBeGreaterThan(0)
  })

  it('only counts a block that starts a line as generated', () => {
    const file = migration('20261211000000')
    expect(scan({ [file]: `SELECT 1; ${edition(normative)}` }).length).toBeGreaterThan(0)
  })

  it('counts deadline intervals in dollar quotes', () => {
    expect(guard.countLiterals(`ack_due_at := received_at + interval $$30 minutes$$;\nfrist := now() + interval $d$3 days$d$;`)).toEqual({ ...none, deadlineInterval: 2 })
  })

  it('still rejects a literal next to a generated block', () => {
    const file = migration('20261211000000')
    expect(scan({ [file]: `${edition(normative)}\nSELECT 'E2SE7A';\n${edition(normative)}` })).toEqual([
      `${file}: 1 normative associationCode literal(s) outside a generated rule-edition block; read them from the rule edition (param())`,
    ])
  })
})

describe('repository', () => {
  it('passes: no category above or below its baseline and no literal in a new migration', () => {
    expect(guard.scanNormativeLiterals(process.cwd())).toEqual([])
  }, 60_000)

  it('keeps the baseline at or below the pinned ceiling', () => {
    const baseline = (JSON.parse(readFileSync(guard.LITERAL_BASELINE_FILE, 'utf8')) as { counts: Counts }).counts
    expect(Object.keys(baseline).sort()).toEqual(Object.keys(CEILING).sort())
    for (const [category, ceiling] of Object.entries(CEILING)) expect(baseline[category as keyof Counts], category).toBeLessThanOrEqual(ceiling)
  })

  it('the command line runs the ratchet together with the authority guard', () => {
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain(`Literals: ${JSON.stringify(guard.countRuntimeLiterals(process.cwd()).totals)}`)
  }, 60_000)
})
