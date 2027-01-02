import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Hela provsviten körs i sex delar och täckningen i fyra här. Proven kör de riktiga skripten i en liten egen kodbas.
const receipt = 'scripts/gridex-ci-ordinary-unit-receipt.cjs', complete = 'scripts/gridex-ci-coverage-parts-complete.cjs'
const fullRunner = 'scripts/gridex-full-production-e2e.cjs'
const scenarios: string[][] = JSON.parse(readFileSync('scripts/lib/ops-full-scenarios.json', 'utf8'))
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
  const result = node([receipt, `--part=${index}/6`], environment('ordinary-unit-part'))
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
  for (const file of [receipt, complete, fullRunner, 'scripts/lib/ordinary-unit-durations.json', 'scripts/lib/balanced-unit-parts.cjs', 'scripts/lib/balanced-sequencer.ts', 'scripts/lib/vitest-file-receipt.ts', 'scripts/lib/unit-loopback-network-boundary.cjs']) copyFileSync(path.resolve(file), at(file))
  symlinkSync(path.resolve('node_modules'), at('node_modules'), 'junction')
  writeFileSync(at('.gitignore'), 'node_modules\ne2e-artifacts\ncoverage\n')
  // The full runner, Vitest and receipt checks are real. Other steps have local stand-ins.
  const scripts: Record<string, string> = {}
  for (const [, , kind, command] of scenarios) {
    if (kind === 'node') writeFileSync(at(command), 'console.log("checked")')
    else scripts[command] = 'echo checked'
  }
  for (const command of ['typecheck:scripts', 'typecheck:tests', 'security:audit-production']) {
    scripts[command] = 'node -e "console.log(process.env.NODE_OPTIONS)"'
  }
  scripts['verify:contract-commercial-selection:static'] = 'npm run typecheck:tests'
  for (const stub of ['gridex-tenant-runtime-e2e.mjs', 'gridex-real-customer-e2e.mjs']) {
    writeFileSync(at('scripts', stub), 'console.log("synthetic staging stand-in")')
  }
  writeFileSync(at('package.json'), JSON.stringify({ private: true, scripts: { ...scripts, test: 'vitest run' } }))
  for (const [index, name] of names.entries()) {
    writeFileSync(at(`lib/m${index}.ts`), `export const value = () => ${index}\nexport const unused = () => 'never'\n`)
    writeFileSync(at(name), `import { expect, it } from 'vitest'\nimport { value } from '../lib/m${index}'\nit('case ${index}', () => expect(value()).toBe(${index}))\n`)
  }
  writeFileSync(at('vitest.config.ts'), `
    import { defineConfig } from 'vitest/config'
    import { BalancedSequencer } from './scripts/lib/balanced-sequencer'
    import { VitestFileReceiptReporter } from './scripts/lib/vitest-file-receipt'
    export default defineConfig({ cacheDir: 'e2e-artifacts/vite-cache', test: { include: ['__tests__/**/*.test.ts'], sequence: { sequencer: BalancedSequencer },
      reporters: ['default', new VitestFileReceiptReporter()],
      coverage: { provider: 'v8', reporter: ['json-summary'], reportsDirectory: 'coverage', reportOnFailure: true, thresholds: { functions: 50 } } } })
  `)
  git('init', '--quiet')
  git('add', '.')
  git('commit', '--quiet', '-m', 'Synthetic suite')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('vanliga prov i sex delar', () => {
  it('delarna kör varje fil en gång och sammanslagningen godkänner bara hela listan', () => {
    for (const index of [1, 2, 3, 4, 5, 6]) { const result = part(index); expect(result.status, result.stdout + result.stderr).toBe(0) }
    const files = [1, 2, 3, 4, 5, 6].map(index => json(at(`e2e-artifacts/parts/part-${index}/execution.json`)).expectedFiles as string[])
    expect(files.every(list => list.length >= 1)).toBe(true)
    expect(files.flat().sort()).toEqual(names)

    const { status, execution } = merge('parts')
    expect(status).toBe(0)
    expect(execution).toMatchObject({ schema: 'gridex-ordinary-unit-execution-v1', state: 'complete', reason: 'parts_verified', result: 'passed', processExit: 0, expectedFiles: names })
    expect(execution.parts.map((row: { index: number }) => row.index)).toEqual([1, 2, 3, 4, 5, 6])
    expect(readdirSync(at('e2e-artifacts/ordinary-unit'))).toHaveLength(13)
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
    for (const mode of ['--part=7/6', '--part=0/6', '--part=1/4', '--all']) expect(node([receipt, mode], environment('ordinary-unit-part')).status).toBe(1)
  }, 60_000)
})

