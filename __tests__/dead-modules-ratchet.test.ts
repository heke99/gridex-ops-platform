// Ediel correction plan, step 2: dead-module ratchet (underlag A, section 3). No defect ID exists for dead code.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type Entry = { path: string; reason: string }
type Baseline = { maxEntries?: number; reasons?: Record<string, string>; entries?: Entry[] }
type Exceptions = Record<string, { loader: string; how: string }>
type Check = {
  MAX_ENTRIES_CEILING: number
  RUNTIME_PATH_EXCEPTIONS: Exceptions
  evaluateRuntimeExceptions(root: string, orphans: string[], exceptions?: Exceptions): { failures: string[]; allowed: Set<string> }
  moduleSpecifiers(source: string): string[]
  resolveSpecifier(files: Set<string>, from: string, specifier: string): string | null
  findModulesWithoutImporters(root: string): string[]
  evaluateBaseline(orphans: string[], baseline: Baseline, ceiling?: number): { failures: string[]; stale: Entry[] }
}

const script = resolve('scripts/check-dead-modules.cjs')
const check = createRequire(import.meta.url)(script) as Check

// The pinned exceptions: modules production loads by file path at run time.
// scripts/check-dead-modules.cjs must list exactly these, so a new exception
// needs a reviewed change here as well.
const EXCEPTIONS = ['lib/inbound-mail/manualMailDocumentParserWorker.cjs']
const withoutExceptions = (files: string[]) => files.filter((file) => !EXCEPTIONS.includes(file))

