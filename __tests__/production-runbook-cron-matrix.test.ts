// API-37 (finding IDs, not masterplan register IDs)
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()

type CronEntry = { path: string; schedule: string }

function readVercelCrons(): CronEntry[] {
  const vercel = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8')) as { crons: CronEntry[] }
  return vercel.crons
}

function readRunbookCronMatrix(): CronEntry[] {
  const runbook = readFileSync(path.join(root, 'docs/production-runbook.md'), 'utf8')
  const start = runbook.indexOf('## 3. Cron matrix')
  expect(start, 'runbook must contain the cron matrix section').toBeGreaterThanOrEqual(0)
  const rest = runbook.slice(start)
  const nextHeading = rest.indexOf('\n## ', 1)
  const section = nextHeading === -1 ? rest : rest.slice(0, nextHeading)
  const rows: CronEntry[] = []
  for (const line of section.split('\n')) {
    if (!line.startsWith('| `/')) continue
    // Split on unescaped pipes only.
    const cells = line.split(/(?<!\\)\|/).map((cell) => cell.trim())
    const pathCell = cells[1] ?? ''
    const scheduleCell = cells[2] ?? ''
    const pathMatch = /^`([^`]+)`$/.exec(pathCell)
    const scheduleMatch = /^`([^`]+)`$/.exec(scheduleCell)
    rows.push({
      path: pathMatch ? pathMatch[1].replace(/\\\|/g, '|') : pathCell,
      schedule: scheduleMatch ? scheduleMatch[1] : scheduleCell,
    })
  }
  return rows
}

const key = (entry: CronEntry) => `${entry.path} => ${entry.schedule}`

describe('API-37 production runbook cron matrix matches vercel.json', () => {
  it('lists every committed cron path with its exact schedule and nothing else', () => {
    const committed = readVercelCrons().map(key).sort()
    const documented = readRunbookCronMatrix().map(key).sort()
    expect(committed.length).toBeGreaterThan(0)
    expect(documented).toEqual(committed)
  })

  it('documents each cron path exactly once', () => {
    const paths = readRunbookCronMatrix().map((entry) => entry.path)
    expect(new Set(paths).size).toBe(paths.length)
  })
})
