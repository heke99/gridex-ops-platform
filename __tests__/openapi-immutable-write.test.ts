import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const { writeImmutableOpenApi } = createRequire(import.meta.url)('../scripts/lib/write-immutable-openapi.cjs') as {
  writeImmutableOpenApi(file: string, bytes: string): void
}

it('creates pinned documents once, accepts identical bytes and preserves conflicts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gridex-openapi-'))
  try {
    const file = join(dir, 'version.json')
    const bytes = '{"test":"å"}\n'
    writeImmutableOpenApi(file, bytes)
    const created = statSync(file, { bigint: true })
    writeImmutableOpenApi(file, bytes)
    expect(statSync(file, { bigint: true }).mtimeNs).toBe(created.mtimeNs)
    expect(() => writeImmutableOpenApi(file, bytes.trim())).toThrow('Immutable document differs')
    expect(readFileSync(file)).toEqual(Buffer.from(bytes))
    expect(() => writeImmutableOpenApi(join(dir, 'missing', 'version.json'), bytes)).toThrow(/ENOENT/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
