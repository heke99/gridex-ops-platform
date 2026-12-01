import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// API-188: ordinary Customer lists continue through page.next_cursor in JSON; only the support
// message/attachment history (and Partner lists) use X-Gridex-Next-Cursor. The adoption step must
// not tell clients to stop when the header is absent on a list that never sends it.
const guide = readFileSync('docs/api-migration-guide.md', 'utf8')
const step = guide.split('\n').find(line => line.startsWith('1. **Continuation cursors.**')) ?? ''

describe('migration guide continuation rule', () => {
  it('describes JSON page continuation for ordinary Customer lists', () => {
    expect(step).toContain('page.next_cursor')
    expect(step).toContain('page.has_more')
  })

  it('scopes the header rule to the endpoints that send it', () => {
    expect(step).not.toMatch(/After a list call, read `X-Gridex-Next-Cursor`/)
    expect(step).toMatch(/support.*(messages|attachments).*X-Gridex-Next-Cursor|X-Gridex-Next-Cursor.*support/i)
  })

  it('keeps the invalid cursor outcome', () => {
    expect(step).toContain('400 invalid_cursor')
  })
})