function fixture(files: Record<string, string>, baseline: Baseline, ceiling: number) {
  const dir = mkdtempSync(join(tmpdir(), 'dead-modules-ratchet-'))
  const write = (relative: string, text: string) => {
    mkdirSync(dirname(join(dir, relative)), { recursive: true })
    writeFileSync(join(dir, relative), text)
  }
  // CI preloads this relative boundary for every node child; keep it resolvable from the temp cwd.
  mkdirSync(join(dir, 'scripts', 'lib'), { recursive: true })
  copyFileSync(resolve('scripts/lib/unit-loopback-network-boundary.cjs'), join(dir, 'scripts', 'lib', 'unit-loopback-network-boundary.cjs'))
  // The script's run-time path exceptions must hold in every tree it checks.
  const loaders = Object.entries(check.RUNTIME_PATH_EXCEPTIONS).map(([file, { loader }]) => {
    write(file, 'module.exports = 1')
    write(loader, `export const path = '${file}'`)
    return `import '@/${loader}'`
  })
  write('app/runtime-path-loaders.ts', loaders.join('\n'))
  for (const [relative, text] of Object.entries(files)) write(relative, text)
  // The ceiling is read from scripts/check-dead-modules.cjs under the cwd.
  write('scripts/check-dead-modules.cjs', readFileSync(script, 'utf8')
    .replace(/^const MAX_ENTRIES_CEILING = \d+$/m, `const MAX_ENTRIES_CEILING = ${ceiling}`))
  write('scripts/dead-modules-baseline.json', JSON.stringify(baseline))
  return {
    dir,
    // The repository script runs with the fixture as cwd, so it resolves typescript from the repository.
    run: (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' }),
    baseline: () => JSON.parse(readFileSync(join(dir, 'scripts', 'dead-modules-baseline.json'), 'utf8')) as Baseline,
    ceiling: () => /^const MAX_ENTRIES_CEILING = (\d+)$/m.exec(readFileSync(join(dir, 'scripts', 'check-dead-modules.cjs'), 'utf8'))?.[1],
  }
}

describe('importer detection', () => {
  it('counts static, re-export, dynamic, require, mock and URL loads, but not text reads or comments', () => {
    const files: Record<string, string> = {
      'lib/a.ts': 'export const a = 1',
      'lib/b.ts': 'export const b = 1',
      'lib/c/index.ts': 'export const c = 1',
      'lib/d.ts': 'export const d = 1',
      'lib/e.cjs': 'module.exports = 1',
      'lib/f.ts': 'export const f = 1',
      'lib/g.ts': 'export const g = 1',
      'lib/h.ts': 'export const h = 1',
      'lib/worker.cjs': 'module.exports = 1',
      'lib/only-read.ts': 'export const r = 1',
      'lib/only-comment.ts': 'export const k = 1',
      'lib/types.d.ts': 'declare const t: number',
      'lib/self.ts': "import { s } from './self'\nexport const s = 1",
      'app/page.tsx': "import { a } from '@/lib/a'\nexport { b } from '../lib/b'\nexport default a",
      'app/route.ts': "export async function GET() { return import('@/lib/c') }",
      'scripts/tool.cjs': "require('../lib/d.js'); require.resolve('../lib/e.cjs')",
      '__tests__/x.test.ts': "vi.mock('@/lib/f', () => ({}))\nimport('@/lib/g.ts')\nconst u = new URL('../lib/worker.cjs', import.meta.url)",
      '__tests__/y.test.ts': "import type { H } from '@/lib/h'\nreadFileSync('lib/only-read.ts')\n// import '@/lib/only-comment'",
    }
    const f = fixture(files, { maxEntries: 0, entries: [] }, 0)
    try {
      expect(withoutExceptions(check.findModulesWithoutImporters(f.dir))).toEqual(['lib/only-comment.ts', 'lib/only-read.ts', 'lib/self.ts'])
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  })

  it('resolves the alias, relative paths, .js for .ts and index files, and ignores packages', () => {
    const files = new Set(['lib/x.ts', 'lib/y/index.tsx', 'lib/z.mjs', 'app/page.tsx'])
    expect(check.resolveSpecifier(files, 'app/page.tsx', '@/lib/x')).toBe('lib/x.ts')
    expect(check.resolveSpecifier(files, 'app/page.tsx', '../lib/x.js')).toBe('lib/x.ts')
    expect(check.resolveSpecifier(files, 'lib/x.ts', './y')).toBe('lib/y/index.tsx')
    expect(check.resolveSpecifier(files, 'lib/x.ts', './z.mjs')).toBe('lib/z.mjs')
    expect(check.resolveSpecifier(files, 'lib/x.ts', 'zod')).toBeNull()
    expect(check.resolveSpecifier(files, 'lib/x.ts', './missing')).toBeNull()
  })
})

describe('baseline', () => {
  const entry = (path: string, reason = 'source_text_reference'): Entry => ({ path, reason })

  it('fails on a new module without importers, unknown reasons, duplicates and stale entries', () => {
    const baseline = { maxEntries: 4, entries: [entry('lib/a.ts'), entry('lib/b.ts', 'custom_bypass'), entry('lib/gone.ts'), entry('lib/gone.ts')] }
    expect(check.evaluateBaseline(['lib/a.ts', 'lib/b.ts', 'lib/new.ts'], baseline, 4).failures).toEqual([
      'baseline entry lib/b.ts has unknown reason "custom_bypass"',
      'duplicate baseline entry lib/gone.ts',
      'new module without importers: lib/new.ts; import it or delete it',
      'stale baseline entry lib/gone.ts is imported or gone; remove it (--prune)',
      'stale baseline entry lib/gone.ts is imported or gone; remove it (--prune)',
    ])
  })

  it('requires maxEntries to equal the entries and the script ceiling, so the JSON alone cannot raise it', () => {
    const entries = (n: number) => Array.from({ length: n }, (_, i) => entry(`lib/m${i}.ts`))
    const orphans = (n: number) => Array.from({ length: n }, (_, i) => `lib/m${i}.ts`)
    expect(check.evaluateBaseline(orphans(2), { maxEntries: 2, entries: entries(2) }, 2).failures).toEqual([])
    expect(check.evaluateBaseline(orphans(3), { maxEntries: 3, entries: entries(3) }, 2).failures)
      .toEqual(['maxEntries 3 must equal MAX_ENTRIES_CEILING 2 in scripts/check-dead-modules.cjs'])
    expect(check.evaluateBaseline(orphans(3), { maxEntries: 2, entries: entries(3) }, 2).failures)
      .toEqual(['baseline grew to 3, above maxEntries 2'])
    expect(check.evaluateBaseline(orphans(1), { maxEntries: 2, entries: entries(1) }, 2).failures)
      .toEqual(['maxEntries 2 is above the 1 listed modules; lower it (--prune)'])
    expect(check.evaluateBaseline([], { entries: [] }, 0).failures).toEqual(['maxEntries must be a non-negative integer'])
  })
})

describe('run-time path exceptions', () => {
  const worker = 'lib/worker.cjs'
  const exceptions = { [worker]: { loader: 'lib/loader.ts', how: 'worker thread' } }
  const tree = (files: Record<string, string>) => {
    const f = fixture(files, { maxEntries: 0, entries: [] }, 0)
    try {
      return check.evaluateRuntimeExceptions(f.dir, check.findModulesWithoutImporters(f.dir), exceptions)
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  }
  const loader = { 'lib/loader.ts': `new Worker(join(process.cwd(), '${worker}'))`, 'app/page.ts': "import '@/lib/loader'" }

  it('allows a module its loader names by path', () => {
    const result = tree({ [worker]: 'module.exports = 1', ...loader })
    expect(result.failures).toEqual([])
    expect([...result.allowed]).toEqual([worker])
  })

  it('fails when the loader no longer names the path or is gone', () => {
    const expected = [`run-time path exception ${worker} is no longer loaded by lib/loader.ts; delete the module and the exception`]
    expect(tree({ [worker]: 'module.exports = 1', 'lib/loader.ts': 'export {}', 'app/page.ts': "import '@/lib/loader'" }))
      .toEqual({ failures: expected, allowed: new Set() })
    expect(tree({ [worker]: 'module.exports = 1' })).toEqual({ failures: expected, allowed: new Set() })
  })

  it('fails when the module is gone, has an importer or lies outside lib/', () => {
    expect(tree(loader).failures).toEqual([`run-time path exception ${worker} is gone; remove the exception`])
    expect(tree({ [worker]: 'module.exports = 1', ...loader, 'app/other.ts': "require('../lib/worker.cjs')" }).failures)
      .toEqual([`run-time path exception ${worker} has an importer; remove the exception`])
    expect(check.evaluateRuntimeExceptions('.', [], { 'scripts/x.cjs': { loader: 'lib/loader.ts', how: '' } }).failures)
      .toEqual(['run-time path exception scripts/x.cjs is not a module under lib/'])
  })

  it('the command fails when a listed exception is not loaded by its loader', () => {
    const [listed, { loader: listedLoader }] = Object.entries(check.RUNTIME_PATH_EXCEPTIONS)[0]
    const f = fixture({ [listedLoader]: 'export {}' }, { maxEntries: 0, entries: [] }, 0)
    try {
      const result = f.run()
      expect(result.status).toBe(1)
      expect(result.stderr).toContain(`run-time path exception ${listed} is no longer loaded by ${listedLoader}`)
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('command line', () => {
  const files = {
    'lib/used.ts': 'export const used = 1',
    'lib/listed.ts': 'export const listed = 1',
    'app/page.tsx': "import { used } from '@/lib/used'\nexport default used",
  }
  const listed = { maxEntries: 1, entries: [{ path: 'lib/listed.ts', reason: 'source_text_reference' }] }

  it('passes when every module without importers is listed', () => {
    const f = fixture(files, listed, 1)
    try {
      const result = f.run()
      expect(result.stderr).toBe('')
      expect(result.status).toBe(0)
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('ignores untracked files when git lists the tree', () => {
    const f = fixture(files, listed, 1)
    try {
      const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: f.dir, encoding: 'utf8' })
      expect(git('init', '-q').status).toBe(0)
      expect(git('add', '-A').status).toBe(0)
      expect(git('commit', '-q', '-m', 'fixture').status).toBe(0)
      writeFileSync(join(f.dir, 'lib', 'untracked.ts'), 'export const local = 1')
      expect(withoutExceptions(check.findModulesWithoutImporters(f.dir))).toEqual(['lib/listed.ts'])
      const result = f.run()
      expect(result.stderr).toBe('')
      expect(result.status).toBe(0)
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('fails on a new lib module without importers', () => {
    const f = fixture({ ...files, 'lib/orphan.ts': 'export const orphan = 1' }, listed, 1)
    try {
      const result = f.run()
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('new module without importers: lib/orphan.ts')
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('--prune only removes entries that gained an importer or are gone, lowers the JSON and the ceiling, and never adds one', () => {
    const f = fixture({ ...files, 'lib/orphan.ts': 'export const orphan = 1', 'app/other.ts': "import '@/lib/listed'" },
      { maxEntries: 2, entries: [...listed.entries, { path: 'lib/deleted.ts', reason: 'locked_evidence' }] }, 2)
    try {
      const before = f.run()
      expect(before.status).toBe(1)
      expect(before.stderr).toContain('stale baseline entry lib/listed.ts')
      expect(before.stderr).toContain('stale baseline entry lib/deleted.ts')

      expect(f.run('--prune').status).toBe(0)
      expect(f.baseline()).toEqual({ maxEntries: 0, entries: [] })
      expect(f.ceiling()).toBe('0')
      const after = f.run()
      expect(after.status).toBe(1)
      expect(after.stderr).toContain('new module without importers: lib/orphan.ts')
      expect(after.stderr).not.toContain('stale baseline entry')
      expect(after.stderr).not.toContain('maxEntries')
    } finally {
      rmSync(f.dir, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('repository', () => {
  it('passes: the only lib modules without importers are documented run-time path exceptions', () => {
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  }, 60_000)

  it('keeps the baseline empty and the exceptions pinned and real', () => {
    const baseline = JSON.parse(readFileSync('scripts/dead-modules-baseline.json', 'utf8')) as Baseline
    expect(baseline.entries).toEqual([])
    expect(baseline.maxEntries).toBe(0)
    expect(check.MAX_ENTRIES_CEILING).toBe(0)
    expect(Object.keys(check.RUNTIME_PATH_EXCEPTIONS)).toEqual(EXCEPTIONS)
    const withoutImporters = check.findModulesWithoutImporters('.')
    expect(withoutImporters).toEqual(EXCEPTIONS)
    expect(check.evaluateRuntimeExceptions('.', withoutImporters)).toEqual({ failures: [], allowed: new Set(EXCEPTIONS) })
    for (const path of EXCEPTIONS) expect(existsSync(path), path).toBe(true)
  }, 60_000)
})
