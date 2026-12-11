// Workflowsteget som skriver Ediel-releasekvittot körs med en stubbad curl.
// Steget får bara lyckas vid 2xx, giltig JSON, ok === true och icke-tomt receiptId.
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

type Workflow = { jobs: Record<string, { steps: Array<{ name?: string; run?: string }> }> }
const { load } = createRequire(import.meta.url)('js-yaml') as { load(source: string): Workflow }
const workflow = load(readFileSync('.github/workflows/ediel-release-receipt.yml', 'utf8'))
const run = workflow.jobs['release-receipt'].steps.find((s) => s.name === 'Skriv releasekvittot')?.run ?? ''

function runStep(status: string, body: string): number | null {
  const dir = mkdtempSync(path.join(tmpdir(), 'ediel-receipt-'))
  writeFileSync(path.join(dir, 'body'), body)
  const curl = path.join(dir, 'curl')
  writeFileSync(curl, `#!/usr/bin/env bash\ncp "${dir}/body" response.json\nprintf '%s' '${status}'\n`)
  chmodSync(curl, 0o755)
  const result = spawnSync('bash', ['-e', '-c', run], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      NODE_ENV: 'test',
      PATH: `${dir}:${process.env.PATH}`,
      RECEIPT_SECRET: 'synthetic',
      RECEIPT_BASE_URL: 'https://example.invalid',
      RELEASE_SHA: 'a'.repeat(40),
      CI_RUN_ID: '1-1',
      DEPLOYMENT_ID: '1',
    },
  })
  return result.status
}

describe('ediel-release-receipt.yml', () => {
  it('lyckas bara med 2xx, ok true och receiptId', () => {
    expect(run).not.toBe('')
    expect(runStep('200', '{"ok":true,"receiptId":"r-1"}')).toBe(0)
    expect(runStep('201', '{"ok":true,"receiptId":"r-1"}')).toBe(0)
  })

  it.each([
    ['icke-JSON', '200', '<html>error</html>'],
    ['ok false', '200', '{"ok":false,"receiptId":"r-1"}'],
    ['ok som sträng', '200', '{"ok":"true","receiptId":"r-1"}'],
    ['receiptId saknas', '200', '{"ok":true}'],
    ['tomt receiptId', '200', '{"ok":true,"receiptId":""}'],
    ['HTTP 500', '500', '{"ok":true,"receiptId":"r-1"}'],
    ['HTTP 302', '302', '{"ok":true,"receiptId":"r-1"}'],
  ])('fallerar vid %s', (_label, status, body) => {
    expect(runStep(status, body)).not.toBe(0)
  })
})
