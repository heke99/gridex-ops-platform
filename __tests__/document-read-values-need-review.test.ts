// L6: a value read out of a document is a proposal. It never creates a customer by itself, and the person who reviews
// it sees in words which values are probably misread. Synthetic values only.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const page = vi.hoisted(() => ({ rows: [] as unknown[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ email: 'staff@example.invalid' }), requireAdminActionAccess: vi.fn() }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: async () => true }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: 'company-a' }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: () => {
  const query: Record<string, unknown> = {}
  Object.assign(query, { select: () => query, eq: () => query, order: () => query, limit: async () => ({ data: page.rows, error: null }) })
  return query
} }) }))

import BillingAiParserPage from '@/app/admin/billing/ai-parser/page'
import { calculateImportConfidence, classifyImportRow, importRowReadFromDocument } from '@/app/admin/customers/actions.part-4'
import { extractContractOrAuthorizationFields } from '@/lib/customers/documentAiExtraction'

const classify = (row: Record<string, string>) => classifyImportRow({
  readFromDocument: importRowReadFromDocument(row), missingFields: [], uncertainFields: [], duplicateWarnings: [],
  confidence: calculateImportConfidence(row, [], [], []),
})

describe('values read from a document', () => {
  it('a complete row from a PDF goes to review, the same row from a table file is ready', () => {
    expect(classify({ contract_offer_id: 'offer', parser_source: 'pdf' })).toBe('requires_review')
    expect(classify({ contract_offer_id: 'offer', source_kind: 'pdf' })).toBe('requires_review')
    expect(classify({ contract_offer_id: 'offer' })).toBe('ready_to_create')
  })

  it('a mätpunkts-ID with a wrong check digit gets low confidence and a warning', () => {
    const read = extractContractOrAuthorizationFields('Avtal. Mätpunkts-ID: 735999000000000007.')
    expect(read.fieldConfidence.meteringPointId).toBe(0.2)
    expect(read.parserWarnings).toEqual([expect.objectContaining({ field: 'meteringPointId', code: 'metering_point_id_invalid' })])
    expect(extractContractOrAuthorizationFields('Avtal. Mätpunkts-ID: 735999000000000006.').parserWarnings).toEqual([])
  })

  it('the review page tells which values are probably misread', async () => {
    const { parserWarnings } = extractContractOrAuthorizationFields('Fullmakt. Personnummer: 19121212-1213.')
    page.rows = [{ id: 'row', status: 'needs_review', created_at: '2026-12-22T10:00:00Z', parser_warnings: parserWarnings }]
    const html = renderToStaticMarkup(await BillingAiParserPage())
    expect(html).toContain('Kontrollera mot dokumentet')
    expect(html).toContain('ingen giltig kontrollsiffra')
    page.rows = [{ id: 'row', status: 'needs_review', created_at: '2026-12-22T10:00:00Z', parser_warnings: null }]
    expect(renderToStaticMarkup(await BillingAiParserPage())).not.toContain('Kontrollera mot dokumentet')
  })
})
