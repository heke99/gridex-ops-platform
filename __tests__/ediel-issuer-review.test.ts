import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import IssuerReview, { issuerApproval, type IssuerReviewData } from '@/app/admin/ediel/certificate-trust/platform/IssuerReview'

const fingerprint = 'ef21'.repeat(16)
const source = 'Utfärdarens separata kontrollblad, utgåva 4'
const root = {
  subject: 'Provrot', issuer: 'Provrot', sha256: fingerprint,
  validFrom: '2021-08-15T00:00:00Z', validTo: '2031-06-05T00:00:00Z',
  source: 'https://ca.example.invalid/root',
}
const issuer: IssuerReviewData = {
  reviewId: 'provunderlag-v3', name: 'Provutfärdare', root,
  intermediates: [{ ...root, subject: 'Provmellanled', sha256: '73'.repeat(32) }],
  crlSources: ['https://ca.example.invalid/list'],
  blockedReason: null, decision: null,
}
const decision = {
  id: 'provbeslut', approvedAt: '2025-11-20T14:10:00Z', approvedBy: 'Provgranskare',
  fingerprint, source, revocation: null,
}
const comparison = { fingerprint, source, confirmed: true }

describe('Jämförelse av rotcertifikat', () => {
  it('binder ett fullständigt fingeravtryck och källan till exakt granskat underlag', () => {
    const bytes = fingerprint.toUpperCase().match(/../g)!.join(':')
    expect(issuerApproval(issuer, { ...comparison, fingerprint: bytes, source: ' ' + source + ' ' }))
      .toEqual({ reviewId: issuer.reviewId, fingerprint, source })
    expect(issuerApproval(issuer, comparison)).toEqual({ reviewId: issuer.reviewId, fingerprint, source })
  })

  it.each(['', fingerprint.slice(1), fingerprint + 'a', 'd' + fingerprint.slice(1),
    'xx' + fingerprint, fingerprint.replace('e', 'Ｅ'), issuer.intermediates[0].sha256])(
    'nekar ofullständigt, avvikande eller fel certifikats fingeravtryck (%s)', value => {
      expect(issuerApproval(issuer, { ...comparison, fingerprint: value })).toBeNull()
    },
  )

  it('kräver en egen källa och uttrycklig bekräftelse', () => {
    for (const value of ['', '  ', root.source, 'z'.repeat(501)]) {
      expect(issuerApproval(issuer, { ...comparison, source: value })).toBeNull()
    }
    expect(issuerApproval(issuer, { ...comparison, confirmed: false })).toBeNull()
  })

  it('kan inte godkänna ett spärrat, inaktuellt eller redan godkänt underlag', () => {
    for (const patch of [{ decision }, { blockedReason: 'Saknar bevis' }, { crlSources: [] },
      { reviewId: '' }, { root: { ...root, sha256: '00'.repeat(32) } }]) {
      expect(issuerApproval({ ...issuer, ...patch }, comparison)).toBeNull()
    }
  })
})

describe('Utfärdarens granskningskort', () => {
  it('visar offentliga uppgifter med en tom, spärrad jämförelse och inga automatiska anrop', () => {
    const approveAction = vi.fn()
    const html = renderToStaticMarkup(createElement(IssuerReview, { issuer, approveAction }))
    for (const value of [root.subject, root.source, fingerprint, 'Provmellanled', issuer.intermediates[0].sha256,
      '2021-08-15', '2031-06-05', issuer.crlSources[0], 'alla bolag', 'Ediel-id']) {
      expect(html).toContain(value)
    }
    expect(html).toMatch(/<button[^>]* disabled=""/)
    expect(html).toContain('Godkänn utfärdaren')
    expect(html).not.toMatch(/<input[^>]*(?:checked|value="[^"]+"|type="file")|<textarea|<form|Återkalla/)
    expect(approveAction).not.toHaveBeenCalled()
  })

  it('visar inga beslutsknappar utan anslutna åtgärder', () => {
    expect(renderToStaticMarkup(createElement(IssuerReview, { issuer }))).not.toContain('<button')
  })

  it('behåller separat återkallelse när en ny kontroll har stoppat', () => {
    const revokeAction = vi.fn()
    const html = renderToStaticMarkup(createElement(IssuerReview, {
      issuer: { ...issuer, decision, blockedReason: 'Spärrlistan är för gammal' },
      approveAction: vi.fn(), revokeAction,
    }))
    for (const value of [decision.approvedBy, source, '2025-11-20', 'Spärrlistan är för gammal', 'Återkalla']) {
      expect(html).toContain(value)
    }
    expect(html).not.toMatch(/<input|Godkänn utfärdaren|<button[^>]* disabled=""/)
    expect(revokeAction).not.toHaveBeenCalled()
  })

  it('märker ett tidigare beslut som avvikande när rotcertifikatet byts', () => {
    const changed = { ...issuer, root: { ...root, sha256: '11'.repeat(32) }, decision }
    const html = renderToStaticMarkup(createElement(IssuerReview, {
      issuer: changed, approveAction: vi.fn(), revokeAction: vi.fn(),
    }))
    expect(html).toContain('Beslutet gäller en annan rot')
    expect(html).toContain('Återkalla')
    expect(html).not.toContain('Godkänn utfärdaren')
  })

  it('visar återkallelse och ger aldrig samma beslut förnyad tillit', () => {
    const revocation = { revokedAt: '2025-11-21T11:00:00Z', revokedBy: 'Provåterkallare' }
    const revoked = { ...issuer, decision: { ...decision, revocation } }
    const html = renderToStaticMarkup(createElement(IssuerReview, {
      issuer: revoked, approveAction: vi.fn(), revokeAction: vi.fn(),
    }))
    expect(html).toContain(revocation.revokedBy)
    expect(html).toContain('2025-11-21')
    expect(html).not.toContain('<button')
    expect(issuerApproval(revoked, comparison)).toBeNull()
  })
})
