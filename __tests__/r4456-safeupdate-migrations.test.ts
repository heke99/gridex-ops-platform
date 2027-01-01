import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Supabase nekar DELETE och UPDATE utan WHERE i alla anrop genom API:et, även inne i databasfunktioner (21000).
 * PGlite har inte spärren, så felet syns annars först mot den riktiga databasen. */
const directory = join(process.cwd(), 'supabase/migrations')
const FROM = '20270120646001'

const literal = /'((?:[^']|'')*)'/g

/** WHERE måste stå på satsens egen nivå. En underfråga med WHERE hjälper inte. */
function statements(code: string): string[] {
  const found: string[] = []
  for (const match of code.matchAll(/\bdelete\s+from\s+|(?<!\bdo\s+)(?<!\bfor\s+)(?<!\bno\s+key\s+)\bupdate\s+(?!of\b|on\b|or\b|set\b)(?:only\s+)?[\w."%]+(?:\s+(?:as\s+)?(?!set\b)\w+)?\s+set\b/gi)) {
    let depth = 0, end = match.index
    for (; end < code.length && depth >= 0 && !(depth === 0 && code[end] === ';'); end++) depth += code[end] === '(' ? 1 : code[end] === ')' ? -1 : 0
    let own = code.slice(match.index, end)
    for (let before = ''; before !== own;) { before = own; own = own.replace(/\([^()]*\)/g, ' ') }
    if (!/\bwhere\b/i.test(own)) found.push(own.replace(/\s+/g, ' '))
  }
  return found
}

/** Även satser i EXECUTE och format() läses. En ersättningstext som bara är början på en sats räknas inte. */
function unqualified(sql: string): string[] {
  const code = sql.replace(/--[^\n]*/g, '')
  const executed = [...code.matchAll(/\bexecute\s+(?:format\s*\(\s*)?'((?:[^']|'')*)'/gi)].map(match => match[1].replaceAll("''", "'"))
  return [code.replace(literal, "''"), ...executed.map(text => text.replace(literal, "''"))].flatMap(statements)
}

/** Två migreringar byter text i en befintlig funktion. Den nya texten slutar mitt i en sats, och resten med WHERE
 * står kvar i funktionen. Därför läses den färdiga satsen i databasbilden. */
const FRAGMENTS = [
  { file: '20270120679320_e66_review_saved_with_decision.sql',
    ends: 'UPDATE gridex_e66_intake.point_deliveries d SET completed_at=clock_timestamp(),completed_by=p_actor' },
  { file: '20270120679550_tenant_lifecycle_reactivation.sql', ends: 'delete from auth.sessions session' },
]
const withoutFragments = (file: string, sql: string) => FRAGMENTS.filter(fragment => fragment.file === file)
  .reduce((text, { ends }) => text.replace(`${ends}$b$)`, '$b$)'), sql)

describe('databasändringar i samling 15', () => {
  it('känner igen satser utan villkor', () => {
    expect(unqualified('DELETE FROM a.b RETURNING id INTO x; UPDATE a.b t SET c = 1; DELETE FROM a WHERE b; UPDATE a SET b = 1 WHERE c;')).toHaveLength(2)
    expect(unqualified("INSERT INTO a VALUES (1) ON CONFLICT (id) DO UPDATE SET b = 1; SELECT 1 FROM a FOR UPDATE; -- delete from a;\n")).toEqual([])
  })
  it.each([
    "EXECUTE 'DELETE FROM a.b';", "EXECUTE format('UPDATE %I SET c = 1', x);",
    'WITH x AS (DELETE FROM a RETURNING id) SELECT id FROM x WHERE id > 1;', 'UPDATE a SET b = (SELECT 1 FROM c WHERE d);', 'DELETE FROM a',
  ])('hittar satsen i %s', sql => { expect(unqualified(sql)).toHaveLength(1) })
  it.each(FRAGMENTS)('hela satsen från $file har WHERE i databasen', ({ file, ends }) => {
    expect(readFileSync(join(directory, file), 'utf8').split(`${ends}$b$)`)).toHaveLength(2)
    const rest = readFileSync('supabase/schema.sql', 'utf8').split(ends).slice(1)
    expect(rest.length).toBeGreaterThan(0)
    for (const text of rest) expect(text).toMatch(/^\s+where\b/i)
  })
  it('ändrar eller tar aldrig bort rader utan WHERE', () => {
    const files = readdirSync(directory).filter(file => file.endsWith('.sql') && file.slice(0, 14) >= FROM)
    expect(files.length).toBeGreaterThan(20)
    expect(files.flatMap(file => unqualified(withoutFragments(file, readFileSync(join(directory, file), 'utf8'))).map(statement => `${file}: ${statement.slice(0, 120)}`))).toEqual([])
  })
})
