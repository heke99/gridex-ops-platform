import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import PlatformTrustPage from '@/app/admin/ediel/certificate-trust/platform/page'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ userId: id(1) }) }))
vi.mock('@/app/admin/ediel/certificate-trust/platform/PublicationForm', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}))

const id = (n: number) => '51000000-0000-4000-8000-' + String(n).padStart(12, '0')
const now = '2027-01-03T00:00:00Z', later = '2027-01-04T00:00:00Z'
afterEach(() => vi.useRealTimers())

it('visar beslutets meddelandekod per mottagare och låter bara gällande beslut ersättas', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date(now))
  const scope = {
    environment: 'production', receiverEdielId: '39901', registerVersion: 'prov', platformShared: true,
    validFrom: now, validTo: later, originalReference: 'prov', legalAuthorityReference: 'prov',
    processAuthorityReference: 'prov', ownerRegisterReference: 'prov',
  }
  const summary = { ...scope, id: id(2), proposedAt: now, proposedBy: id(3), originalSha256: 'a'.repeat(64),
    recipientCertificateIds: [id(4), id(5)], recipientFingerprints: ['b'.repeat(64), 'c'.repeat(64)] }
  const edition = { ...summary, id: id(6), decidedBy: id(1), decidedAt: now }
  rpc.mockResolvedValueOnce({ data: { proposals: [summary], crlAlarms: [], editions: [
    edition, { ...edition, id: id(7), validFrom: later, validTo: '2027-01-05T00:00:00Z' },
    { ...edition, id: id(8), validFrom: '2027-01-02T00:00:00Z', validTo: now },
  ] } }).mockResolvedValueOnce({ data: {
    ...summary, scope, materials: { anchors: [], intermediates: [], crls: [], crlDistributionPoints: [],
      recipientFingerprints: summary.recipientFingerprints }, originalSize: 1, reviewSha256: 'f'.repeat(64),
    recipients: summary.recipientCertificateIds.map((key, i) => ({ id: key, businessCode: i === 0 ? 'Z03' : null,
      fingerprintSha256: summary.recipientFingerprints[i], publicCertificatePem: 'prov', addresses: ['nat@example.invalid'] })),
  } })
  const html = renderToStaticMarkup(await PlatformTrustPage({ searchParams: Promise.resolve({ proposal: summary.id }) }))
  expect(html).toContain('Meddelandekod · Z03')
  expect(html).toContain('Meddelandekod · Alla på godkänd väg')
  expect(html).toContain('<option value="' + id(6) + '"')
  for (const n of [7, 8]) expect(html).not.toContain('<option value="' + id(n) + '"')
})
