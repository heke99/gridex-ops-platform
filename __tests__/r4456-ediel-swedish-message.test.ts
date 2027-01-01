// r4456: 19.4d
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import Messages from '@/app/admin/ediel/messages/page'
import Detail from '@/app/admin/ediel/messages/[id]/page'

const data = vi.hoisted(() => ({
  error: '', outgoing: false, platform: true, predicates: [] as string[][],
  row: Object.freeze({ id: 'm', company_id: 'a', environment: 'test', message_family: 'UTILTS' as string, message_code: 'S02' as string,
    direction: 'inbound', status: 'acknowledged', created_at: '2026-09-10T00:00:00Z',
    validation_report: { tenantResolution: { status: 'tenant_unresolved', reasons: ['unknown_reason'] } },
    raw_payload: 'technical_blob',
  }),
  held: { messages: [], heldOriginalIds: [], holdReason: 'unavailable' },
}))

vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: async () => ({ userId: 'operator' }),
  isPlatformAdminContext: () => data.platform,
}))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: 'a' }) }))
vi.mock('@/lib/tenant/liveAccess', () => ({ getTenantLiveAccessForAdmin: async () => ({ canUseLiveEdiel: true }) }))
vi.mock('@/lib/ediel/config', () => ({ resolveOutboundMessageVersionRuntime: async () => null, resolveInboundAcceptedVersionsRuntime: async () => null }))
vi.mock('@/lib/ediel/db', () => ({
  listBusinessAckStatusForSources: async () => new Map([['m', data.held]]),
  isAckEnqueueBlockedEvent: () => false, getEdielMessageById: async () => data.outgoing ? { ...data.row, direction: 'outbound', status: 'draft' } : data.row, listEdielMessageEvents: async () => [],
}))
vi.mock('@/lib/ediel/inbound/businessAckReadModel', async original => ({
  ...(await original<typeof import('@/lib/ediel/inbound/businessAckReadModel')>()),
  readBusinessAckStatusForDisplay: async () => data.held,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from() {
    const query = {
      select: () => query, order: () => query, or: () => query,
      eq: (...args: string[]) => { data.predicates.push(args); return query },
      limit: async () => ({ data: [data.row], error: null }),
      in: async (...args: unknown[]) => { data.predicates.push(args.map(String)); return { data: [], error: null } },
    }
    return query
  },
} }))
vi.mock('@/lib/ediel/prodatPortalReadiness', () => ({ evaluateProdatPortalReadiness: () => ({ checked: false }) }))
vi.mock('@/app/admin/ediel/actions', () => ({
  pollMailboxAction: vi.fn(), deleteAllEdielMessagesAction: vi.fn(),
  processEdielOperationalMessageAction: vi.fn(), cancelEdielMessageAction: vi.fn(),
  createAckDraftAction: vi.fn(), createNegativeUtiltsResponseAction: vi.fn(),
  deleteEdielMessageAction: vi.fn(), recalculateInboundAckAction: vi.fn(), sendEdielMessageAction: vi.fn(),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/ediel/ReceivedSeriesPanel', () => ({ default: () => null }))
vi.mock('@/components/admin/ediel/ReceivedStructureReview', () => ({ default: () => null }))
vi.mock('@/components/admin/ediel/EdielTransportCopiesPanel', () => ({ default: () => null }))
vi.mock('@/components/admin/ediel/EdielDeliveryReportsPanel', () => ({ default: () => null }))
vi.mock('@/components/admin/ediel/EdielInboundCasesPanel', () => ({ default: () => null }))
vi.mock('@/components/admin/ediel/EdielSendButton', () => ({ EdielSendButton: () => null }))

it('översätter hållna kvittenser utan att ändra statusfilter, bolag eller riktning', async () => {
  const html = renderToStaticMarkup(await Messages({ searchParams: Promise.resolve({ direction: 'inbound', status: 'acknowledged' }) }))
  expect(data.predicates).toEqual([['company_id', 'a'], ['direction', 'inbound'], ['status', 'acknowledged'],
    // 25.31: meddelandet saknar egna referenser, så de läses i samma bolag.
    ['company_id', 'a'], ['id', 'm']])
  expect(html).toContain('Kvittensstatus behöver granskas')
  expect(html).toContain('Inkommande')
  expect(html).not.toMatch(/>ack_status_held<|>inbound</)
})

it.each([true, false])('visar tekniskt original bara för plattformsadministratör %s', async platform => {
  data.platform = platform
  const html = renderToStaticMarkup(await Detail({ params: Promise.resolve({ id: 'm' }) }))
  const shown = html.replace(/<details(?![^>]*\bopen\b)[^>]*>[\s\S]*?<\/details>/g, '')
  expect(shown).toContain('Kvittensstatus behöver granskas')
  expect(shown).toContain('Kontrollera mottagande bolag')
  expect(shown).not.toMatch(/unknown_reason|technical_blob|ack_status_held|tenant_unresolved/)
  expect(html.includes('technical_blob')).toBe(platform)
  expect(html.includes('unknown_reason')).toBe(platform)
  expect(data.row.status).toBe('acknowledged')
})

vi.mock('@/lib/ediel/sendContextConsistency', () => ({
  validateEdielSendContext: async () => {
    if (data.error) throw new Error(data.error)
    return {
      ok: false, warnings: [], linkedTestRunIds: [], blockingIssues: [
        { code: 'tenant_mismatch', message: 'Sending blocked: outbound message tenant does not match the selected company.' },
        { code: 'transport_security_mismatch', message: 'Sending blocked: this test run requires unencrypted transport, but the outbound message is configured as encrypted.' },
        { code: 'production_ack_plaintext_requires_tls', message: 'Sending blocked: a production receipt without S/MIME requires an unencrypted route profile with tls_required=true.' },
      ],
    }
  },
}))
it('visar varje hinder med rätt orsak innan handläggaren försöker sända', async () => {
  data.platform = false
  data.outgoing = true
  try {
    const html = renderToStaticMarkup(await Detail({ params: Promise.resolve({ id: 'm' }) }))
    expect(html).toContain('ett annat bolag')
    expect(html).toContain('Testet kräver okrypterad')
    expect(html).toContain('obligatorisk TLS')
    expect(html).not.toContain('Sending blocked')
  } finally { data.outgoing = false }
})

it.each([
  ['Ersatt av en senare Z08H', 'Ersatt av en senare Z08H'],
  ['PRODAT_OBJECT_APPLICATION_SOURCE_REQUIRED', 'Originalmeddelandet saknas'],
  ['unexpected_error synthetic', 'Sändningsvillkoren kunde inte kontrolleras'],
])('behåller stopporsaken även när kontrollen avbryts med %s', async (error, summary) => {
  data.platform = false
  data.outgoing = true
  data.error = error
  try {
    const html = renderToStaticMarkup(await Detail({ params: Promise.resolve({ id: 'm' }) }))
    expect(html).toContain(summary)
    if (error.includes('_')) expect(html).not.toContain(error)
  } finally { data.outgoing = false; data.error = '' }
})

it('visar samma familj och meddelandekod bara en gång i listan och meddelandet', async () => {
  const prior = data.row
  try {
    data.row = Object.freeze({ ...prior, message_family: 'APERAK', message_code: 'APERAK' })
    for (const page of [await Messages({ searchParams: Promise.resolve({}) }), await Detail({ params: Promise.resolve({ id: 'm' }) })]) {
      const html = renderToStaticMarkup(page)
      expect(html).toContain('APERAK')
      expect(html).not.toMatch(/APERAK\s+APERAK/)
    }
  } finally { data.row = prior }
})
