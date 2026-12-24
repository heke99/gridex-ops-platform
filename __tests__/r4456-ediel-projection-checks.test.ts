// r4456: 12.11. Verify both original publications with the real projection scripts.
// The Swedish 25-A-5 edition supersedes the earlier unextended ACK publication.
import {createRequire} from 'node:module'
import {runInNewContext} from 'node:vm'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, dirname, resolve} from 'node:path'
import {expect, it} from 'vitest'

for (const [script, migration, flags, expected, invalid] of [
  ['unused-unh', '20261001053253_ediel_source_owned_unused_unh_elements', [], 'Unused UNH native projection matches', 'Unused UNH provenance invalid'],
  ['native-ack-guide', '20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions', ['--current-swedish-utilts'], 'Native ACK guide source projection matches', 'Native ACK guide input provenance hash invalid'],
] as const) {
  it(script + ' verifies the published data and refuses a changed edition hash', () => {
    const path = 'supabase/migrations/' + migration + '.sql'
    const filename = resolve('scripts/generate-ediel-' + script + '-projection.cjs')
    const run = (file:string) => {
      const log:string[] = []
      runInNewContext(readFileSync(filename,'utf8'), {
        require:createRequire(filename), __filename:filename, __dirname:dirname(filename),
        process:{argv:[process.execPath, filename, ...flags, '--check', '--migration', file]},
        console:{log:(line:string) => log.push(line)},
      }, {filename, timeout:60_000})
      return log.join('\n')
    }
    const original = readFileSync(path, 'utf8')
    expect(run(path)).toContain(expected)
    expect(readFileSync(path, 'utf8')).toBe(original)

    const dir = mkdtempSync(join(tmpdir(), 'ediel-projection-'))
    try {
      const bad = join(dir, 'invalid.sql')
      const changed = original.replace(/"sourceVersion":"[0-9a-f]{64}"/g, '"sourceVersion":"' + '0'.repeat(64) + '"')
      expect(changed).not.toBe(original)
      writeFileSync(bad, changed)
      expect(() => run(bad)).toThrow(invalid)
      expect(readFileSync(bad, 'utf8')).toBe(changed)
    } finally {
      rmSync(dir, {recursive:true,force:true})
    }
  }, 130_000)
}
