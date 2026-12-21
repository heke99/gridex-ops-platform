import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// Check the same bytes as the native producers before starting Supabase.
// An updated fixture must never replace the digest of the original evidence.
it.each([
  ['053', 'null-zero', 'c932a8a8a36120462c80a15cfa0bde62bd2ae7f0646eaffd742d20ef566fbd33'],
  ['054', 'storage-failure', '36f09b56f4ee75684b318c48f8e347fb3c20f5cf14378726c99b38ae5a3ab545'],
])('SC%s qualifies the current UTILTS test and config separately from the original', (id, scenario, original) => {
  const workflow = readFileSync('.github/workflows/ediel-sc' + id + '-native.yml', 'utf8')
  const stem = 'scripts/ediel-sc-' + id + '-' + scenario + '-native'
  const table = workflow.match(/frozen_native = \{([^}]+)\}/)?.[1] ?? ''
  const entries = Array.from(table.matchAll(/'([^']+)': '([a-f0-9]{64})'/g), ([, path, digest]) => [path, digest])
  expect(entries).toHaveLength(2)
  for (const suffix of ['.test.ts', '.config.ts']) {
    const path = stem + suffix
    const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex')
    expect(Object.fromEntries(entries)[path]).toBe(sha256)
  }
  const history = workflow.match(/'original_native_source_sha256': \{\*\*frozen_native,\s*'([^']+)': '([a-f0-9]{64})'\}/)
  expect(history?.slice(1)).toEqual([stem + '.test.ts', original])
})