describe('delade helprov', () => {
  const head = () => git('rev-parse', 'HEAD').toString().trim()
  const fullEnv = () => ({
    ...environment('full'),
    GITHUB_SHA: head(),
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: 'heke99/gridex-ops-platform',
    GITHUB_REPOSITORY_ID: '1190539955',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF: 'heke99/gridex-ops-platform/.github/workflows/full-e2e.yml@refs/heads/main',
    RUNNER_TEMP: at('e2e-artifacts', 'tmp'),
    PARTS_RESULT: 'success',
  })
  const directory = (index: number) => at('e2e-artifacts/tmp/gridex-full-unit-parts', `gridex-full-unit-123-1-${index}`)
  const reset = () => rmSync(at('e2e-artifacts/ordinary-unit'), { recursive: true, force: true })
  beforeAll(() => {
    for (const index of [1, 2, 3, 4, 5, 6]) {
      const source = at('e2e-artifacts/parts', `part-${index}`)
      if (!existsSync(source)) {
        expect(part(index).status).toBe(0)
      }
      cpSync(source, directory(index), { recursive: true })
    }
  }, 120_000)
  it('kör exakt hela planen med det verifierade provresultatet, utan att köra om npm test', () => {
    reset()
    const options = '--max-old-space-size=8192 --require=./scripts/lib/unit-loopback-network-boundary.cjs'
    const result = node([fullRunner, '--mode=full', '--unit-parts'], { ...fullEnv(), NODE_OPTIONS: options })
    expect(result.status, result.stdout + result.stderr).toBe(0)
    const report = json(at('e2e-artifacts/gridex-e2e-report.json'))
    expect(report.summary).toEqual({ total: scenarios.length, passed: scenarios.length, failed: 0 })
    expect(report.results.map((step: Record<string, string>) => [step.id, step.category, step.kind, step.script ?? step.file])).toEqual(scenarios)
    for (const id of ['typecheck-scripts', 'typecheck-tests', 'production-dependency-audit']) {
      const step = report.results.find((row: { id: string }) => row.id === id)
      expect(readFileSync(at(step.log_file), 'utf8')).toContain(id === 'typecheck-tests'
        ? '--max-old-space-size=10240 --require=./scripts/lib/unit-loopback-network-boundary.cjs' : options)
    }
    const nested = report.results.find((step: { id: string }) => step.id === 'contract-commercial-selection')
    expect(readFileSync(at(nested.log_file), 'utf8')).toContain(
      '--max-old-space-size=10240 --require=./scripts/lib/unit-loopback-network-boundary.cjs',
    )
    const unit = report.results.find((step: { id: string }) => step.id === 'unit-integration-tests')
    expect(unit).toMatchObject({ status: 'passed', exit_code: 0, unit_parts: 6 })
    expect(readFileSync(at(unit.log_file), 'utf8')).toContain('Verified 6 ordinary parts covering 6 files')
    const evidence = json(at('e2e-artifacts/gridex-executed-evidence.json'))
    expect(evidence).toMatchObject({ mode: 'full', sourceUnchanged: true, source: { candidateSha: head(), runId: '123', runAttempt: '1' } })
    const receipts = evidence.files.filter((file: { path: string }) => file.path.startsWith('ordinary-unit/'))
    expect(receipts).toHaveLength(13)
    for (const file of receipts) expect(createHash('sha256').update(readFileSync(at('e2e-artifacts', file.path))).digest('hex')).toBe(file.sha256)
    expect(json(at('e2e-artifacts/ordinary-unit/execution.json'))).toMatchObject({
      result: 'passed', reason: 'parts_verified', expectedFiles: names, workflowJob: { runId: '123', runAttempt: '1', job: 'full' },
    })
    // Exercise the existing consuming job with local stand-ins for the two staging commands.
    const execution = 'gridex-executed-evidence.json'
    for (const mode of ['full', 'runtime', 'real']) {
      if (mode !== 'full') expect(node([fullRunner, '--mode=' + mode], fullEnv()).status).toBe(0)
      const inputs = at('e2e-artifacts/inputs', mode)
      const files = json(at('e2e-artifacts', execution)).files
      for (const file of [execution, ...files.map((row: { path: string }) => row.path)]) {
        cpSync(at('e2e-artifacts', file), path.join(inputs, file))
      }
    }
    const certify = () => node([fullRunner, '--certificate=manual-all'], {
      ...fullEnv(), GITHUB_JOB: 'manual-all-evidence', FULL_RESULT: 'success', RUNTIME_RESULT: 'success', REAL_RESULT: 'success',
    })
    expect(certify().status).toBe(0)
    writeFileSync(at('e2e-artifacts/inputs/full/ordinary-unit/part-2-vitest-file-receipt.json'), '{}')
    expect(certify().status).toBe(1)
    expect(json(at('e2e-artifacts/manual-all-run-evidence.json')).blockers).toContain('runner_artifact_missing_or_unqualified:full')
  }, 90_000)
  it('underkänner saknad del även om GitHub rapporterar grönt och fortsätter med granskning av beroenden och bygge', () => {
    reset()
    const result = node([fullRunner, '--mode=full', '--unit-parts'], { ...fullEnv(), RUNNER_TEMP: at('e2e-artifacts/empty') })
    expect(result.status).toBe(1)
    expect(json(at('e2e-artifacts/gridex-e2e-report.json')).results.slice(-3)).toMatchObject([
      { id: 'unit-integration-tests', status: 'failed' },
      { id: 'production-dependency-audit', status: 'passed' },
      { id: 'build', status: 'passed' },
    ])
  }, 90_000)
  it('kräver rätt jobb, arbetsflöde, försök, SHA och ett lyckat matrisresultat', () => {
    for (const change of [
      { GITHUB_JOB: 'quality-release-gates' }, { GITHUB_JOB: 'verify' }, { GITHUB_WORKFLOW_REF: 'different' },
      { GITHUB_SHA: '0'.repeat(40) }, { GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_RUN_ID: '99' },
      { PARTS_RESULT: 'skipped' }, { PARTS_RESULT: 'failed' }, { PARTS_RESULT: 'cancelled' },
    ]) {
      reset()
      expect(node([receipt, '--merge-full'], { ...fullEnv(), ...change }).status).toBe(1)
    }
    reset()
    expect(node([receipt, '--merge=e2e-artifacts/parts'], fullEnv()).status).toBe(1)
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

describe('fördelningen efter uppmätt tid', () => {
  const { balancedParts } = createRequire(import.meta.url)(path.resolve('scripts/lib/balanced-unit-parts.cjs')) as { balancedParts: (files: string[], count: number) => string[][] }
  const seconds = json('scripts/lib/ordinary-unit-durations.json') as Record<string, number>
  it.each([6, 8])('%i delar håller alla prov en gång och blir jämna', count => {
    const files = execFileSync('git', ['ls-files', '__tests__'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).split('\n').filter(file => file.endsWith('.test.ts'))
    const parts = balancedParts(files, count)
    expect(parts).toHaveLength(count)
    expect(parts.flat().sort()).toEqual([...files].sort())
    expect(balancedParts([...files].reverse(), count)).toEqual(parts)
    const loads = parts.map(part => part.reduce((sum, file) => sum + (seconds[file] ?? 2), 0))
    expect(Math.max(...loads) / Math.min(...loads)).toBeLessThan(1.05)
  })
})

describe('arbetsflödena', () => {
  type Job = { needs?: string[]; if?: string; strategy?: { 'fail-fast': boolean; matrix: { part: number[] } }; steps: { name?: string; run?: string; env?: Record<string, string> }[] }
  const yaml = createRequire(import.meta.url)('js-yaml') as { load(value: string): { jobs: Record<string, Job> } }
  const jobs = (file: string) => yaml.load(readFileSync(path.resolve('.github/workflows', file), 'utf8')).jobs
  it.each([
    ['ops-hardening.yml', 'ordinary-unit-part', 'quality-release-gates', [1, 2, 3, 4, 5, 6]],
    ['full-e2e.yml', 'coverage-part', 'coverage', [1, 2, 3, 4, 5, 6, 7, 8]],
    ['full-e2e.yml', 'ordinary-unit-part', 'full', [1, 2, 3, 4, 5, 6]],
  ] as const)('%s: en del som inte är grön gör samlingsjobbet rött (%s)', (file, parts, whole, part) => {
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
  it('full kräver P0, exakt källversion och egna delkvitton för samma körning och försök', () => {
    const all = jobs('full-e2e.yml')
    const parts = all['ordinary-unit-part'], full = all.full
    for (const job of [parts, full]) {
      expect(job.if).toContain("github.event_name == 'push'")
      expect(job.if).toContain("github.event_name == 'schedule'")
      expect(job.if).toContain("github.event_name == 'workflow_dispatch' && (inputs.mode == 'full' || inputs.mode == 'all')")
      expect(job.if).not.toContain('pull_request')
      expect(job.steps.some(step => step.run === 'node scripts/gridex-p0-executor.cjs')).toBe(true)
    }
    const prefix = 'gridex-full-unit-${{ github.run_id }}-${{ github.run_attempt }}-'
    expect(parts.steps).toContainEqual(expect.objectContaining({
      uses: 'actions/upload-artifact@v4',
      with: expect.objectContaining({ name: prefix + '${{ matrix.part }}', path: 'e2e-artifacts/ordinary-unit/*.json', 'if-no-files-found': 'error' }),
    }))
    expect(full.steps).toContainEqual(expect.objectContaining({
      uses: 'actions/download-artifact@v4',
      with: { pattern: prefix + '*', path: '${{ runner.temp }}/gridex-full-unit-parts' },
    }))
    expect(full.steps.find(step => step.env?.PARTS_RESULT)?.run).toContain('node scripts/gridex-full-production-e2e.cjs --mode=full --unit-parts')
    expect(all['nightly-release-certificate'].needs).toContain('full')
    expect(all['manual-all-evidence'].needs).toContain('full')
  })
  it('certifikatet beror fortfarande på täckningen, och gränserna nollas bara i delarna', () => {
    const all = jobs('full-e2e.yml')
    expect(all['pr-certificate'].needs).toEqual(['smoke', 'coverage'])
    expect(JSON.stringify(all.coverage)).not.toContain('thresholds')
    expect(JSON.stringify(all.coverage)).toContain('scripts/check-coverage-ratchet.cjs')
  })
})
