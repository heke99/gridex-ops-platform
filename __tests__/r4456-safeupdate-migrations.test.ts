import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Supabase nekar DELETE och UPDATE utan WHERE i alla anrop genom API:et, även inne i databasfunktioner (21000).
 * PGlite har inte spärren, så felet syns annars först mot den riktiga databasen. */
const directory = join(process.cwd(), 'supabase/migrations')
const FROM = '20270120646001'

function unqualified(sql: string): string[] {
  const code = sql.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''")
  const statements = [
    ...code.matchAll(/\bdelete\s+from\s+[^;]*;/gi),
    ...code.matchAll(/(?<!\bdo\s)(?<!\bfor\s)(?<!\bno\skey\s)\bupdate\s+(?!of\b|on\b|or\b|set\b)(?:only\s+)?[\w."]+(?:\s+(?:as\s+)?(?!set\b)\w+)?\s+set\b[^;]*;/gi),
  ]
  return statements.map(match => match[0].replace(/\s+/g, ' ')).filter(statement => !/\bwhere\b/i.test(statement))
}

describe('databasändringar i samling 15', () => {
  it('känner igen satser utan villkor', () => {
    expect(unqualified('DELETE FROM a.b RETURNING id INTO x; UPDATE a.b t SET c = 1; DELETE FROM a WHERE b; UPDATE a SET b = 1 WHERE c;')).toHaveLength(2)
    expect(unqualified("INSERT INTO a VALUES (1) ON CONFLICT (id) DO UPDATE SET b = 1; SELECT 1 FROM a FOR UPDATE; -- delete from a;\n")).toEqual([])
  })
  it('ändrar eller tar aldrig bort rader utan WHERE', () => {
    const files = readdirSync(directory).filter(file => file.endsWith('.sql') && file.slice(0, 14) >= FROM)
    expect(files.length).toBeGreaterThan(20)
    expect(files.flatMap(file => unqualified(readFileSync(join(directory, file), 'utf8')).map(statement => `${file}: ${statement.slice(0, 120)}`))).toEqual([])
  })
})
