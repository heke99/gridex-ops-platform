import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Hela provsviten körs i fyra delar. Proven kör de riktiga skripten i en liten egen kodbas.
const receipt = 'scripts/gridex-ci-ordinary-unit-receipt.cjs', complete = 'scripts/gridex-ci-coverage-parts-complete.cjs'
const names = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => `__tests__/${name}.test.ts`)
let root = ''
const at = (...parts: string[]) => path.join(root, ...parts)
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const environment = (job?: string, attempt = '1') => {
  const env: NodeJS.ProcessEnv = { ...process.env, CI: 'true' }
  for (const name of ['GITHUB_ACTIONS', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'GITHUB_JOB']) delete env[name]
  return job ? { ...env, GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: attempt, GITHUB_JOB: job } : env
}
const node = (args: string[], env = environment()) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 60_000, env })
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Gridex CI fixture', '-c', 'user.email=fixture@example.test', ...args], { cwd: root, stdio: 'pipe', timeout: 5_000 })
const part = (index: number, target = 'parts') => {
  rmSync(at('e2e-artifacts/ordinary-unit'), { recursive: true, force: true })
  const result = node([receipt, `--part=${index}/4`], environment('ordinary-unit-part'))
  cpSync(at('e2e-artifacts/ordinary-unit'), at('e2e-artifacts', target, `part-${index}`), { recursive: true })
  return result
}
const merge = (directory: string, job = 'quality-release-gates', attempt = '1') => {
  rmSync(at('e2e-artifacts/ordinary-unit'), { recursive: true, force: true })
  const result = node([receipt, `--merge=e2e-artifacts/${directory}`], environment(job, attempt))
  return { status: result.status, execution: json(at('e2e-artifacts/ordinary-unit/execution.json')) }
}
const variant = (name: string, change: (directory: string) => void) => {
  cpSync(at('e2e-artifacts/parts'), at('e2e-artifacts', name), { recursive: true })
  change(at('e2e-artifacts', name))
  return merge(name)
}
const edit = (file: string, change: (value: Record<string, unknown>) => void) => { const value = json(file); change(value); writeFileSync(file, JSON.stringify(value)) }

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'gridex-suite-parts-'))
  mkdirSync(at('scripts/lib'), { recursive: true })
  mkdirSync(at('__tests__'))
  mkdirSync(at('lib'))
  for (const file of [receipt, complete, 'scripts/lib/vitest-file-receipt.ts', 'scripts/lib/unit-loopback-network-boundary.cjs']) copyFileSync(path.resolve(file), at(file))
  symlinkSync(path.resolve('node_modules'), at('node_modules'), 'junction')
  writeFileSync(at('.gitignore'), 'node_modules\ne2e-artifacts\ncoverage\n')
  writeFileSync(at('package.json'), '{"private":true,"scripts":{"test":"vitest run"}}')
  for (const [index, name] of names.entries()) {
    writeFileSync(at(`lib/m${index}.ts`), `export const value = () => ${index}\nexport const unused = () => 'never'\n`)
    writeFileSync(at(name), `import { expect, it } from 'vitest'\nimport { value } from '../lib/m${index}'\nit('case ${index}', () => expect(value()).toBe(${index}))\n`)
  }
  writeFileSync(at('vitest.config.ts'), `
    import { defineConfig } from 'vitest/config'
    import { VitestFileReceiptReporter } from './scripts/lib/vitest-file-receipt'
    export default defineConfig({ cacheDir: 'e2e-artifacts/vite-cache', test: { include: ['__tests__/**/*.test.ts'],
      reporters: ['default', new VitestFileReceiptReporter()],
      coverage: { provider: 'v8', reporter: ['json-summary'], reportsDirectory: 'coverage', reportOnFailure: true, thresholds: { functions: 50 } } } })
  `)
  git('init', '--quiet')
  git('add', '.')
  git('commit', '--quiet', '-m', 'Synthetic suite')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('vanliga prov i fyra delar', () => {
  it('delarna kör varje fil en gång och sammanslagningen godkänner bara hela listan', () => {
    for (const index of [1, 2, 3, 4]) { const result = part(index); expect(result.status, result.stdout + result.stderr).toBe(0) }
    const files = [1, 2, 3, 4].map(index => json(at(`e2e-artifacts/parts/part-${index}/execution.json`)).expectedFiles as string[])
    expect(files.every(list => list.length >= 1)).toBe(true)
    expect(files.flat().sort()).toEqual(names)

    const { status, execution } = merge('parts')
    expect(status).toBe(0)
    expect(execution).toMatchObject({ schema: 'gridex-ordinary-unit-execution-v1', state: 'complete', reason: 'parts_verified', result: 'passed', processExit: 0, expectedFiles: names })
    expect(execution.parts.map((row: { index: number }) => row.index)).toEqual([1, 2, 3, 4])
    expect(readdirSync(at('e2e-artifacts/ordinary-unit'))).toHaveLength(9)
    // Omkörning av bara de röda jobben behåller godkända delar från ett tidigare försök, men aldrig från ett senare.
    expect(merge('parts', 'quality-release-gates', '2').status).toBe(0)
    expect(merge('parts', 'verify')).toMatchObject({ status: 1, execution: { state: 'incomplete' } })
  }, 120_000)

  it('en saknad, dubblerad, avbruten, ändrad eller främmande del godkänns aldrig', () => {
    const first = (directory: string) => path.join(directory, 'part-1/execution.json')
    const refused = (reason: string) => ({ status: 1, execution: { state: 'incomplete', result: null, reason } })
    expect(variant('missing', d => rmSync(path.join(d, 'part-3'), { recursive: true }))).toMatchObject(refused('part_missing'))
    expect(variant('repeated', d => { rmSync(path.join(d, 'part-3'), { recursive: true }); cpSync(path.join(d, 'part-1'), path.join(d, 'part-3'), { recursive: true }) })).toMatchObject(refused('part_identity'))
    expect(variant('interrupted', d => edit(first(d), value => { value.state = 'incomplete'; value.processExit = null }))).toMatchObject(refused('part_not_passed'))
    expect(variant('failed', d => edit(first(d), value => { value.result = 'failed'; value.processExit = 1 }))).toMatchObject(refused('part_not_passed'))
    expect(variant('fewer', d => edit(first(d), value => { value.expectedFiles = [] }))).toMatchObject(refused('part_files'))
    expect(variant('foreign', d => edit(first(d), value => { value.workflowJob = { runId: '124', runAttempt: '1', job: 'ordinary-unit-part' } }))).toMatchObject(refused('part_job'))
    expect(variant('later', d => edit(first(d), value => { value.workflowJob = { runId: '123', runAttempt: '2', job: 'ordinary-unit-part' } }))).toMatchObject(refused('part_job'))
    expect(variant('source', d => edit(first(d), value => { value.source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40) } }))).toMatchObject(refused('part_source'))
    expect(variant('receipt', d => {
      const file = readdirSync(path.join(d, 'part-1')).find(name => name.startsWith('vitest-file-receipt-'))!
      edit(path.join(d, 'part-1', file), value => { (value.files as { status: string }[])[0].status = 'skipped' })
    })).toMatchObject(refused('part_receipt'))
  }, 120_000)

  it('okända lägen körs inte', () => {
    for (const mode of ['--part=5/4', '--part=0/4', '--part=1/3', '--all']) expect(node([receipt, mode], environment('ordinary-unit-part')).status).toBe(1)
  }, 60_000)
})

