import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// API-194: the published Markdown guide must not present the central-only Node example
// next to the independent payload without saying which identity flow each belongs to.
const guide = readFileSync('docs/gridex-staff-api.md', 'utf8')

function precedingProse(fenceStart: number) {
  const before = guide.slice(0, fenceStart)
  const previousFenceEnd = before.lastIndexOf('```\n')
  return before.slice(previousFenceEnd + 4)
}

describe('Staff Markdown guide identity flows', () => {
  it('labels the copyable Node.js signing example as the central Staff flow', () => {
    const nodeFence = guide.indexOf('```js\nimport { createPrivateKey')
    expect(nodeFence).toBeGreaterThan(0)
    const prose = precedingProse(nodeFence)
    expect(prose).toMatch(/central Staff (identity )?flow/i)
    expect(prose).toContain('staff-api/server-reference-integration.md')
  })

  it('keeps the independent payload next to its server reference', () => {
    const payloadFence = guide.indexOf('"token_use": "staff_access"')
    const prose = precedingProse(guide.lastIndexOf('```json', payloadFence))
    expect(prose).toMatch(/independent identity/i)
    expect(prose).toContain('staff-api/server-reference-integration.md')
  })
})
