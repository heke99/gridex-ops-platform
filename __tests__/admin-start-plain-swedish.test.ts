import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { jsx } from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DiagnosticDetails } from '@/components/admin/ediel/OperatorFeedback'

describe('Enkel svenska för administratörer och bolag', () => {
  it('förklarar hur bolaget startar och vart svar går', () => {
    const company = readFileSync('app/admin/companies/[id]/page.tsx', 'utf8')
    const start = readFileSync('app/admin/platform/go-live/[companyId]/page.tsx', 'utf8')
    expect(company).toContain("['#brp', 'Balansansvarig']")
    expect(company).toContain('Svarsadress')
    expect(start).toContain('2. Gör en provkörning')
    expect(start).toContain('3. Godkänn driftstart')
  })

  it('håller de gamla rubrikerna borta från hela gränssnittet för personal', () => {
    const oldLabels = /primär BRP|reply-to|ediel routes, readiness och dry run|canonicala go-live/i
    const hits = ['app/admin', 'components/admin'].flatMap(dir =>
      readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter(file => file.endsWith('.tsx'))
        .map(file => join(dir, file))
        .filter(file => oldLabels.test(readFileSync(file, 'utf8'))),
    )
    expect(hits).toEqual([])
  })

  it('utelämnar koder utan behörighet och fäller ihop dem för den som får se dem', () => {
    const view = (allowed: boolean) => renderToStaticMarkup(
      jsx(DiagnosticDetails, { allowed, children: 'test_code' } satisfies Parameters<typeof DiagnosticDetails>[0]),
    )
    expect(view(false)).toBe('')
    expect(view(true)).toContain('test_code')
    expect(view(true)).toMatch(/<details[^>]*>\s*<summary/)
    expect(view(true)).not.toMatch(/<details[^>]*\bopen\b/)
  })
})