describe('täckning i fyra delar', () => {
  const vitest = 'node_modules/vitest/vitest.mjs'
  const zero = ['statements', 'branches', 'functions', 'lines'].map(name => `--coverage.thresholds.${name}=0`)
  const mergeCoverage = (...more: string[]) => node([vitest, 'run', '--coverage', '--merge-reports=e2e-artifacts/coverage-parts', '--reporter=default', '--reporter=junit', '--outputFile=coverage/ediel-unit-junit.xml', ...more])

  it('sammanslagningen ger samma täckning som en enda körning och prövar gränsen på helheten', () => {
    node([vitest, 'run', '--coverage', '--reporter=default'])
    const whole = json(at('coverage/coverage-summary.json')).total
    expect(whole.functions).toMatchObject({ total: 12, covered: 6, pct: 50 })
    for (const index of [1, 2, 3, 4]) {
      const result = node([vitest, 'run', '--coverage', `--shard=${index}/4`, '--reporter=default', '--reporter=blob', `--outputFile.blob=e2e-artifacts/coverage-parts/blob-${index}.json`, ...zero])
      expect(result.status, result.stdout + result.stderr).toBe(0)
    }
    expect(mergeCoverage().status).toBe(0)
    expect(json(at('coverage/coverage-summary.json')).total).toEqual(whole)
    expect(node([complete]).status).toBe(0)
    // Gränsen gäller på det sammanslagna resultatet.
    const under = mergeCoverage('--coverage.thresholds.functions=51')
    expect(under.status).toBe(1)
    expect(under.stderr + under.stdout).toContain('does not meet global threshold (51%)')
  }, 180_000)

  it('en del som saknas stoppas av fillistan', () => {
    rmSync(at('e2e-artifacts/coverage-parts/blob-2.json'))
    mergeCoverage()
    const result = node([complete])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('"missing":["__tests__/')
  }, 60_000)
})

