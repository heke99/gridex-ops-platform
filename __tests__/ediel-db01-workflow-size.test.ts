import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('keeps the DB01 workflow smaller than the last version accepted before package A', () => {
  // 65203e787 ran successfully at 510935 characters. 1e8c654cb failed before any job started.
  // Leave room for the next schema pins. The archived notes are documentation only.
  const source = readFileSync('.github/workflows/ediel-db01-current-native.yml', 'utf8')
  expect(source.length).toBeLessThan(510935)
  expect(source).toContain('docs/ediel/db01-reviewed-historical-profiles.md')
})