describe('arbetsflödena', () => {
  type Job = { needs?: string[]; if?: string; strategy?: { 'fail-fast': boolean; matrix: { part: number[] } }; steps: { name?: string; run?: string; env?: Record<string, string> }[] }
  const yaml = createRequire(import.meta.url)('js-yaml') as { load(value: string): { jobs: Record<string, Job> } }
  const jobs = (file: string) => yaml.load(readFileSync(path.resolve('.github/workflows', file), 'utf8')).jobs
  it.each([['ops-hardening.yml', 'ordinary-unit-part', 'quality-release-gates', [1, 2, 3, 4]], ['full-e2e.yml', 'coverage-part', 'coverage', [1, 2, 3, 4, 5, 6]]] as const)('%s: en del som inte är grön gör samlingsjobbet rött', (file, parts, whole, part) => {
    const all = jobs(file)
    expect(all[parts].strategy).toEqual({ 'fail-fast': false, matrix: { part } })
    // Nämnaren måste följa antalet delar, annars körs aldrig den sista biten.
    expect(all[parts].steps.filter(step => step.run?.includes(`\${{ matrix.part }}/${part.length}`))).toHaveLength(1)
    expect(all[whole].needs).toEqual([parts])
    // Utan villkoret hoppas jobbet över när en del är röd, och ett överhoppat jobb räknas inte som rött.
    expect(all[whole].if).toContain('!cancelled()')
    const gate = all[whole].steps.find(step => step.env?.PARTS_RESULT)!
    expect(gate.env!.PARTS_RESULT).toBe(`\${{ needs.${parts}.result }}`)
    expect(gate.run).toContain('[[ "$PARTS_RESULT" == success ]] ||')
    for (const step of [...all[parts].steps, ...all[whole].steps]) expect(step).not.toHaveProperty('continue-on-error')
  })
  it('certifikatet beror fortfarande på täckningen, och gränserna nollas bara i delarna', () => {
    const all = jobs('full-e2e.yml')
    expect(all['pr-certificate'].needs).toEqual(['smoke', 'coverage'])
    expect(JSON.stringify(all.coverage)).not.toContain('thresholds')
    expect(JSON.stringify(all.coverage)).toContain('scripts/check-coverage-ratchet.cjs')
  })
})
